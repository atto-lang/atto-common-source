//! Runs one small guest program per shared library unit on a real compiler.
//!
//! A guest lives in `tests/fixtures/guests/<unit>.atto`. It is appended to its
//! unit, compiled, and `main` is called: 42 means every check passed, any other
//! value names the first failing check. See `contracts/stdlib-guests-v1`.
//!
//! A whole program that imports several units lives in
//! `tests/fixtures/library-programs/<name>.atto` and is called `programs/<name>`.
//!
//! A program that uses members supplied by the language, such as `option.map(f)`, lives in
//! `contracts/virtual-members-v1/programs/<name>.atto` and is called `members/<name>`. The
//! ones in the folder `refused` below it must not compile; `// refused: E_CODE` on their first
//! line says why.
//!
//! A suite is a program with named cases that uses the `std/test` unit. It lives in
//! `tests/suites/<name>.atto` and is called `suites/<name>`. It is judged by the lines it prints,
//! not by 42. The ones in the folder `failing` below it must fail; `// must fail: <reason>` on
//! their first line says how. See `docs/TESTING.md`.

pub mod bench;
pub mod memory;

use sha2::{Digest, Sha256};
use std::collections::{BTreeMap, BTreeSet};
use std::fs;
use std::io::Read;
use std::path::{Path, PathBuf};
use std::process::{Child, Command, Stdio};
use std::sync::{atomic::AtomicUsize, atomic::Ordering, Mutex};
use std::time::{Duration, Instant};

pub const LAYERS: [&str; 4] = ["core", "alloc", "std", "actor"];
pub const GUESTS: &str = "tests/fixtures/guests";
pub const PROGRAMS: &str = "tests/fixtures/library-programs";
const PROGRAM: &str = "programs/";
pub const MEMBERS: &str = "contracts/virtual-members-v1/programs";
const MEMBER: &str = "members/";
const BENCHMARK: &str = "benchmarks/";
pub const REFUSED: &str = "members/refused/";
const REFUSAL: &str = "// refused: ";
pub const SUITES: &str = "tests/suites";
pub const SUITE: &str = "suites/";
const FAILING: &str = "suites/failing/";
const MUST_FAIL: &str = "// must fail: ";
pub const BACKENDS: &str = "contracts/stdlib-guests-v1/backends.tsv";
pub const HEADER: &str = "unit\tstatus\tdetail\tsource\tguest";
const WITNESS: &str = "42";

#[derive(Clone, Copy, Debug, PartialEq, Eq)]
pub enum Status {
    /// The guest ran and returned 42.
    Pass,
    /// The guest ran and returned another value, or trapped.
    Fail,
    /// The compiler did not accept the unit with its guest.
    Rejected,
    /// The compiler or the guest did not finish in time.
    Timeout,
}

impl Status {
    pub fn name(self) -> &'static str {
        match self {
            Status::Pass => "pass",
            Status::Fail => "fail",
            Status::Rejected => "rejected",
            Status::Timeout => "timeout",
        }
    }

    pub fn parse(text: &str) -> Result<Self, String> {
        [Self::Pass, Self::Fail, Self::Rejected, Self::Timeout]
            .into_iter()
            .find(|status| status.name() == text)
            .ok_or_else(|| format!("unknown status {text:?}"))
    }
}

#[derive(Clone, Debug, PartialEq, Eq)]
pub struct Row {
    pub unit: String,
    pub status: Status,
    pub detail: String,
    /// Digest of the unit and everything it imports.
    pub source: String,
    pub guest: String,
}

/// Where a program leaves the value of its `main`.
#[derive(Clone, Copy, Debug, PartialEq, Eq)]
pub enum Witness {
    /// The exit status.
    Exit,
    /// The last line printed, with exit status 0.
    Stdout,
    /// An exit status other than 0, or else the last line printed.
    Either,
}

#[derive(Clone, Debug, PartialEq, Eq)]
pub struct Backend {
    pub compile: String,
    pub run: String,
    pub witness: Witness,
}

