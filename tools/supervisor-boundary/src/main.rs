//! `supervisor-boundary <boundary-machine-v1.tsv>`: check the table and explore
//! every reachable state of one supervisor slot composed with its child.

use std::process::ExitCode;

mod model;
mod table;

fn main() -> ExitCode {
    let Some(path) = std::env::args().nth(1) else {
        eprintln!("usage: supervisor-boundary <boundary-machine-v1.tsv>");
        return ExitCode::from(2);
    };
    let result = std::fs::read_to_string(&path)
        .map_err(|e| format!("{path}: {e}"))
        .and_then(|text| table::Table::parse(&text))
        .and_then(|table| model::explore(&table, model::Fence::On));
    match result {
        Ok(r) => {
            println!("PASS SUPERVISOR_BOUNDARY_V1 states={} transitions={}", r.states, r.transitions);
            ExitCode::SUCCESS
        }
        Err(why) => {
            eprintln!("FAIL SUPERVISOR_BOUNDARY_V1 {why}");
            ExitCode::FAILURE
        }
    }
}
