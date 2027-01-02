use atto_stdlib::{api, audit, process, profile, ratio, Mode};
use std::path::PathBuf;
use std::process::ExitCode;

const USAGE: &str = "\
usage: atto-stdlib [--compiler DIR] <command>

commands:
  sync  --upstream DIR --revision REV   copy pinned units from an atto-common-source commit
  check [--upstream DIR]                verify lock, vendored copies and compiler sources
  profile --backend NAME --upstream DIR --revision REV
                                       emit pinned library eligibility manifest
  check-profile --backend NAME --upstream DIR
                                       verify adopted lock subset and dependency closure
  ratio [--min FRACTION] [--list N]     shared-source ratio of the compiler's stdlib/ and library/
  audit [--revision REV] [--upstream DIR --upstream-ref REF]
        [--require-lock] [--minimum PERCENT] [--baseline REV]
                                       verify Git objects and report share per layer
  api --upstream DIR --revision REV     list the public names of the library with their signatures
  api-diff --upstream DIR --baseline REV --revision REV [--require-notes]
                                       what a program must change when it takes a newer library

--compiler defaults to the current directory.";

fn run(args: Vec<String>) -> Result<(), String> {
    let mut compiler = PathBuf::from(".");
    let mut upstream: Option<PathBuf> = None;
    let mut revision: Option<String> = None;
    let mut baseline = None;
    let mut backend = None;
    let mut min: Option<f64> = None;
    let mut list = 0usize;
    let mut upstream_ref = None;
    let mut require_lock = false;
    let mut require_notes = false;
    let mut minimum = None;
    let mut command: Option<String> = None;
    let mut it = args.into_iter();
    while let Some(arg) = it.next() {
        let mut value = |name: &str| it.next().ok_or_else(|| format!("{name} needs a value"));
        match arg.as_str() {
            "--backend" => backend = Some(value("--backend")?),
            "--compiler" => compiler = PathBuf::from(value("--compiler")?),
            "--upstream" => upstream = Some(PathBuf::from(value("--upstream")?)),
            "--revision" => revision = Some(value("--revision")?),
            "--baseline" => baseline = Some(value("--baseline")?),
            "--upstream-ref" => upstream_ref = Some(value("--upstream-ref")?),
            "--require-lock" => require_lock = true,
            "--require-notes" => require_notes = true,
            "--minimum" => {
                minimum = Some(
                    value("--minimum")?
                        .parse()
                        .map_err(|_| "--minimum must be a percentage")?,
                );
            }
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
    if command.as_deref() != Some("audit")
        && (upstream_ref.is_some() || require_lock || minimum.is_some())
    {
        return Err("--upstream-ref, --require-lock and --minimum are audit options".into());
    }
    if baseline.is_some() && !matches!(command.as_deref(), Some("audit" | "api-diff")) {
        return Err("--baseline is an audit and api-diff option".into());
    }
    if require_notes && command.as_deref() != Some("api-diff") {
        return Err("--require-notes is an api-diff option".into());
    }
    if backend.is_some() && !matches!(command.as_deref(), Some("profile" | "check-profile")) {
        return Err("--backend is a profile option".into());
    }
    match command.as_deref() {
        Some("profile") => {
            let (Some(up), Some(rev), Some(name)) = (upstream, revision, backend) else {
                return Err("profile requires --upstream, --revision and --backend".into());
            };
            let value = profile::manifest(&up, &rev, &name).map_err(|e| e.0)?;
            println!(
                "{}",
                serde_json::to_string_pretty(&value).map_err(|e| e.to_string())?
            );
        }
        Some("check-profile") => {
            if revision.is_some() {
                return Err("check-profile uses the lock revision".into());
            }
            let (Some(up), Some(name)) = (upstream, backend) else {
                return Err("check-profile requires --upstream and --backend".into());
            };
            let count = profile::check(&compiler, &up, &name).map_err(|e| e.0)?;
            println!(
                "ATTO_STDLIB_PROFILE_ADOPTED backend={name} units={count} execution=NOT_EXECUTED"
            );
        }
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
                "ATTO_STDLIB_SHARE ratio={:.4} shared_lines={} local_lines={} shared_units={} variant_units={} test_programs={} shared_by_layer={}",
                r.ratio(),
                r.shared_lines,
                r.local_lines,
                r.shared_units,
                r.variant_units,
                r.test_programs,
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
        Some("audit") => {
            let report = audit::run(
                &compiler,
                audit::Options {
                    revision: revision.as_deref().unwrap_or("HEAD"),
                    baseline: baseline.as_deref(),
                    upstream: upstream.as_deref(),
                    upstream_ref: upstream_ref.as_deref(),
                    require_lock,
                    minimum,
                },
            )
            .map_err(|e| e.0)?;
            print!("{report}");
        }
        Some("api") => {
            let (Some(up), Some(rev)) = (upstream, revision) else {
                return Err("api requires --upstream and --revision".into());
            };
            print!("{}", api::list(&api::read(&up, &rev).map_err(|e| e.0)?));
        }
        Some("api-diff") => {
            let (Some(up), Some(old), Some(new)) = (upstream, baseline, revision) else {
                return Err("api-diff requires --upstream, --baseline and --revision".into());
            };
            let (text, missing) = api::run(&up, &old, &new).map_err(|e| e.0)?;
            print!("{text}");
            if require_notes && missing > 0 {
                return Err(format!(
                    "{missing} removed or changed names have no note; add a row to {}",
                    api::NOTES
                ));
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
