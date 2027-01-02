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

fn run(args: &[String]) -> Result<(), String> {
    let options = Options::parse(
        args,
        &[
            "backend", "compiler", "runner", "revision", "out", "root", "unit", "jobs", "timeout",
            "library",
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
    let (revision, out) = (options.get("revision")?, options.get("out")?);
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
    let work = std::env::temp_dir().join(format!("atto-guests-{}", std::process::id()));
    fs::create_dir(&work).map_err(|e| format!("{}: {e}", work.display()))?;
    let job = Job {
        root: &root,
        backend,
        compiler: &compiler,
        runner: &runner,
        limit: Duration::from_secs(options.number("timeout", 60)?),
        work: &work,
        library,
    };
    let rows = job.run_all(&guests, options.number("jobs", 4)? as usize);
    let _ = fs::remove_dir_all(&work);
    let rows = rows?;
    fs::write(out, render(&rows, revision)).map_err(|e| format!("{out}: {e}"))?;
    for row in rows.iter().filter(|row| row.status != Status::Pass) {
        println!("{:<9} {}  {}", row.status.name(), row.unit, row.detail);
    }
    let passed = rows.iter().filter(|row| row.status == Status::Pass).count();
    println!("{name}: {passed} of {} guests pass", rows.len());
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