/// Every shared unit, as `<layer>/<path>` without the extension.
pub fn units(root: &Path) -> Result<BTreeSet<String>, String> {
    fn walk(base: &Path, dir: &Path, out: &mut BTreeSet<String>) -> Result<(), String> {
        for entry in fs::read_dir(dir).map_err(|e| format!("{}: {e}", dir.display()))? {
            let path = entry.map_err(|e| e.to_string())?.path();
            if path.is_dir() {
                walk(base, &path, out)?;
            } else if path.extension().is_some_and(|ext| ext == "atto") {
                let name = path.strip_prefix(base).map_err(|e| e.to_string())?;
                out.insert(name.with_extension("").to_string_lossy().replace('\\', "/"));
            }
        }
        Ok(())
    }
    let base = root.join("stdlib");
    let mut out = BTreeSet::new();
    for layer in LAYERS {
        let dir = base.join(layer);
        if dir.is_dir() {
            walk(&base, &dir, &mut out)?;
        }
    }
    Ok(out)
}

/// The whole programs, as `programs/<name>`.
pub fn programs(root: &Path) -> Result<BTreeMap<String, PathBuf>, String> {
    folder(&root.join(PROGRAMS), PROGRAM)
}

/// The programs about members, as `members/<name>` and `members/refused/<name>`.
pub fn members(root: &Path) -> Result<BTreeMap<String, PathBuf>, String> {
    let mut all = folder(&root.join(MEMBERS), MEMBER)?;
    all.extend(folder(&root.join(MEMBERS).join("refused"), REFUSED)?);
    Ok(all)
}

/// The suites, as `suites/<name>` and `suites/failing/<name>`.
pub fn suites(root: &Path) -> Result<BTreeMap<String, PathBuf>, String> {
    let mut all = folder(&root.join(SUITES), SUITE)?;
    all.extend(folder(&root.join(SUITES).join("failing"), FAILING)?);
    Ok(all)
}

/// The error that a program which must not compile names on its first line.
fn refusal<'a>(unit: &str, program: &'a str) -> Result<Option<&'a str>, String> {
    if !unit.starts_with(REFUSED) {
        return Ok(None);
    }
    let first = program.lines().next().unwrap_or_default();
    let code = first.strip_prefix(REFUSAL).map(str::trim);
    code.filter(|code| code.starts_with("E_"))
        .map(Some)
        .ok_or_else(|| format!("{unit}: the first line must be `{REFUSAL}E_CODE`"))
}

fn folder(dir: &Path, prefix: &str) -> Result<BTreeMap<String, PathBuf>, String> {
    let mut found = BTreeMap::new();
    let Ok(entries) = fs::read_dir(dir) else {
        return Ok(found);
    };
    for entry in entries {
        let path = entry.map_err(|e| e.to_string())?.path();
        if path.extension().is_some_and(|ext| ext == "atto") {
            let name = path.file_stem().unwrap_or_default().to_string_lossy();
            found.insert(format!("{prefix}{name}"), path.clone());
        }
    }
    Ok(found)
}

/// Everything that `run` can run: the guests, the whole programs, those about members, and the suites.
pub fn runnable(root: &Path) -> Result<BTreeMap<String, PathBuf>, String> {
    let mut all = guests(root)?;
    all.extend(programs(root)?);
    all.extend(members(root)?);
    all.extend(suites(root)?);
    Ok(all)
}

/// Maps each unit to its guest. A guest is `<layer>/<path>.atto`, or just
/// `<name>.atto` when only one unit directly in a layer has that name.
pub fn guests(root: &Path) -> Result<BTreeMap<String, PathBuf>, String> {
    let units = units(root)?;
    let dir = root.join(GUESTS);
    let mut found = BTreeMap::new();
    let mut pending = vec![dir.clone()];
    while let Some(next) = pending.pop() {
        let Ok(entries) = fs::read_dir(&next) else {
            continue;
        };
        for entry in entries {
            let path = entry.map_err(|e| e.to_string())?.path();
            if path.is_dir() {
                pending.push(path);
                continue;
            }
            if path.extension().is_none_or(|ext| ext != "atto") {
                continue;
            }
            let relative = path.strip_prefix(&dir).map_err(|e| e.to_string())?;
            let name = relative
                .with_extension("")
                .to_string_lossy()
                .replace('\\', "/");
            let unit = if name.contains('/') {
                units
                    .get(&name)
                    .cloned()
                    .ok_or(format!("guest {name}: no such unit"))?
            } else {
                let suffix = format!("/{name}");
                let mut named: Vec<_> = units.iter().filter(|u| u.ends_with(&suffix)).collect();
                // `vec` means alloc/vec, not alloc/policy/vec.
                let direct = |unit: &&String| unit.split('/').count() == 2;
                if named.iter().filter(|unit| direct(unit)).count() == 1 {
                    named.retain(direct);
                }
                match named.as_slice() {
                    [only] => (*only).clone(),
                    [] => return Err(format!("guest {name}: no such unit")),
                    _ => {
                        return Err(format!(
                            "guest {name}: {named:?} share this name, use <layer>/<path>.atto"
                        ))
                    }
                }
            };
            if found.insert(unit.clone(), path).is_some() {
                return Err(format!("{unit} has two guests"));
            }
        }
    }
    Ok(found)
}

