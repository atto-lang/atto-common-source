use atto_guests::*;
use std::collections::BTreeMap;
use std::fs;
use std::path::{Path, PathBuf};
use std::process::ExitCode;
use std::time::Duration;

const USAGE: &str = "usage:
  atto-guests run --backend NAME --compiler 'CMD' [--runner 'CMD'] --revision SHA --out FILE
                  [--root DIR] [--unit LAYER/NAME]... [--jobs N] [--timeout SECONDS]
                  [--library staged|built-in]         built-in: import the units that come with
                                                      the compiler, as a user's program does
  atto-guests programs --backend NAME --compiler 'CMD' [--runner 'CMD'] [--revision SHA --out FILE]
                  [--root DIR] [--program NAME]... [--jobs N] [--timeout SECONDS]
                  [--library staged|built-in]         the programs in tests/programs; fails
                                                      unless every one passes
  atto-guests gate --baseline FILE --results FILE     fail if a unit that passed no longer passes
  atto-guests coverage [--root DIR] [--min N]         units with and without a guest
  atto-guests table [--root DIR]                      Markdown table of the recorded results";

#[derive(Default)]
struct Options {
    values: BTreeMap<String, String>,
    units: Vec<String>,
}

impl Options {
    fn parse(args: &[String], allowed: &[&str]) -> Result<Self, String> {
        let mut options = Self::default();
        let mut rest = args.iter();
        while let Some(flag) = rest.next() {
            let name = flag.strip_prefix("--").filter(|n| allowed.contains(n));
            let name = name.ok_or_else(|| format!("unexpected argument {flag:?}\n{USAGE}"))?;
            let value = rest.next().ok_or_else(|| format!("{flag} needs a value"))?;
            if name == "unit" || name == "program" {
                options.units.push(value.clone());
            } else if options.values.insert(name.into(), value.clone()).is_some() {
                return Err(format!("{flag} was given twice"));
            }
        }
        Ok(options)
    }

    fn get(&self, name: &str) -> Result<&str, String> {
        self.values
            .get(name)
            .map(String::as_str)
            .ok_or_else(|| format!("--{name} is required\n{USAGE}"))
    }

    fn number(&self, name: &str, default: u64) -> Result<u64, String> {
        match self.values.get(name) {
            None => Ok(default),
            Some(text) => text
                .parse()
                .map_err(|_| format!("--{name}: {text:?} is not a number")),
        }
    }

    fn root(&self) -> PathBuf {
        PathBuf::from(self.values.get("root").map_or(".", String::as_str))
    }
}

fn read(path: &str) -> Result<String, String> {
    fs::read_to_string(path).map_err(|e| format!("{path}: {e}"))
}

fn words(text: &str) -> Vec<String> {
    text.split_whitespace().map(str::to_string).collect()
}

#[derive(Clone, Copy, PartialEq, Eq)]
enum Kind {
    Guests,
    Programs,
}

fn run(args: &[String], kind: Kind) -> Result<(), String> {
    let (one, many) = match kind {
        Kind::Guests => ("unit", "guests"),
        Kind::Programs => ("program", "programs"),
    };
    let options = Options::parse(
        args,
        &[
            "backend", "compiler", "runner", "revision", "out", "root", "jobs", "timeout",
            "library", one,
        ],
    )?;
    let root = options.root();
    let name = options.get("backend")?;
    let known = backends(&read(&root.join(BACKENDS).display().to_string())?)?;
    let backend = known
        .get(name)
        .ok_or_else(|| format!("{name} is not in {BACKENDS}"))?;
    let compiler = words(options.get("compiler")?);
    let runner = words(options.values.get("runner").map_or("", String::as_str));
    if runner.is_empty() && format!("{} {}", backend.compile, backend.run).contains("{runner}") {
        return Err(format!("{name} needs --runner"));
    }
    let library = match options.values.get("library").map(String::as_str) {
        None | Some("staged") => Library::Staged,
        Some("built-in") => Library::BuiltIn,
        Some(other) => return Err(format!("--library {other}: use staged or built-in")),
    };
    // A guest run is made to be recorded. A test run may just be looked at.
    let record = if kind == Kind::Guests || options.values.contains_key("out") {
        Some((options.get("revision")?, options.get("out")?))
    } else {
        None
    };
    let mut items = match kind {
        Kind::Guests => guests(&root)?,
        Kind::Programs => programs(&root)?,
    };
    for wanted in &options.units {
        if !items.contains_key(wanted) {
            return Err(match kind {
                Kind::Guests => format!("{wanted} has no guest"),
                Kind::Programs => format!("there is no program {wanted}"),
            });
        }
    }
    if !options.units.is_empty() {
        items.retain(|item, _| options.units.contains(item));
    }
    if items.is_empty() {
        return Err(format!("no {many} to run"));
    }
    let work = std::env::temp_dir().join(format!("atto-guests-{}", std::process::id()));
    fs::create_dir(&work).map_err(|e| format!("{}: {e}", work.display()))?;
    // Some compilers refuse a path with a link in it, and on macOS the temporary folder has one.
    let work = work
        .canonicalize()
        .map_err(|e| format!("{}: {e}", work.display()))?;
    let job = Job {
        root: &root,
        backend,
        compiler: &compiler,
        runner: &runner,
        limit: Duration::from_secs(options.number("timeout", 60)?),
        work: &work,
        library,
    };
    let jobs = options.number("jobs", 4)? as usize;
    let rows = match kind {
        Kind::Guests => job.run_all(&items, jobs),
        Kind::Programs => job.run_programs(&items, jobs),
    };
    let _ = fs::remove_dir_all(&work);
    let rows = rows?;
    if let Some((revision, out)) = record {
        fs::write(out, render(&rows, revision)).map_err(|e| format!("{out}: {e}"))?;
    }
    for row in rows.iter().filter(|row| row.status != Status::Pass) {
        println!("{:<9} {}  {}", row.status.name(), row.unit, row.detail);
    }
    let passed = rows.iter().filter(|row| row.status == Status::Pass).count();
    println!("{name}: {passed} of {} {many} pass", rows.len());
    if kind == Kind::Programs && passed != rows.len() {
        return Err(format!("{} programs did not pass", rows.len() - passed));
    }
    Ok(())
}

