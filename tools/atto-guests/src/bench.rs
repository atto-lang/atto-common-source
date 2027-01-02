//! Measures how long library code takes.
//!
//! A benchmark is a program with a `fnc work(int round): int` and a `main` that
//! checks what `work` returns. The tool calls `work` many times in one process
//! and reads how much processor time that process took, which other programs on
//! the machine disturb less than the time on the clock. The time of a run with
//! one call is subtracted, so the start of the process does not count.
use crate::{compose, execute_measured, expand, explain, folder, Backend, Library};
use crate::{BENCHMARK, WITNESS};
use std::collections::BTreeMap;
use std::fs;
use std::path::{Path, PathBuf};
use std::time::Duration;

pub const BENCHMARKS: &str = "tests/fixtures/library-benchmarks";
pub const HEADER: &str = "benchmark\tns_per_round\trounds\tspread_percent";
/// A process is run so often, and the fastest run counts.
const RUNS: usize = 5;
const MOST_ROUNDS: u64 = 1_000_000_000;

#[derive(Debug, Clone, PartialEq)]
pub struct Timing {
    pub ns_per_round: f64,
    pub rounds: u64,
    /// How much longer the slowest run took than the fastest.
    pub spread_percent: u64,
}

pub fn benchmarks(root: &Path) -> Result<BTreeMap<String, PathBuf>, String> {
    folder(&root.join(BENCHMARKS), BENCHMARK)
}

/// The program that checks its answers once and then calls `work` so many times.
/// `None` if it does not have both functions.
pub fn timed(program: &str, rounds: u64) -> Option<String> {
    let main = "pub fnc main(): int {";
    let once = |text: &str| program.matches(text).count() == 1;
    if !once(main) || !once("fnc work(int round): int {") {
        return None;
    }
    // The sum depends on every answer, so no compiler can leave a call out.
    Some(format!(
        "{}\n{main}\n  val int answer = checked_answers();\n  \
         if answer != {WITNESS} do return answer; fi\n  let mut int sum = 0;\n  \
         for (let mut int round = 0; round < {rounds}; round++) {{\n    \
         set sum <- Integer.rem(sum + work(round), 1000003);\n  }}\n  \
         return sum == -1000003 ? 1 : {WITNESS};\n}}\n",
        program
            .replacen(main, "fnc checked_answers(): int {", 1)
            .trim_end()
    ))
}

/// How many rounds to try next, when `rounds` took `took` and `goal` is wanted.
pub fn more(rounds: u64, took: Duration, goal: Duration) -> u64 {
    let factor = goal.as_secs_f64() * 1.2 / took.as_secs_f64().max(1e-9);
    (rounds as f64 * factor.clamp(2.0, 20.0)).ceil() as u64
}

pub struct Bench<'a> {
    pub root: &'a Path,
    pub backend: &'a Backend,
    pub compiler: &'a [String],
    pub runner: &'a [String],
    pub limit: Duration,
    pub work: &'a Path,
    pub library: Library,
    /// The least processor time that the rounds together should take.
    pub goal: Duration,
}

impl Bench<'_> {
    /// The processor times of `runs` runs, sorted, or why there are none.
    fn times(
        &self,
        unit: &str,
        file: &Path,
        rounds: u64,
        runs: usize,
    ) -> Result<Result<Vec<Duration>, String>, String> {
        let mut program = compose(self.root, unit, file, self.library)?;
        program.main = timed(&program.main, rounds)
            .ok_or_else(|| format!("{unit}: needs `fnc work(int round): int` and `main`"))?;
        let dir = self.work.join(unit.replace('/', "__"));
        let src = program.write(&dir)?.display().to_string();
        let out = dir.join("main.out").display().to_string();
        let command = |template: &str| expand(template, self.compiler, self.runner, &src, &out);
        let Some((built, _)) = execute_measured(&command(&self.backend.compile), self.limit)?
        else {
            return Ok(Err("compile timed out".into()));
        };
        if built.code != Some(0) {
            return Ok(Err(explain(&built, &dir)));
        }
        let mut times = Vec::new();
        for _ in 0..runs {
            let Some((ran, used)) = execute_measured(&command(&self.backend.run), self.limit)?
            else {
                return Ok(Err(format!("{rounds} rounds timed out")));
            };
            match self.backend.witness(&ran) {
                Some(value) if value == WITNESS => times.push(used.processor),
                Some(value) if ran.stderr.trim().is_empty() => {
                    return Ok(Err(format!("returned {value}")))
                }
                _ => return Ok(Err(explain(&ran, &dir))),
            }
        }
        let _ = fs::remove_dir_all(&dir);
        times.sort();
        Ok(Ok(times))
    }

    pub fn measure(&self, unit: &str, file: &Path) -> Result<Result<Timing, String>, String> {
        let start = match self.times(unit, file, 1, RUNS)? {
            Ok(times) => times[0],
            Err(reason) => return Ok(Err(reason)),
        };
        let mut rounds = 100;
        loop {
            let took = match self.times(unit, file, rounds, 1)? {
                Ok(times) => times[0].saturating_sub(start),
                Err(reason) => return Ok(Err(reason)),
            };
            if took >= self.goal {
                break;
            }
            rounds = more(rounds, took, self.goal);
            if rounds > MOST_ROUNDS {
                return Ok(Err("a round takes no time that can be measured".into()));
            }
        }
        Ok(self.times(unit, file, rounds, RUNS)?.map(|times| {
            let net = |at: usize| times[at].saturating_sub(start).as_secs_f64().max(1e-9);
            let (best, worst) = (net(0), net(times.len() - 1));
            Timing {
                ns_per_round: best * 1e9 / (rounds - 1) as f64,
                rounds,
                spread_percent: ((worst / best - 1.0) * 100.0).round() as u64,
            }
        }))
    }
}