/// The source that an import line names, as written, and the unit that it means.
/// `std.time`, `"std.time"` and the older `"atto.std/time"` are `std/time`.
fn import_target(line: &str) -> Option<(&str, String)> {
    let line = line.trim_start();
    let rest = line
        .strip_prefix("pub ")
        .unwrap_or(line)
        .strip_prefix("import ")?;
    let (_, written) = rest.split_once(" from ")?;
    let written = written.split_once(';')?.0.trim();
    let name = written.trim_matches('"');
    if let Some(unit) = name.strip_prefix("atto.") {
        return (name != written).then(|| (written, unit.to_string()));
    }
    let (layer, _) = name.split_once('.')?;
    let library = matches!(layer, "core" | "alloc" | "std" | "actor") && !name.contains('/');
    library.then(|| (written, name.replace('.', "/")))
}

fn staged_name(unit: &str) -> String {
    format!("{}.atto", unit.replace('/', "__"))
}

fn declares_module(source: &str) -> bool {
    source.lines().any(|line| {
        let line = line.trim_start();
        line.strip_prefix("pub ")
            .unwrap_or(line)
            .strip_prefix("define ")
            .map(|rest| rest.strip_prefix("pub ").unwrap_or(rest))
            .is_some_and(|rest| rest.starts_with("module "))
    })
}

/// Imported units go into a folder of their own. A folder is a namespace, and a
/// namespace holds one module of each name (atto-spec#1246), so `io` in
/// std/policy must not sit next to the `io` of core that it imports.
const IMPORTS: &str = "units";

/// Rewrites imports of library units to staged files. `folder` leads from the
/// importing file to the imported ones.
///
/// `import module` may only name a module that the file declares (atto-spec
/// language/static-imports-v2.md). Compilers relax that for their built-in
/// units but not for ordinary files, so a unit without a module is imported as
/// a namespace here.
fn localize(root: &Path, source: &str, folder: &str) -> Result<(String, Vec<String>), String> {
    let mut imports = Vec::new();
    let mut out = String::with_capacity(source.len());
    for line in source.split_inclusive('\n') {
        match import_target(line) {
            Some((written, unit)) => {
                let mut local = line.replace(
                    &format!(" from {written}"),
                    &format!(" from \"./{folder}{}\"", staged_name(&unit)),
                );
                if !declares_module(&read(&unit_path(root, &unit))?) {
                    local = local.replacen("import module ", "import namespace ", 1);
                }
                out.push_str(&local);
                imports.push(unit);
            }
            None => out.push_str(line),
        }
    }
    Ok((out, imports))
}

/// The import lines that give a guest the names it would have inside `unit`: the
/// unit's modules, or its public functions and types when it has no module, and
/// whatever the unit itself imports.
fn import_lines(unit: &str, source: &str, guest: &str) -> String {
    let mut out = String::new();
    for line in source.lines().filter(|line| import_target(line).is_some()) {
        out.push_str(line.trim_start().trim_start_matches("pub "));
        out.push('\n');
    }
    let is_name = |c: char| c.is_ascii_alphanumeric() || c == '_';
    let used: BTreeSet<&str> = guest.split(|c| !is_name(c)).collect();
    let mut seen = BTreeSet::new();
    for line in source.lines() {
        // Only declarations at the top level start at the left margin.
        let words: Vec<&str> = line.split(|c: char| !is_name(c)).collect();
        let public = words.contains(&"pub");
        let (kind, name) = match words.as_slice() {
            ["define", "module", name, ..]
            | ["define", "pub", "module", name, ..]
            | ["pub", "define", "module", name, ..] => ("module", *name),
            ["pub", "fnc", name, ..] | ["pub", "susp", "fnc", name, ..] => ("fnc", *name),
            // `pub extension mtd (int self) is_even(): bool` has the name after the receiver.
            ["pub", "extension", "mtd", ..] => {
                let after = line
                    .split_once(')')
                    .map_or("", |(_, rest)| rest)
                    .trim_start();
                (
                    "extension",
                    after.split(|c: char| !is_name(c)).next().unwrap_or(""),
                )
            }
            ["define", "pub", kind, name, ..] | ["pub", "define", kind, name, ..] => (*kind, *name),
            ["pub", kind @ ("class" | "struct" | "enum" | "interface" | "type"), name, ..] => {
                (*kind, *name)
            }
            _ => continue,
        };
        if (public || kind == "module") && used.contains(name) && seen.insert(name) {
            let library = unit.replace('/', ".");
            out.push_str(&format!("import {kind} {name} from {library};\n"));
        }
    }
    out
}

