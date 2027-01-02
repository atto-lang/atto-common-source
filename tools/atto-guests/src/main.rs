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
  atto-guests test [the options of run, without --revision and --out]
                                                      run the suites; fail unless all pass
  atto-guests memory [the options of run, without --out] [--rounds N]
                                                      run each guest N and 10 N times in one
                                                      process; fail if the memory grows
  atto-guests bench [the options of run but --revision and --jobs; --out is optional] [--goal MS]
                                                      time of one round of each program in
                                                      tests/fixtures/library-benchmarks
  atto-guests bench ... --against 'CMD' [--percent N]
                                                      also measure with another compiler, and fail
                                                      if a benchmark takes N% longer than there
                                                      (25), each time it is measured
  atto-guests slower --baseline FILE --results FILE [--percent N]
                                                      fail if a benchmark takes N% longer (25)
  atto-guests gate --baseline FILE --results FILE     fail if a unit that passed no longer passes
  atto-guests coverage [--root DIR] [--min N]         units with and without a guest
  atto-guests table [--root DIR]                      Markdown table of the recorded results

  A program from tests/fixtures/library-programs is the unit programs/NAME.
  One from contracts/virtual-members-v1/programs is members/NAME or members/refused/NAME.
  One from tests/suites is suites/NAME or suites/failing/NAME.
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

type Listing = fn(&std::path::Path) -> Result<BTreeMap<String, PathBuf>, String>;