fn gate(args: &[String]) -> Result<(), String> {
    let options = Options::parse(args, &["baseline", "results"])?;
    let before = parse_results(&read(options.get("baseline")?)?)?;
    let after = parse_results(&read(options.get("results")?)?)?;
    let lost = regressions(&before, &after);
    if lost.is_empty() {
        println!("no regressions in {} recorded units", before.len());
        return Ok(());
    }
    Err(format!(
        "{} regressions\n  {}",
        lost.len(),
        lost.join("\n  ")
    ))
}

fn coverage(args: &[String]) -> Result<(), String> {
    let options = Options::parse(args, &["root", "min"])?;
    let root = options.root();
    let (units, guests) = (units(&root)?, guests(&root)?);
    for unit in units.iter().filter(|unit| !guests.contains_key(*unit)) {
        println!("no guest  {unit}");
    }
    println!("{} of {} units have a guest", guests.len(), units.len());
    let min = options.number("min", 0)? as usize;
    if guests.len() < min {
        return Err(format!("expected at least {min} guests"));
    }
    Ok(())
}

type Stale = fn(&Path, &BTreeMap<String, Row>) -> Result<Vec<String>, String>;

fn print_table(
    root: &Path,
    folder: &str,
    title: &str,
    items: &BTreeMap<String, PathBuf>,
    stale: Stale,
) -> Result<(), String> {
    let dir = root.join(folder);
    let mut results = BTreeMap::new();
    for entry in fs::read_dir(&dir).map_err(|e| format!("{}: {e}", dir.display()))? {
        let path = entry.map_err(|e| e.to_string())?.path();
        if path.extension().is_some_and(|ext| ext == "tsv") {
            let name = path
                .file_stem()
                .unwrap_or_default()
                .to_string_lossy()
                .into_owned();
            let rows = parse_results(&read(&path.display().to_string())?)?;
            let old = stale(root, &rows)?;
            results.insert(name, (rows, old));
        }
    }
    let names: Vec<_> = results.keys().cloned().collect();
    println!(
        "| {title} | {} |\n| --- |{}",
        names.join(" | "),
        " --- |".repeat(names.len())
    );
    for item in items.keys() {
        let cells: Vec<_> = results
            .values()
            .map(|(rows, old)| match rows.get(item) {
                None => "not run".to_string(),
                Some(_) if old.iter().any(|o| o.starts_with(&format!("{item}:"))) => {
                    "out of date".into()
                }
                Some(row) => row.status.name().to_string(),
            })
            .collect();
        println!("| `{item}` | {} |", cells.join(" | "));
    }
    Ok(())
}

fn table(args: &[String]) -> Result<(), String> {
    let root = Options::parse(args, &["root"])?.root();
    print_table(&root, RESULTS, "Unit", &guests(&root)?, stale)?;
    println!();
    let items = programs(&root)?;
    print_table(&root, PROGRAM_RESULTS, "Program", &items, stale_programs)
}

fn main() -> ExitCode {
    let args: Vec<String> = std::env::args().skip(1).collect();
    let result = match args.first().map(String::as_str) {
        Some("run") => run(&args[1..], Kind::Guests),
        Some("programs") => run(&args[1..], Kind::Programs),
        Some("gate") => gate(&args[1..]),
        Some("coverage") => coverage(&args[1..]),
        Some("table") => table(&args[1..]),
        _ => Err(USAGE.into()),
    };
    match result {
        Ok(()) => ExitCode::SUCCESS,
        Err(message) => {
            eprintln!("atto-guests: {message}");
            ExitCode::FAILURE
        }
    }
}