fn digest(parts: &[&[u8]]) -> String {
    let mut hash = Sha256::new();
    for part in parts {
        hash.update((part.len() as u64).to_le_bytes());
        hash.update(part);
    }
    hash.finalize()
        .iter()
        .take(8)
        .map(|b| format!("{b:02x}"))
        .collect()
}

fn read(path: &Path) -> Result<String, String> {
    fs::read_to_string(path).map_err(|e| format!("{}: {e}", path.display()))
}

fn unit_path(root: &Path, unit: &str) -> PathBuf {
    root.join("stdlib").join(format!("{unit}.atto"))
}

pub struct Program {
    pub main: String,
    pub imports: BTreeMap<String, String>,
    pub source: String,
    pub guest: String,
}

/// Where a guest program gets its unit from.
#[derive(Clone, Copy, Debug, PartialEq, Eq)]
pub enum Library {
    /// The unit's text is part of the program; the units it imports are files.
    Staged,
    /// The program imports the unit from the compiler: `from alloc.map`.
    BuiltIn,
}

/// Units that call operations of the host. A compiler allows those calls only in its own
/// copy of the file, so a program always imports these units from the compiler.
const HOST_UNITS: [&str; 4] = [
    "std/distributed/transaction",
    "std/env",
    "std/fs",
    "std/http",
];

impl Program {
    /// Writes the program and the files it imports; returns the path of its main file.
    pub fn write(&self, dir: &Path) -> Result<PathBuf, String> {
        let units = dir.join(IMPORTS);
        fs::create_dir_all(&units).map_err(|e| format!("{}: {e}", units.display()))?;
        for (name, text) in &self.imports {
            fs::write(units.join(name), text).map_err(|e| e.to_string())?;
        }
        // Files may import each other only inside a package.
        let manifest = "[package]\nname = \"program\"\nversion = \"0.0.0\"\n";
        fs::write(dir.join(".atto.pkg.toml"), manifest).map_err(|e| e.to_string())?;
        let src = dir.join("main.atto");
        fs::write(&src, &self.main).map_err(|e| e.to_string())?;
        Ok(src)
    }
}

/// Builds the program for one unit: its source, its guest, and its imports.
pub fn compose(root: &Path, unit: &str, guest: &Path, library: Library) -> Result<Program, String> {
    // A whole program brings its own imports and has no unit text before it.
    let whole = [PROGRAM, MEMBER, BENCHMARK, SUITE]
        .iter()
        .any(|group| unit.starts_with(group));
    let (source, guest) = if whole {
        (read(guest)?, String::new())
    } else {
        (read(&unit_path(root, unit))?, read(guest)?)
    };
    let (main, first) = localize(root, &source, &format!("{IMPORTS}/"))?;
    let mut imports = BTreeMap::new();
    let mut originals = BTreeMap::new();
    let mut pending = first;
    while let Some(next) = pending.pop() {
        if next == unit || originals.contains_key(&next) {
            continue;
        }
        let text = read(&unit_path(root, &next))?;
        let (local, more) = localize(root, &text, "")?;
        imports.insert(staged_name(&next), local);
        originals.insert(next, text);
        pending.extend(more);
    }
    let mut parts = vec![source.as_bytes()];
    parts.extend(originals.values().map(|text| text.as_bytes()));
    if library == Library::BuiltIn || HOST_UNITS.contains(&unit) {
        return Ok(Program {
            source: digest(&parts),
            guest: digest(&[guest.as_bytes()]),
            main: if whole {
                source.clone()
            } else {
                format!("{}\n{guest}", import_lines(unit, &source, &guest))
            },
            imports: BTreeMap::new(),
        });
    }
    Ok(Program {
        source: digest(&parts),
        guest: digest(&[guest.as_bytes()]),
        main: format!("{}\n{}", main.trim_end(), guest),
        imports,
    })
}