fn set_up(args: &[String], more: &[&str], list: Listing) -> Result<Setup, String> {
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
    let mut guests = list(&root)?;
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
    // Some compilers refuse a path with a link in it, and on macOS the temporary folder has one.
    let work = fs::canonicalize(&work).map_err(|e| format!("{}: {e}", work.display()))?;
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

impl Setup {
    fn run(&self) -> Result<Vec<Row>, String> {
        let job = Job {
            root: &self.root,
            backend: &self.backend,
            compiler: &self.compiler,
            runner: &self.runner,
            limit: self.limit,
            work: &self.work,
            library: self.library,
        };
        job.run_all(&self.guests, self.jobs)
    }

    /// Prints what did not pass, and returns how many did.
    fn report(&self, rows: &[Row], what: &str) -> usize {
        for row in rows.iter().filter(|row| row.status != Status::Pass) {
            println!("{:<9} {}  {}", row.status.name(), row.unit, row.detail);
        }
        let passed = rows.iter().filter(|row| row.status == Status::Pass).count();
        println!("{}: {passed} of {} {what} pass", self.name, rows.len());
        passed
    }
}

fn test(args: &[String]) -> Result<(), String> {
    let setup = set_up(args, &[], suites)?;
    let rows = setup.run();
    let _ = fs::remove_dir_all(&setup.work);
    let rows = rows?;
    match rows.len() - setup.report(&rows, "suites") {
        0 => Ok(()),
        failed => Err(format!("{failed} suites did not pass")),
    }
}

fn run(args: &[String]) -> Result<(), String> {
    let setup = set_up(args, &["revision", "out"], runnable)?;
    let targets = setup
        .options
        .get("revision")
        .and_then(|r| Ok((r, setup.options.get("out")?)));
    let rows = targets.and_then(|t| Ok((t, setup.run()?)));
    let _ = fs::remove_dir_all(&setup.work);
    let ((revision, out), rows) = rows?;
    fs::write(out, render(&rows, revision)).map_err(|e| format!("{out}: {e}"))?;
    setup.report(&rows, "guests");
    Ok(())
}

fn memory(args: &[String]) -> Result<(), String> {
    let mut setup = set_up(args, &["rounds"], runnable)?;
    // Programs that must not compile use no memory, and a suite does not return 42.
    setup
        .guests
        .retain(|unit, _| !unit.starts_with(REFUSED) && !unit.starts_with(SUITE));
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
    if steady == 0 {
        return Err("no guest ran, so this shows nothing".into());
    }
    Ok(())
}

fn bench(args: &[String]) -> Result<(), String> {
    let setup = set_up(
        args,
        &["out", "goal", "against", "percent"],
        bench::benchmarks,
    )?;
    if let Some(older) = setup.options.values.get("against") {
        let result = compare(&setup, &words(older));
        let _ = fs::remove_dir_all(&setup.work);
        return result;
    }
    let goal = setup.options.number("goal", 400);
    let timings = goal.and_then(|goal| {
        let bench = bench::Bench {
            root: &setup.root,
            backend: &setup.backend,
            compiler: &setup.compiler,
            runner: &setup.runner,
            limit: setup.limit,
            work: &setup.work,
            library: setup.library,
            goal: Duration::from_millis(goal.max(1)),
        };
        let mut timings = BTreeMap::new();
        for (name, file) in &setup.guests {
            match bench.measure(name, file)? {
                Ok(t) => {
                    println!(
                        "{:>12.1} ns  {name}  (+{}%)",
                        t.ns_per_round, t.spread_percent
                    );
                    timings.insert(name.clone(), t);
                }
                Err(reason) => println!("{:>15}  {name}  {reason}", "not run"),
            }
        }
        Ok(timings)
    });
    let _ = fs::remove_dir_all(&setup.work);
    let timings = timings?;
    if let Some(out) = setup.options.values.get("out") {
        fs::write(out, bench::render(&timings)).map_err(|e| format!("{out}: {e}"))?;
    }
    println!(
        "{}: {} of {} benchmarks ran",
        setup.name,
        timings.len(),
        setup.guests.len()
    );
    if timings.is_empty() {
        return Err("no benchmark ran, so this shows nothing".into());
    }
    Ok(())
}

fn compare(setup: &Setup, older: &[String]) -> Result<(), String> {
    if setup.options.values.contains_key("out") {
        return Err("--out does not go with --against".into());
    }
    let goal = Duration::from_millis(setup.options.number("goal", 400)?.max(1));
    let percent = setup.options.number("percent", 25)?;
    let with = |compiler| bench::Bench {
        root: &setup.root,
        backend: &setup.backend,
        compiler,
        runner: &setup.runner,
        limit: setup.limit,
        work: &setup.work,
        library: setup.library,
        goal,
    };
    let (older, newer) = (with(older), with(&setup.compiler));
    let (mut both, mut worse) = (0, 0);
    for (name, file) in &setup.guests {
        let line = |word, before: &bench::Timing, now: &bench::Timing| {
            let change = (now.ns_per_round / before.ns_per_round - 1.0) * 100.0;
            println!(
                "{word:<8} {name}  {:.1} ns, was {:.1} ({change:+.0}%)",
                now.ns_per_round, before.ns_per_round
            );
        };
        match newer.against(&older, name, file, percent)? {
            bench::Compared::Same(before, now) => {
                both += 1;
                line("ok", &before, &now);
            }
            bench::Compared::Slower(before, now) => {
                both += 1;
                worse += 1;
                line("SLOWER", &before, &now);
            }
            bench::Compared::New(now, reason) => println!(
                "{:<8} {name}  {:.1} ns, and before: {reason}",
                "new", now.ns_per_round
            ),
            bench::Compared::Lost(reason) => {
                worse += 1;
                println!("{:<8} {name}  {reason}", "LOST");
            }
            bench::Compared::Neither(reason) => println!("{:<8} {name}  {reason}", "not run"),
        }
    }
    if worse > 0 {
        return Err(format!(
            "{worse} benchmarks are over {percent}% slower or no longer run"
        ));
    }
    if both == 0 {
        return Err("no benchmark ran on both compilers, so this shows nothing".into());
    }
    println!("none of {both} benchmarks is {percent}% slower");
    Ok(())
}

fn slower(args: &[String]) -> Result<(), String> {
    let options = Options::parse(args, &["baseline", "results", "percent"])?;
    let before = bench::parse(&read(options.get("baseline")?)?)?;
    let after = bench::parse(&read(options.get("results")?)?)?;
    let percent = options.number("percent", 25)?;
    let found = bench::slower(&before, &after, percent);
    if found.is_empty() {
        println!("none of {} benchmarks is {percent}% slower", before.len());
        return Ok(());
    }
    Err(format!(
        "{} are slower\n  {}",
        found.len(),
        found.join("\n  ")
    ))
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
        Some("test") => test(&args[1..]),
        Some("memory") => memory(&args[1..]),
        Some("bench") => bench(&args[1..]),
        Some("slower") => slower(&args[1..]),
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
