use atto_guests::*;
use std::collections::BTreeMap;
use std::fs;
use std::path::PathBuf;
use std::process::ExitCode;
use std::time::Duration;

const USAGE: &str = "usage:
  atto-guests run --backend NAME --compiler 'CMD' [--runner 'CMD'] --revision SHA --out FILE
                  [--root DIR] [--unit LAYER/NAME]... [--jobs N] [--timeout SECONDS]
                  [--library staged|built-in]         built-in: import the units that come with
                                                      the compiler, as a user's program does
  atto-guests memory [the options of run, without --out] [--rounds N]
                                                      run each guest N and 10 N times in one
                                                      process; fail if the memory grows
  atto-guests gate --baseline FILE --results FILE     fail if a unit that passed no longer passes
  atto-guests coverage [--root DIR] [--min N]         units with and without a guest
  atto-guests table [--root DIR]                      Markdown table of the recorded results

  A program from tests/fixtures/library-programs is the unit programs/NAME.
  One from contracts/virtual-members-v1/programs is members/NAME or members/refused/NAME.
  --unit members/ runs all of those: a name that ends in / is a whole group.";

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
            if name == "unit" {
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

/// What `run` and `memory` have in common: a compiler and the guests to try on it.
struct Setup {
    options: Options,
    root: PathBuf,
    name: String,
    backend: Backend,
    compiler: Vec<String>,
    runner: Vec<String>,
    library: Library,
    guests: BTreeMap<String, PathBuf>,
    work: PathBuf,
    limit: Duration,
    jobs: usize,
}

const SETUP: [&str; 8] = [
    "backend", "compiler", "runner", "root", "unit", "jobs", "timeout", "library",
];

fn set_up(args: &[String], more: &[&str]) -> Result<Setup, String> {
    let options = Options::parse(args, &[&SETUP, more].concat())?;
    let root = options.root();
    let name = options.get("backend")?.to_string();
    let backend = backends(&read(&root.join(BACKENDS).display().to_string())?)?
        .remove(&name)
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
    let mut guests = runnable(&root)?;
    let wanted = |unit: &String, wish: &String| {
        unit == wish || wish.ends_with('/') && unit.starts_with(wish.as_str())
    };
    for wish in &options.units {
        if !guests.keys().any(|unit| wanted(unit, wish)) {
            return Err(format!("{wish} has no guest"));
        }
    }
    if !options.units.is_empty() {
        guests.retain(|unit, _| options.units.iter().any(|wish| wanted(unit, wish)));
    }
    if guests.is_empty() {
        return Err("no guests to run".into());
    }
    let limit = Duration::from_secs(options.number("timeout", 60)?);
    let jobs = options.number("jobs", 4)? as usize;
    let work = std::env::temp_dir().join(format!("atto-guests-{}", std::process::id()));
    fs::create_dir(&work).map_err(|e| format!("{}: {e}", work.display()))?;
    Ok(Setup {
        options,
        root,
        name,
        backend,
        compiler,
        runner,
        library,
        guests,
        work,
        limit,
        jobs,
    })
}

fn run(args: &[String]) -> Result<(), String> {
    let setup = set_up(args, &["revision", "out"])?;
    let job = Job {
        root: &setup.root,
        backend: &setup.backend,
        compiler: &setup.compiler,
        runner: &setup.runner,
        limit: setup.limit,
        work: &setup.work,
        library: setup.library,
    };
    let targets = setup
        .options
        .get("revision")
        .and_then(|r| Ok((r, setup.options.get("out")?)));
    let rows = targets.and_then(|t| Ok((t, job.run_all(&setup.guests, setup.jobs)?)));
    let _ = fs::remove_dir_all(&setup.work);
    let ((revision, out), rows) = rows?;
    fs::write(out, render(&rows, revision)).map_err(|e| format!("{out}: {e}"))?;
    for row in rows.iter().filter(|row| row.status != Status::Pass) {
        println!("{:<9} {}  {}", row.status.name(), row.unit, row.detail);
    }
    let passed = rows.iter().filter(|row| row.status == Status::Pass).count();
    println!("{}: {passed} of {} guests pass", setup.name, rows.len());
    Ok(())
}

fn memory(args: &[String]) -> Result<(), String> {
    let mut setup = set_up(args, &["rounds"])?;
    // Programs that must not compile use no memory.
    setup.guests.retain(|unit, _| !unit.starts_with(REFUSED));
    let rounds = setup.options.number("rounds", 1000);
    let check = |rounds| memory::Check {
        root: &setup.root,
        backend: &setup.backend,
        compiler: &setup.compiler,
        runner: &setup.runner,
        limit: setup.limit,
        work: &setup.work,
        library: setup.library,
        rounds,
    };
    let rows = rounds.and_then(|rounds| match rounds {
        0 => Err("--rounds must be at least 1".into()),
        _ => Ok((
            rounds,
            check(rounds).measure_all(&setup.guests, setup.jobs)?,
        )),
    });
    let _ = fs::remove_dir_all(&setup.work);
    let (rounds, rows) = rows?;
    let (mut steady, mut growing) = (0, 0);
    for row in &rows {
        match &row.verdict {
            memory::Verdict::Steady => steady += 1,
            memory::Verdict::Grows => {
                growing += 1;
                println!(
                    "grows     {}  {} bytes per round ({} KiB, then {} KiB)",
                    row.unit,
                    row.bytes_per_round(rounds),
                    row.few / 1024,
                    row.many / 1024
                );
            }
            memory::Verdict::NotRun(reason) => println!("not run   {}  {reason}", row.unit),
        }
    }
    println!(
        "{}: memory stays the same in {steady} of {} guests",
        setup.name,
        rows.len()
    );
    if growing > 0 {
        return Err(format!("{growing} guests need more memory for more rounds"));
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

fn table(args: &[String]) -> Result<(), String> {
    let options = Options::parse(args, &["root"])?;
    let root = options.root();
    let dir = root.join("contracts/stdlib-guests-v1/results");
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
            let old = stale(&root, &rows)?;
            results.insert(name, (rows, old));
        }
    }
    let names: Vec<_> = results.keys().cloned().collect();
    println!(
        "| Unit | {} |\n| --- |{}",
        names.join(" | "),
        " --- |".repeat(names.len())
    );
    for unit in runnable(&root)?.keys() {
        let cells: Vec<_> = results
            .values()
            .map(|(rows, old)| match rows.get(unit) {
                None => "not run".to_string(),
                Some(_) if old.iter().any(|o| o.starts_with(&format!("{unit}:"))) => {
                    "out of date".into()
                }
                Some(row) => row.status.name().to_string(),
            })
            .collect();
        println!("| `{unit}` | {} |", cells.join(" | "));
    }
    Ok(())
}

fn main() -> ExitCode {
    let args: Vec<String> = std::env::args().skip(1).collect();
    let result = match args.first().map(String::as_str) {
        Some("run") => run(&args[1..]),
        Some("memory") => memory(&args[1..]),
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