pub fn backends(text: &str) -> Result<BTreeMap<String, Backend>, String> {
    let mut lines = text
        .lines()
        .filter(|l| !l.is_empty() && !l.starts_with('#'));
    if lines.next() != Some("backend\tcompile\trun\twitness") {
        return Err(format!("{BACKENDS}: unexpected header"));
    }
    let mut out = BTreeMap::new();
    for line in lines {
        let cells: Vec<_> = line.split('\t').collect();
        let [name, compile, run, witness] = cells.as_slice() else {
            return Err(format!("{BACKENDS}: expected 4 columns in {line:?}"));
        };
        let witness = match *witness {
            "exit" => Witness::Exit,
            "stdout" => Witness::Stdout,
            "either" => Witness::Either,
            other => return Err(format!("{BACKENDS}: unknown witness {other:?}")),
        };
        let backend = Backend {
            compile: compile.to_string(),
            run: run.to_string(),
            witness,
        };
        if out.insert(name.to_string(), backend).is_some() {
            return Err(format!("{BACKENDS}: {name} is listed twice"));
        }
    }
    Ok(out)
}

impl Backend {
    /// What `main` returned, if the program came to its end.
    fn witness(&self, done: &Outcome) -> Option<String> {
        let exit = done.code.map(|code| code.to_string());
        let printed = done.stdout.lines().last().map(|l| l.trim().to_string());
        match (self.witness, done.code) {
            (Witness::Exit, _) => exit,
            (Witness::Either, Some(code)) if code != 0 => exit,
            (_, Some(0)) => printed,
            _ => None,
        }
    }

    /// What the `main` of a suite returned. Its last line is the summary where a compiler does
    /// not print the 0 that `main` returned.
    fn returned(&self, done: &Outcome) -> Option<i64> {
        let value = self.witness(done).and_then(|value| value.parse().ok());
        let silent = self.witness == Witness::Either && done.code == Some(0);
        value.or(silent.then_some(0))
    }
}

struct Outcome {
    code: Option<i32>,
    stdout: String,
    stderr: String,
}

fn drain(stream: impl Read + Send + 'static) -> std::thread::JoinHandle<String> {
    std::thread::spawn(move || {
        const KEEP: usize = 256 * 1024;
        let mut stream = stream;
        let mut kept = Vec::new();
        let mut chunk = [0u8; 8192];
        // Keep reading past the limit, so a noisy guest never blocks on a full pipe.
        while let Ok(count) = stream.read(&mut chunk) {
            if count == 0 {
                break;
            }
            let room = KEEP.saturating_sub(kept.len()).min(count);
            kept.extend_from_slice(&chunk[..room]);
        }
        String::from_utf8_lossy(&kept).into_owned()
    })
}

/// Runs a command without a shell. `None` means it ran out of time.
fn execute(words: &[String], limit: Duration) -> Result<Option<Outcome>, String> {
    Ok(execute_measured(words, limit)?.map(|(outcome, _)| outcome))
}

/// What a process used: its largest memory in bytes, and the time of the processor.
#[derive(Clone, Copy, Debug, Default)]
struct Used {
    peak: u64,
    processor: Duration,
}

/// The child's exit code and what it used, once it has ended.
#[cfg(unix)]
fn ended(child: &mut Child) -> Result<Option<(Option<i32>, Used)>, String> {
    let (mut status, mut usage) = (0, std::mem::MaybeUninit::<libc::rusage>::zeroed());
    // SAFETY: both pointers are valid for the call, and an all-zero rusage is valid. This is
    // the only place that waits for the child, so its process id cannot have been reused.
    let (pid, usage) = unsafe {
        let pid = libc::wait4(
            child.id() as i32,
            &mut status,
            libc::WNOHANG,
            usage.as_mut_ptr(),
        );
        (pid, usage.assume_init())
    };
    if pid < 0 {
        return Err(std::io::Error::last_os_error().to_string());
    }
    // macOS counts bytes, Linux counts KiB.
    let unit = if cfg!(target_os = "macos") { 1 } else { 1024 };
    let code = libc::WIFEXITED(status).then(|| libc::WEXITSTATUS(status));
    let time = |t: libc::timeval| Duration::new(t.tv_sec as u64, t.tv_usec as u32 * 1000);
    let used = Used {
        peak: usage.ru_maxrss as u64 * unit,
        processor: time(usage.ru_utime) + time(usage.ru_stime),
    };
    Ok((pid > 0).then_some((code, used)))
}

