//! atto-hooks-conform: check a compiler's tool-hook outputs against
//! atto.tool-hooks.v1. Exit 0 = conformant, 1 = nonconformant, 2 = usage/IO.

use std::process::ExitCode;

const USAGE: &str = "usage:
  atto-hooks-conform capabilities MANIFEST.json      (or `attoc --instrument-capabilities | ... -`)
  atto-hooks-conform inventory FACTS.jsonl
  atto-hooks-conform map MAP.json FACTS.jsonl          (L2 identity check, same compilation)
  atto-hooks-conform compare ROOT [--only FOLDER] [--all] NAME=COMPILER NAME=COMPILER...   (the same programs through each compiler)
  atto-hooks-conform ids UNIT FUNCTION_KEY [HOOK SITE_KEY]";

fn read(p: &str) -> Result<String, String> {
    if p == "-" {
        let mut s = String::new();
        std::io::Read::read_to_string(&mut std::io::stdin(), &mut s).map_err(|e| e.to_string())?;
        return Ok(s);
    }
    std::fs::read_to_string(p).map_err(|e| format!("{p}: {e}"))
}

fn run() -> Result<bool, String> {
    let a: Vec<String> = std::env::args().skip(1).collect();
    let s = |i: usize| a.get(i).map(String::as_str).ok_or_else(|| USAGE.to_string());
    let (report, ok) = match s(0)? {
        "capabilities" => {
            let m: serde_json::Value = serde_json::from_str(&read(s(1)?)?).map_err(|e| e.to_string())?;
            atto_hooks_conform::check_capabilities(&m)
        }
        "inventory" => {
            let inv = atto_hooks_conform::inventory(&read(s(1)?)?)?;
            let classes = inv.keys.values().fold(std::collections::BTreeMap::new(), |mut m, (_, _, c)| { *m.entry(*c).or_insert(0usize) += 1; m });
            let ok = inv.errors.is_empty();
            (serde_json::json!({"ok": ok, "unit": inv.unit, "compiler": inv.compiler, "keys": inv.keys.len(), "by_class": classes, "errors": inv.errors}), ok)
        }
        "map" => {
            let map: serde_json::Value = serde_json::from_str(&read(s(1)?)?).map_err(|e| e.to_string())?;
            let inv = atto_hooks_conform::inventory(&read(s(2)?)?)?;
            atto_hooks_conform::check_map(&map, &inv)
        }
        "compare" => atto_hooks_conform::compare::compare(s(1)?, a.get(2..).unwrap_or_default())?,
        "ids" => {
            let f = atto_hooks_conform::function_id(s(1)?, s(2)?);
            let p = match (a.get(3), a.get(4)) { (Some(h), Some(k)) => Some(atto_hooks_conform::probe_id(&f, h, k)), _ => None };
            (serde_json::json!({"function_id": f, "probe_id": p}), true)
        }
        _ => return Err(USAGE.into()),
    };
    println!("{}", serde_json::to_string_pretty(&report).unwrap_or_default());
    Ok(ok)
}

fn main() -> ExitCode {
    match run() {
        Ok(true) => ExitCode::SUCCESS,
        Ok(false) => ExitCode::from(1),
        Err(e) => { eprintln!("{e}"); ExitCode::from(2) }
    }
}
