use atto_stdlib::{process, ratio, Mode};
use std::path::PathBuf;
use std::process::ExitCode;

const USAGE: &str = "\
usage: atto-stdlib [--compiler DIR] <command>

commands:
  sync  --upstream DIR --revision REV   copy pinned units from an atto-common-source commit
  check [--upstream DIR]                verify lock, vendored copies and compiler sources
  ratio [--min FRACTION] [--list N]     shared-source ratio of the compiler's stdlib/ and library/

--compiler defaults to the current directory.";

fn run(args: Vec<String>) -> Result<(), String> {
    let mut compiler = PathBuf::from(".");
    let mut upstream: Option<PathBuf> = None;
    let mut revision: Option<String> = None;
    let mut min: Option<f64> = None;
    let mut list = 0usize;
    let mut command: Option<String> = None;
    let mut it = args.into_iter();
    while let Some(arg) = it.next() {
        let mut value = |name: &str| it.next().ok_or_else(|| format!("{name} needs a value"));
        match arg.as_str() {
            "--compiler" => compiler = PathBuf::from(value("--compiler")?),
            "--upstream" => upstream = Some(PathBuf::from(value("--upstream")?)),
            "--revision" => revision = Some(value("--revision")?),
            "--min" => {
                let v: f64 = value("--min")?
                    .parse()
                    .map_err(|_| "--min must be a number".to_string())?;
                if !(0.0..=1.0).contains(&v) {
                    return Err("--min must be between 0 and 1".into());
                }
                min = Some(v);
            }
            "--list" => {
                list = value("--list")?
                    .parse()
                    .map_err(|_| "--list must be a count".to_string())?
            }
            "-h" | "--help" => {
                println!("{USAGE}");
                return Ok(());
            }
            c if command.is_none() && !c.starts_with('-') => command = Some(c.to_string()),
            other => return Err(format!("unexpected argument: {other}\n{USAGE}")),
        }
    }
    match command.as_deref() {
        Some("sync") => {
            let (Some(up), Some(rev)) = (upstream, revision) else {
                return Err("sync requires --upstream and --revision".into());
            };
            let report = process(&compiler, Some(&up), &Mode::Sync(rev)).map_err(|e| e.0)?;
            print!("{}", report.summary());
        }
        Some("check") => {
            if revision.is_some() {
                return Err("check does not take --revision".into());
            }
            let report = process(&compiler, upstream.as_deref(), &Mode::Check).map_err(|e| e.0)?;
            print!("{}", report.summary());
        }
        Some("ratio") => {
            let r = ratio(&compiler).map_err(|e| e.0)?;
            let layers: Vec<String> = r
                .shared_by_layer
                .iter()
                .map(|(l, n)| format!("{l}={n}"))
                .collect();
            println!(
                "ATTO_STDLIB_SHARE ratio={:.4} shared_lines={} local_lines={} shared_units={} variant_units={} shared_by_layer={}",
                r.ratio(),
                r.shared_lines,
                r.local_lines,
                r.shared_units,
                r.variant_units,
                if layers.is_empty() { "-".into() } else { layers.join(",") }
            );
            for (path, lines) in r.local_files.iter().take(list) {
                println!("local {lines:>6} {path}");
            }
            if let Some(min) = min {
                if r.ratio() < min {
                    return Err(format!(
                        "shared-source ratio {:.4} is below the floor {min}",
                        r.ratio()
                    ));
                }
            }
        }
        _ => return Err(USAGE.into()),
    }
    Ok(())
}

fn main() -> ExitCode {
    match run(std::env::args().skip(1).collect()) {
        Ok(()) => ExitCode::SUCCESS,
        Err(message) => {
            eprintln!("shared stdlib: {message}");
            ExitCode::FAILURE
        }
    }
}