#[cfg(not(unix))]
fn ended(child: &mut Child) -> Result<Option<(Option<i32>, Used)>, String> {
    let status = child.try_wait().map_err(|e| e.to_string())?;
    Ok(status.map(|status| (status.code(), Used::default())))
}

/// `execute`, and what the process used.
fn execute_measured(words: &[String], limit: Duration) -> Result<Option<(Outcome, Used)>, String> {
    let (program, args) = words.split_first().ok_or("empty command")?;
    let mut child = Command::new(program)
        .args(args)
        .stdin(Stdio::null())
        .stdout(Stdio::piped())
        .stderr(Stdio::piped())
        .spawn()
        .map_err(|e| format!("cannot start {program}: {e}"))?;
    let stdout = drain(child.stdout.take().ok_or("no stdout")?);
    let stderr = drain(child.stderr.take().ok_or("no stderr")?);
    let started = Instant::now();
    let status = loop {
        if let Some(result) = ended(&mut child)? {
            break Some(result);
        }
        if started.elapsed() >= limit {
            let _ = child.kill();
            let _ = child.wait();
            break None;
        }
        std::thread::sleep(Duration::from_millis(10));
    };
    let Some((code, used)) = status else {
        return Ok(None);
    };
    let outcome = Outcome {
        code,
        stdout: stdout.join().unwrap_or_default(),
        stderr: stderr.join().unwrap_or_default(),
    };
    Ok(Some((outcome, used)))
}

/// Splits a command on spaces and fills in the placeholders. `{compiler}` and
/// `{runner}` may themselves hold several words; paths stay one word.
pub fn expand(
    template: &str,
    compiler: &[String],
    runner: &[String],
    src: &str,
    out: &str,
) -> Vec<String> {
    template
        .split_whitespace()
        .flat_map(|word| match word {
            "{compiler}" => compiler.to_vec(),
            "{runner}" => runner.to_vec(),
            "{src}" => vec![src.to_string()],
            "{out}" => vec![out.to_string()],
            other => vec![other.to_string()],
        })
        .collect()
}

/// The most useful line of a diagnostic, without local paths or tabs.
fn explain(outcome: &Outcome, dir: &Path) -> String {
    let text = format!("{}\n{}", outcome.stderr, outcome.stdout);
    let lines: Vec<_> = text
        .lines()
        .map(str::trim)
        .filter(|l| !l.is_empty())
        .collect();
    let line = lines
        .iter()
        .find(|l| l.contains("E_"))
        .or_else(|| {
            lines
                .iter()
                .find(|l| l.to_ascii_lowercase().contains("error"))
        })
        .or(lines.last())
        .copied()
        .unwrap_or("no output");
    let line = line
        .replace(&format!("{}/", dir.display()), "")
        .replace('\t', " ");
    line.chars().take(160).collect()
}

/// Whether a message has this error code. A compiler may put its own name in place of the `E`:
/// the .NET compiler says `NET_NOMINAL_MOVED` for `E_MOVED`.
fn names(message: &str, code: &str) -> bool {
    message
        .split(|c: char| !c.is_ascii_alphanumeric() && c != '_')
        .any(|word| word == code || word.ends_with(code.trim_start_matches('E')))
}

/// Checks the lines that a suite printed, and that `main` returned 0 only if all is well.
/// The reason for a failure is the same on every compiler.
pub fn check_receipt(stdout: &str, returned: Option<i64>) -> Result<(), String> {
    let mut titles = BTreeSet::new();
    let mut counts = [0usize; 3];
    let mut failures = Vec::new();
    let mut summary = None;
    for line in stdout.lines().filter_map(|l| l.strip_prefix("ORES_TEST|")) {
        if summary.is_some() {
            return Err("a line after the summary".into());
        }
        let (kind, rest) = line.split_once('|').unwrap_or((line, ""));
        if kind == "SUMMARY" {
            summary = Some(rest);
            continue;
        }
        let at = ["PASS", "FAIL", "SKIP"].iter().position(|k| *k == kind);
        let at = at.ok_or_else(|| format!("unknown line {line:?}"))?;
        let (title, why) = rest.split_once('|').unwrap_or((rest, ""));
        if title.is_empty() || !titles.insert(title) {
            return Err(format!("case {title:?} is unnamed or listed twice"));
        }
        counts[at] += 1;
        if kind == "FAIL" {
            failures.push(format!("{title}: {why}"));
        }
    }
    let summary = summary.ok_or("no summary: the suite did not finish")?;
    let [passed, failed, skipped] = counts;
    let total = passed + failed + skipped;
    let expected =
        format!("total={total}|passed={passed}|failed={failed}|skipped={skipped}|filtered=0");
    if summary != expected {
        return Err(format!("summary says {summary}, the cases say {expected}"));
    }
    if failed > 0 {
        let hidden = if returned == Some(0) {
            ", but main returned 0"
        } else {
            ""
        };
        return Err(format!(
            "{failed} of {total} cases failed{hidden}; {}",
            failures.join("; ")
        ));
    }
    if passed == 0 {
        return Err("no case ran".into());
    }
    match returned {
        Some(0) => Ok(()),
        Some(value) => Err(format!("every case passed, but main returned {value}")),
        None => Err("every case passed, but the program crashed".into()),
    }
}

