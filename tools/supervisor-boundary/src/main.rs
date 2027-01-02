//! `supervisor-boundary <boundary-machine-v1.tsv>`: check the table and explore
//! every reachable state of one supervisor slot composed with its child.
//! With `--c`, `--java` or `--csharp`, print the checked table as a C header or as a class
//! instead of the report.

use std::process::ExitCode;

mod emit;
mod model;
mod table;

type Output = fn(&table::Table) -> Result<String, String>;

fn main() -> ExitCode {
    let mut args: Vec<String> = std::env::args().skip(1).collect();
    let mut flag = |name: &str| args.iter().position(|a| a == name).map(|at| args.remove(at)).is_some();
    let outputs: [(&str, Output); 3] =
        [("--c", emit::c), ("--java", emit::java), ("--csharp", emit::csharp)];
    let asked: Vec<_> = outputs.into_iter().filter(|(name, _)| flag(name)).collect();
    let [path] = &args[..] else {
        eprintln!("usage: supervisor-boundary [--c | --java | --csharp] <boundary-machine-v1.tsv>");
        return ExitCode::from(2);
    };
    let result = std::fs::read_to_string(path)
        .map_err(|e| format!("{path}: {e}"))
        .and_then(|text| table::Table::parse(&text))
        .and_then(|table| {
            let r = model::explore(&table, model::Fence::On)?;
            match asked[..] {
                [] => Ok(format!("PASS SUPERVISOR_BOUNDARY_V1 states={} transitions={}\n", r.states, r.transitions)),
                [(_, emit)] => emit(&table),
                _ => Err("one output at a time".into()),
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
