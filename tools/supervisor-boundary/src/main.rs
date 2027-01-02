//! `supervisor-boundary <boundary-machine-v1.tsv>`: check the table and explore
//! every reachable state of one supervisor slot composed with its child.
//! With `--c` or `--java`, print the checked table as a C header or a Java class instead of
//! the report.

use std::process::ExitCode;

mod emit;
mod model;
mod table;

fn main() -> ExitCode {
    let mut args: Vec<String> = std::env::args().skip(1).collect();
    let mut flag = |name: &str| args.iter().position(|a| a == name).map(|at| args.remove(at)).is_some();
    let (header, class) = (flag("--c"), flag("--java"));
    let [path] = &args[..] else {
        eprintln!("usage: supervisor-boundary [--c | --java] <boundary-machine-v1.tsv>");
        return ExitCode::from(2);
    };
    let result = std::fs::read_to_string(path)
        .map_err(|e| format!("{path}: {e}"))
        .and_then(|text| table::Table::parse(&text))
        .and_then(|table| {
            let r = model::explore(&table, model::Fence::On)?;
            let report = || Ok(format!("PASS SUPERVISOR_BOUNDARY_V1 states={} transitions={}\n", r.states, r.transitions));
            match (header, class) {
                (true, false) => emit::c(&table),
                (false, true) => emit::java(&table),
                (false, false) => report(),
                (true, true) => Err("--c or --java, not both".into()),
            }
        });
    match result {
        Ok(text) => {
            print!("{text}");
            ExitCode::SUCCESS
        }
        Err(why) => {
            eprintln!("FAIL SUPERVISOR_BOUNDARY_V1 {why}");
            ExitCode::FAILURE
        }
    }
}