pub struct Job<'a> {
    pub root: &'a Path,
    pub backend: &'a Backend,
    pub compiler: &'a [String],
    pub runner: &'a [String],
    pub limit: Duration,
    pub work: &'a Path,
    pub library: Library,
}

impl Job<'_> {
    pub fn run_one(&self, unit: &str, guest: &Path) -> Result<Row, String> {
        let program = compose(self.root, unit, guest, self.library)?;
        let dir = self.work.join(unit.replace('/', "__"));
        let src = program.write(&dir)?;
        let (status, detail) = if unit.starts_with(SUITE) {
            self.judge_suite(unit, &program.main, &dir, &src)?
        } else {
            match refusal(unit, &program.main)? {
                Some(code) => self.judge_refusal(&dir, &src, code)?,
                None => self.judge(&dir, &src)?,
            }
        };
        Ok(Row {
            unit: unit.to_string(),
            status,
            detail,
            source: program.source,
            guest: program.guest,
        })
    }

    /// A program that must not compile passes when the compiler refuses it for the named reason.
    fn judge_refusal(
        &self,
        dir: &Path,
        src: &Path,
        code: &str,
    ) -> Result<(Status, String), String> {
        let (src, out) = (
            src.display().to_string(),
            dir.join("main.out").display().to_string(),
        );
        let command = expand(
            &self.backend.compile,
            self.compiler,
            self.runner,
            &src,
            &out,
        );
        Ok(match execute(&command, self.limit)? {
            None => (Status::Timeout, "compile".into()),
            Some(done) if done.code == Some(0) => {
                (Status::Fail, format!("accepted, but {code} was expected"))
            }
            Some(done) if names(&done.stderr, code) || names(&done.stdout, code) => {
                (Status::Pass, String::new())
            }
            Some(done) => (Status::Rejected, explain(&done, dir)),
        })
    }

    /// A suite passes by what it printed. One that must fail passes when it fails for the reason
    /// on its first line.
    fn judge_suite(
        &self,
        unit: &str,
        program: &str,
        dir: &Path,
        src: &Path,
    ) -> Result<(Status, String), String> {
        let first = program.lines().next().unwrap_or_default();
        let reason = first.strip_prefix(MUST_FAIL);
        if reason.is_some() != unit.starts_with(FAILING) {
            return Err(format!(
                "{unit}: suites in {FAILING}, and only those, start with `{MUST_FAIL}<reason>`"
            ));
        }
        let done = match self.outcome(dir, src)? {
            Ok(done) => done,
            Err(stopped) => return Ok(stopped),
        };
        let why = match check_receipt(&done.stdout, self.backend.returned(&done)) {
            Ok(()) if reason.is_none() => return Ok((Status::Pass, String::new())),
            Ok(()) => "it passed, but must fail".into(),
            Err(why) if reason == Some(why.as_str()) => return Ok((Status::Pass, String::new())),
            Err(why) if why.starts_with("no summary") => {
                format!("{why}; {}", explain(&done, dir))
            }
            Err(why) => why,
        };
        Ok((Status::Fail, why.replace('\t', " ")))
    }

    fn judge(&self, dir: &Path, src: &Path) -> Result<(Status, String), String> {
        let done = match self.outcome(dir, src)? {
            Ok(done) => done,
            Err(stopped) => return Ok(stopped),
        };
        Ok(match self.backend.witness(&done) {
            Some(value) if value == WITNESS => (Status::Pass, String::new()),
            Some(value) if value != "1" && value.parse::<i64>().is_ok() => {
                (Status::Fail, format!("returned {value}"))
            }
            _ => (Status::Fail, explain(&done, dir)),
        })
    }

    /// Compiles and runs a program. The inner error says why it did not come to its end.
    fn outcome(&self, dir: &Path, src: &Path) -> Result<Result<Outcome, (Status, String)>, String> {
        let (src, out) = (
            src.display().to_string(),
            dir.join("main.out").display().to_string(),
        );
        let command = |template: &str| expand(template, self.compiler, self.runner, &src, &out);
        match execute(&command(&self.backend.compile), self.limit)? {
            None => return Ok(Err((Status::Timeout, "compile".into()))),
            Some(done) if done.code != Some(0) => {
                return Ok(Err((Status::Rejected, explain(&done, dir))))
            }
            Some(_) => {}
        }
        let done = execute(&command(&self.backend.run), self.limit)?;
        Ok(done.ok_or((Status::Timeout, "run".into())))
    }

    /// Runs every guest on up to `jobs` threads; rows come back sorted by unit.
    pub fn run_all(
        &self,
        guests: &BTreeMap<String, PathBuf>,
        jobs: usize,
    ) -> Result<Vec<Row>, String> {
        let list: Vec<_> = guests.iter().collect();
        let next = AtomicUsize::new(0);
        let rows = Mutex::new(Vec::new());
        std::thread::scope(|scope| {
            for _ in 0..jobs.clamp(1, list.len().max(1)) {
                scope.spawn(|| {
                    while let Some((unit, guest)) = list.get(next.fetch_add(1, Ordering::Relaxed)) {
                        let row = self.run_one(unit, guest);
                        rows.lock().unwrap_or_else(|e| e.into_inner()).push(row);
                    }
                });
            }
        });
        let mut rows = rows
            .into_inner()
            .unwrap_or_else(|e| e.into_inner())
            .into_iter()
            .collect::<Result<Vec<_>, _>>()?;
        rows.sort_by(|a, b| a.unit.cmp(&b.unit));
        Ok(rows)
    }
}

