//! Finds library code that does not give its memory back.
//!
//! Each guest's `main` runs many times in one process. The same program is
//! built with few and with ten times as many rounds, and the largest memory of
//! both runs is compared. Code that frees what it takes needs the same memory
//! for both, however many rounds there are.
use crate::{compose, execute_measured, expand, explain, Backend, Library, Outcome, WITNESS};
use std::collections::BTreeMap;
use std::fs;
use std::path::{Path, PathBuf};
use std::sync::atomic::{AtomicUsize, Ordering};
use std::sync::Mutex;
use std::time::Duration;

/// How many times more rounds the second run makes.
pub const FACTOR: u64 = 10;
/// Peaks of equal programs differ by some pages. Growth below this is no finding.
pub const NOISE: u64 = 1024 * 1024;

#[derive(Debug, Clone, PartialEq, Eq)]
pub enum Verdict {
    Steady,
    Grows,
    /// The program does not pass here, so its memory says nothing.
    NotRun(String),
}

#[derive(Debug, Clone, PartialEq, Eq)]
pub struct Measured {
    pub unit: String,
    pub verdict: Verdict,
    pub few: u64,
    pub many: u64,
}

impl Measured {
    pub fn bytes_per_round(&self, rounds: u64) -> u64 {
        self.many.saturating_sub(self.few) / (rounds * (FACTOR - 1))
    }
}

/// The program with its `main` in a loop. `None` if it has no `main` to repeat.
pub fn repeat(program: &str, rounds: u64) -> Option<String> {
    for (susp, wait) in [("", ""), ("susp ", "await ")] {
        let head = format!("pub {susp}fnc main(): int {{");
        if program.matches(&head).count() == 1 {
            let body = program.replacen(&head, &format!("{susp}fnc guest_round(): int {{"), 1);
            return Some(format!(
                "{}\n{head}\n  for (let mut int round = 0; round < {rounds}; round++) {{\n    \
                 val int answer = {wait}guest_round();\n    \
                 if answer != {WITNESS} do return answer; fi\n  }}\n  return {WITNESS};\n}}\n",
                body.trim_end()
            ));
        }
    }
    None
}

/// A runner that knows better than the operating system prints `peak memory: N bytes`.
/// A WebAssembly module's memory is a small part of the process that runs it.
fn reported(stderr: &str) -> Option<u64> {
    let line = stderr
        .lines()
        .rev()
        .find_map(|l| l.strip_prefix("peak memory: "))?;
    line.strip_suffix(" bytes")?.parse().ok()
}

pub fn judge(few: u64, many: u64) -> Verdict {
    if many > few + NOISE {
        Verdict::Grows
    } else {
        Verdict::Steady
    }
}

pub struct Check<'a> {
    pub root: &'a Path,
    pub backend: &'a Backend,
    pub compiler: &'a [String],
    pub runner: &'a [String],
    pub limit: Duration,
    pub work: &'a Path,
    pub library: Library,
    pub rounds: u64,
}

impl Check<'_> {
    fn peak(&self, unit: &str, guest: &Path, rounds: u64) -> Result<Result<u64, String>, String> {
        let mut program = compose(self.root, unit, guest, self.library)?;
        let Some(main) = repeat(&program.main, rounds) else {
            return Ok(Err("no main to repeat".into()));
        };
        program.main = main;
        let dir = self
            .work
            .join(format!("{}-{rounds}", unit.replace('/', "__")));
        let src = program.write(&dir)?.display().to_string();
        let out = dir.join("main.out").display().to_string();
        let command = |template: &str| expand(template, self.compiler, self.runner, &src, &out);
        let wrong = |done: &Outcome| Ok(Err(explain(done, &dir)));
        let Some((built, _)) = execute_measured(&command(&self.backend.compile), self.limit)?
        else {
            return Ok(Err("compile timed out".into()));
        };
        if built.code != Some(0) {
            return wrong(&built);
        }
        let Some((ran, used)) = execute_measured(&command(&self.backend.run), self.limit)? else {
            return Ok(Err(format!("{rounds} rounds timed out")));
        };
        let _ = fs::remove_dir_all(&dir);
        match self.backend.witness(&ran) {
            Some(value) if value == WITNESS => Ok(Ok(reported(&ran.stderr).unwrap_or(used.peak))),
            Some(value) => Ok(Err(format!("returned {value}"))),
            None => wrong(&ran),
        }
    }

    pub fn measure(&self, unit: &str, guest: &Path) -> Result<Measured, String> {
        let mut peaks = [0; 2];
        for (peak, rounds) in peaks.iter_mut().zip([self.rounds, self.rounds * FACTOR]) {
            match self.peak(unit, guest, rounds)? {
                Ok(bytes) => *peak = bytes,
                Err(reason) => {
                    let verdict = Verdict::NotRun(reason);
                    return Ok(Measured {
                        unit: unit.into(),
                        verdict,
                        few: 0,
                        many: 0,
                    });
                }
            }
        }
        let [few, many] = peaks;
        Ok(Measured {
            unit: unit.into(),
            verdict: judge(few, many),
            few,
            many,
        })
    }

    pub fn measure_all(
        &self,
        guests: &BTreeMap<String, PathBuf>,
        jobs: usize,
    ) -> Result<Vec<Measured>, String> {
        let list: Vec<_> = guests.iter().collect();
        let next = AtomicUsize::new(0);
        let rows = Mutex::new(Vec::new());
        std::thread::scope(|scope| {
            for _ in 0..jobs.clamp(1, list.len().max(1)) {
                scope.spawn(|| {
                    while let Some((unit, guest)) = list.get(next.fetch_add(1, Ordering::Relaxed)) {
                        let row = self.measure(unit, guest);
                        rows.lock().unwrap_or_else(|e| e.into_inner()).push(row);
                    }
                });
            }
        });
        let rows = rows.into_inner().unwrap_or_else(|e| e.into_inner());
        let mut rows = rows.into_iter().collect::<Result<Vec<_>, _>>()?;
        rows.sort_by(|a, b| a.unit.cmp(&b.unit));
        Ok(rows)
    }
}