/// How a benchmark does on two compilers.
#[derive(Debug, Clone, PartialEq)]
pub enum Compared {
    /// The times of one round, before and now.
    Same(Timing, Timing),
    Slower(Timing, Timing),
    /// Only the newer compiler runs it. Why the older does not.
    New(Timing, String),
    /// Only the older compiler runs it. Why the newer does not.
    Lost(String),
    Neither(String),
}

/// A busy machine can make one measurement slow. Code that is slower is slower every time.
const TRIES: usize = 3;

impl Bench<'_> {
    /// Measures with `older` and then with this compiler, on the same machine. What looks over
    /// `percent` slower is measured again with both.
    pub fn against(
        &self,
        older: &Bench,
        unit: &str,
        file: &Path,
        percent: u64,
    ) -> Result<Compared, String> {
        let mut tries = 1;
        loop {
            let before = older.measure(unit, file)?;
            let now = self.measure(unit, file)?;
            let (before, now) = match (before, now) {
                (Ok(before), Ok(now)) => (before, now),
                (Err(reason), Ok(now)) => return Ok(Compared::New(now, reason)),
                (Ok(_), Err(reason)) => return Ok(Compared::Lost(reason)),
                (Err(_), Err(reason)) => return Ok(Compared::Neither(reason)),
            };
            if !is_slower(&before, &now, percent) {
                return Ok(Compared::Same(before, now));
            }
            if tries == TRIES {
                return Ok(Compared::Slower(before, now));
            }
            tries += 1;
        }
    }
}

fn is_slower(before: &Timing, now: &Timing, percent: u64) -> bool {
    now.ns_per_round > before.ns_per_round * (1.0 + percent as f64 / 100.0)
}

pub fn render(timings: &BTreeMap<String, Timing>) -> String {
    let mut text = format!("{HEADER}\n");
    for (name, t) in timings {
        text += &format!(
            "{name}\t{:.1}\t{}\t{}\n",
            t.ns_per_round, t.rounds, t.spread_percent
        );
    }
    text
}

pub fn parse(text: &str) -> Result<BTreeMap<String, Timing>, String> {
    let mut lines = text.lines();
    if lines.next() != Some(HEADER) {
        return Err(format!("expected the header {HEADER:?}"));
    }
    lines
        .map(|line| {
            let wrong = || format!("not a result of a benchmark: {line:?}");
            let cells: Vec<_> = line.split('\t').collect();
            let [name, ns, rounds, spread] = cells[..] else {
                return Err(wrong());
            };
            let timing = Timing {
                ns_per_round: ns.parse().map_err(|_| wrong())?,
                rounds: rounds.parse().map_err(|_| wrong())?,
                spread_percent: spread.parse().map_err(|_| wrong())?,
            };
            if !timing.ns_per_round.is_finite() || timing.ns_per_round < 0.0 {
                return Err(wrong());
            }
            Ok((name.to_string(), timing))
        })
        .collect()
}

/// What takes more than `percent` longer than before, or has no result any more.
pub fn slower(
    before: &BTreeMap<String, Timing>,
    after: &BTreeMap<String, Timing>,
    percent: u64,
) -> Vec<String> {
    let mut found = Vec::new();
    for (name, old) in before {
        let Some(new) = after.get(name) else {
            found.push(format!("{name}: no result any more"));
            continue;
        };
        if is_slower(old, new, percent) {
            found.push(format!(
                "{name}: {:.1} ns per round, was {:.1}",
                new.ns_per_round, old.ns_per_round
            ));
        }
    }
    found
}