pub fn render(rows: &[Row], revision: &str) -> String {
    let mut out = format!("# compiler revision: {revision}\n{HEADER}\n");
    for row in rows {
        out.push_str(&format!(
            "{}\t{}\t{}\t{}\t{}\n",
            row.unit,
            row.status.name(),
            row.detail,
            row.source,
            row.guest
        ));
    }
    out
}

pub fn parse_results(text: &str) -> Result<BTreeMap<String, Row>, String> {
    let mut lines = text
        .lines()
        .filter(|l| !l.is_empty() && !l.starts_with('#'));
    if lines.next() != Some(HEADER) {
        return Err("results: unexpected header".into());
    }
    let mut out = BTreeMap::new();
    for line in lines {
        let cells: Vec<_> = line.split('\t').collect();
        let [unit, status, detail, source, guest] = cells.as_slice() else {
            return Err(format!("results: expected 5 columns in {line:?}"));
        };
        let row = Row {
            unit: unit.to_string(),
            status: Status::parse(status)?,
            detail: detail.to_string(),
            source: source.to_string(),
            guest: guest.to_string(),
        };
        if out.insert(unit.to_string(), row).is_some() {
            return Err(format!("results: {unit} is listed twice"));
        }
    }
    Ok(out)
}

/// Units that passed in `before` and do not pass, or were not run, in `after`.
pub fn regressions(before: &BTreeMap<String, Row>, after: &BTreeMap<String, Row>) -> Vec<String> {
    before
        .values()
        .filter(|row| row.status == Status::Pass)
        .filter_map(|row| match after.get(&row.unit) {
            None => Some(format!("{}: passed before, not run now", row.unit)),
            Some(now) if now.status != Status::Pass => Some(format!(
                "{}: passed before, now {} ({})",
                row.unit,
                now.status.name(),
                now.detail
            )),
            Some(_) => None,
        })
        .collect()
}

/// Recorded rows whose unit, imports or guest changed since they were run.
pub fn stale(root: &Path, rows: &BTreeMap<String, Row>) -> Result<Vec<String>, String> {
    let guests = runnable(root)?;
    let mut out = Vec::new();
    for row in rows.values() {
        let Some(guest) = guests.get(&row.unit) else {
            out.push(format!("{}: unit or guest no longer exists", row.unit));
            continue;
        };
        let now = compose(root, &row.unit, guest, Library::Staged)?;
        if now.source != row.source || now.guest != row.guest {
            out.push(format!("{}: changed since it was last run", row.unit));
        }
    }
    Ok(out)
}
