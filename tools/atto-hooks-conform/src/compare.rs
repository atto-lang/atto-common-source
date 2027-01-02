//! `compare`: the same programs through several compilers.
//!
//! Every compiler answers the command that atto-index uses
//! (`--check SOURCE --index FILE --index-unit UNIT`) and writes its maps with
//! the command its own manifest names. A map must agree with the index of the
//! same compiler, and every index and map with those of the first compiler.
//! Nothing is executed, so this says nothing about hit counts.

use std::collections::{BTreeMap, BTreeSet};
use std::path::{Path, PathBuf};
use std::process::{Command, Stdio};
use std::sync::atomic::{AtomicUsize, Ordering};
use std::time::{Duration, Instant};

use serde_json::{json, Value};

use crate::{check_map, inventory};

const DEADLINE: Duration = Duration::from_secs(60);
const SHOWN: usize = 12;

struct Compiler {
    name: String,
    path: PathBuf,
    /// Tool name -> command, as the manifest writes it.
    maps: BTreeMap<String, String>,
}

/// What one compiler made of one program.
#[derive(Default)]
struct Output {
    index: Option<Vec<String>>,
    /// Tool name -> its sites, or the reason why it has none.
    maps: BTreeMap<String, Result<Vec<String>, String>>,
    /// Why the compiler does not accept the program.
    refused: Option<String>,
    errors: Vec<String>,
}

struct Ran {
    code: Option<i32>,
    text: String,
}

fn run(program: &Path, args: &[String], dir: &Path, log: &Path) -> Result<Ran, String> {
    let sink = std::fs::File::create(log).map_err(|e| e.to_string())?;
    let mut child = Command::new(program)
        .args(args)
        .current_dir(dir)
        .stdin(Stdio::null())
        .stdout(sink.try_clone().map_err(|e| e.to_string())?)
        .stderr(sink)
        .spawn()
        .map_err(|e| format!("{}: {e}", program.display()))?;
    let start = Instant::now();
    let status = loop {
        match child.try_wait().map_err(|e| e.to_string())? {
            Some(status) => break status,
            None if start.elapsed() > DEADLINE => {
                let _ = child.kill();
                let _ = child.wait();
                return Err(format!("no answer in {} seconds", DEADLINE.as_secs()));
            }
            None => std::thread::sleep(Duration::from_millis(5)),
        }
    };
    let text = String::from_utf8_lossy(&std::fs::read(log).map_err(|e| e.to_string())?).trim().to_string();
    Ok(Ran { code: status.code(), text })
}

/// The arguments of a command from a manifest, such as
/// `emit-coverage-nominal-object-v1 SOURCE.atto UNIT MAP.json -o OUTPUT.o`.
pub fn arguments(template: &str, source: &str, unit: &str, map: &str, output: &Path) -> Result<Vec<String>, String> {
    let mut named = false;
    let args = template
        .split_whitespace()
        .map(|word| match word {
            "SOURCE.atto" | "SOURCE" => source.to_string(),
            "UNIT" => unit.to_string(),
            "MAP.json" => { named = true; map.to_string() }
            "OUTPUT.o" => output.join("OUTPUT.o").display().to_string(),
            _ => match word.strip_prefix("path/") {
                Some(file) => output.join(file).display().to_string(),
                None => word.to_string(),
            },
        })
        .collect();
    if named { Ok(args) } else { Err(format!("the command names no MAP.json: {template}")) }
}

/// The records of one index in a form that compilers can agree on.
///
/// Guards and statements keep their line and column, because coverage maps name
/// them. Other records keep the line. A guard is named by its text and arm,
/// because numbers follow from what else a compiler lists. `gaps` and `coverage`
/// say how complete a compiler is, so they are left out.
pub fn records(facts: &str) -> Result<Vec<String>, String> {
    let all: Vec<Value> = facts.lines().skip(1).filter(|l| !l.trim().is_empty())
        .map(|l| serde_json::from_str(l).map_err(|e| e.to_string())).collect::<Result<_, _>>()?;
    let bare = |v: &Value| v.as_str().unwrap_or("").split_whitespace().collect::<String>();
    let guards: BTreeMap<String, String> = all.iter().filter(|r| r["kind"] == "guard")
        .map(|r| (r["id"].as_str().unwrap_or("").to_string(), format!("{}/{}/{}", r["form"], r["arm"], bare(&r["text"]))))
        .collect();
    let named = |v: &mut Value| {
        if let Some(name) = v.as_str().and_then(|id| guards.get(id)) { *v = json!(name); }
    };
    let set = |v: &mut Value| {
        if let Some(names) = v.as_array() {
            let names: BTreeSet<String> = names.iter().map(|n| n.as_str().map_or_else(|| n.to_string(), str::to_string)).collect();
            *v = json!(names);
        }
    };
    let mut out = Vec::with_capacity(all.len());
    for mut record in all {
        let text = bare(&record["text"]);
        let kind = record["kind"].as_str().unwrap_or("").to_string();
        let r = record.as_object_mut().ok_or("a record is not an object")?;
        if !matches!(kind.as_str(), "guard" | "site") { r.remove("col"); }
        for key in ["guard", "parent"] {
            if let Some(v) = r.get_mut(key) { named(v); }
        }
        if let Some(Value::Array(negated)) = r.get_mut("negates") { negated.iter_mut().for_each(named); }
        if let Some(v) = r.get_mut("reads") { set(v); }
        if let Some(Value::Array(args)) = r.get_mut("args") {
            args.iter_mut().filter_map(|a| a.get_mut("reads")).for_each(set);
        }
        match kind.as_str() {
            "guard" => {
                r.remove("id");
                r.insert("text".into(), json!(text));
            }
            "function" => { r.remove("gaps"); r.remove("coverage"); }
            _ => {}
        }
        out.push(record.to_string());
    }
    out.sort();
    Ok(out)
}

/// What only the left and only the right list has, counting repeats.
pub fn difference(left: &[String], right: &[String]) -> (Vec<String>, Vec<String>) {
    let mut count: BTreeMap<&String, i64> = BTreeMap::new();
    for l in left { *count.entry(l).or_default() += 1; }
    for r in right { *count.entry(r).or_default() -= 1; }
    let pick = |sign: i64| count.iter().filter(|(_, n)| **n * sign > 0).map(|(s, _)| s.to_string()).collect();
    (pick(1), pick(-1))
}

fn answer(compiler: &Compiler, root: &Path, unit: &str, scratch: &Path) -> Result<Output, String> {
    std::fs::create_dir_all(scratch).map_err(|e| e.to_string())?;
    let (facts, log) = (scratch.join("facts.jsonl"), scratch.join("log"));
    let mut out = Output::default();
    let args = ["--check", unit, "--index", &facts.display().to_string(), "--index-unit", unit].map(str::to_string);
    let ran = run(&compiler.path, &args, root, &log)?;
    let Ok(text) = std::fs::read_to_string(&facts) else {
        out.errors.push(format!("no index (exit {:?}): {}", ran.code, ran.text));
        return Ok(out);
    };
    let inv = inventory(&text)?;
    out.errors.extend(inv.errors.iter().cloned());
    if inv.unit != unit { out.errors.push(format!("the index is for unit '{}'", inv.unit)); }
    if ran.code != Some(0) {
        let header: Value = serde_json::from_str(text.lines().next().unwrap_or("")).map_err(|e| e.to_string())?;
        if ran.code != Some(1) || header["outcome"] == "accepted" {
            out.errors.push(format!("exit {:?} with outcome {}", ran.code, header["outcome"]));
        }
        out.refused = Some(ran.text);
        return Ok(out);
    }
    out.index = Some(records(&text)?);
    // Only a program has a map; a source without `main` is a library.
    for (tool, command) in compiler.maps.iter().filter(|_| inv.keys.contains_key("main/0")) {
        let dir = scratch.join(tool);
        std::fs::create_dir_all(&dir).map_err(|e| e.to_string())?;
        let map = dir.join("map.json");
        let ran = run(&compiler.path, &arguments(command, unit, unit, &map.display().to_string(), &dir)?, root, &log)?;
        if ran.code != Some(0) {
            if ran.text.contains("_UNSUPPORTED") {
                out.maps.insert(tool.clone(), Err(ran.text));
            } else {
                out.errors.push(format!("{tool} failed (exit {:?}): {}", ran.code, ran.text));
            }
            continue;
        }
        let map: Value = serde_json::from_str(&std::fs::read_to_string(&map).map_err(|e| format!("{tool}: no map: {e}"))?).map_err(|e| e.to_string())?;
        let (report, ok) = check_map(&map, &inv);
        if !ok { out.errors.push(format!("{tool} map and index disagree: {}", report["errors"])); }
        let mut sites: Vec<String> = map["sites"].as_array().into_iter().flatten()
            .map(|s| format!("{} {} at {}:{}", s["kind"], s["semantic_id"], s["line"], s["column"])).collect();
        sites.sort();
        out.maps.insert(tool.clone(), Ok(sites));
    }
    Ok(out)
}

fn programs(root: &Path, dir: &Path, out: &mut Vec<String>) -> Result<(), String> {
    for entry in std::fs::read_dir(dir).map_err(|e| format!("{}: {e}", dir.display()))? {
        let entry = entry.map_err(|e| e.to_string())?;
        let (path, kind) = (entry.path(), entry.file_type().map_err(|e| e.to_string())?);
        if kind.is_dir() {
            programs(root, &path, out)?;
        } else if kind.is_file() && path.extension().is_some_and(|e| e == "atto") {
            let unit = path.strip_prefix(root).map_err(|e| e.to_string())?;
            let parts: Option<Vec<&str>> = unit.components().map(|c| c.as_os_str().to_str()).collect();
            out.push(parts.ok_or("a path is not UTF-8")?.join("/"));
        }
    }
    Ok(())
}

/// Compare compilers over every program in `root`.
///
/// `args` are the compilers as `NAME=PATH`, `--only FOLDER` for a part of
/// `root`, and `--all` when every compiler must accept every program.
pub fn compare(root: &str, args: &[String]) -> Result<(Value, bool), String> {
    let root = std::fs::canonicalize(root).map_err(|e| format!("{root}: {e}"))?;
    let scratch = std::env::temp_dir().join(format!("atto-compare-{}-{:?}", std::process::id(), Instant::now()).replace(|c: char| c.is_whitespace() || "{}:,".contains(c), ""));
    std::fs::create_dir(&scratch).map_err(|e| e.to_string())?;
    let result = compare_in(&root, args, &scratch);
    let _ = std::fs::remove_dir_all(&scratch);
    result
}

fn compare_in(root: &Path, args: &[String], scratch: &Path) -> Result<(Value, bool), String> {
    let (mut compilers, mut part, mut every) = (Vec::new(), root.to_path_buf(), false);
    let mut args = args.iter();
    while let Some(spec) = args.next() {
        if spec == "--all" { every = true; continue; }
        if spec == "--only" {
            part = root.join(args.next().ok_or("--only needs a folder")?);
            continue;
        }
        let (name, path) = spec.split_once('=').ok_or_else(|| format!("expected NAME=PATH, not '{spec}'"))?;
        if compilers.iter().any(|c: &Compiler| c.name == name) { return Err(format!("two compilers are named '{name}'")); }
        let path = std::fs::canonicalize(path).map_err(|e| format!("{path}: {e}"))?;
        let ran = run(&path, &["--instrument-capabilities".to_string()], root, &scratch.join("manifest"))?;
        let manifest: Value = serde_json::from_str(&ran.text).map_err(|e| format!("{name}: no manifest: {e}"))?;
        let maps = ["coverage", "profiler", "debugger"].into_iter()
            .filter_map(|tool| Some((tool.to_string(), manifest["flags"][tool].as_str()?.to_string()))).collect();
        compilers.push(Compiler { name: name.into(), path, maps });
    }
    if compilers.len() < 2 { return Err("name at least two compilers".into()); }
    let mut units = Vec::new();
    programs(root, &part, &mut units)?;
    units.sort();
    if units.is_empty() { return Err(format!("{}: no .atto programs", part.display())); }

    let next = AtomicUsize::new(0);
    let worker = || {
        let mut done = Vec::new();
        loop {
            let i = next.fetch_add(1, Ordering::Relaxed);
            let Some(unit) = units.get(i) else { return done };
            let outputs: Vec<Output> = compilers.iter().enumerate()
                .map(|(c, compiler)| answer(compiler, root, unit, &scratch.join(format!("{i}-{c}")))
                    .unwrap_or_else(|e| Output { errors: vec![e], ..Output::default() }))
                .collect();
            done.push((i, outputs));
        }
    };
    let threads = std::thread::available_parallelism().map_or(2, |n| n.get()).div_ceil(2).min(units.len());
    let mut all: Vec<(usize, Vec<Output>)> = std::thread::scope(|s| {
        let running: Vec<_> = (0..threads).map(|_| s.spawn(worker)).collect();
        running.into_iter().flat_map(|t| t.join().expect("a worker panicked")).collect()
    });
    all.sort_by_key(|(i, _)| *i);

    let mut failures = Vec::new();
    let mut report = serde_json::Map::new();
    for (c, compiler) in compilers.iter().enumerate() {
        let (mut indexed, mut count, mut compared, mut refused) = (0usize, 0usize, 0usize, 0usize);
        let mut tools: BTreeMap<&str, [usize; 4]> = compiler.maps.keys().map(|t| (t.as_str(), [0; 4])).collect();
        for (i, outputs) in &all {
            let (unit, first, mine) = (&units[*i], &outputs[0], &outputs[c]);
            let mut fail = |what: &str, detail: Value| failures.push(json!({"program": unit, "compiler": compiler.name, "what": what, "detail": detail}));
            for e in &mine.errors { fail("error", json!(e)); }
            if let Some(reason) = &mine.refused {
                refused += 1;
                if every { fail("refused", json!(reason)); }
            }
            if let Some(index) = &mine.index {
                indexed += 1;
                count += index.len();
                if let Some(reference) = &first.index {
                    compared += 1;
                    let (left, right) = difference(reference, index);
                    if !left.is_empty() || !right.is_empty() {
                        fail("index", json!({"missing": left.iter().take(SHOWN).collect::<Vec<_>>(), "extra": right.iter().take(SHOWN).collect::<Vec<_>>(), "differences": left.len() + right.len()}));
                    }
                }
            }
            for (tool, sites) in &mine.maps {
                let t = tools.get_mut(tool.as_str()).expect("the tool is in the manifest");
                match sites {
                    Err(_) => t[2] += 1,
                    Ok(sites) => {
                        t[0] += 1;
                        t[1] += sites.len();
                        if let Some(Ok(reference)) = first.maps.get(tool) {
                            t[3] += 1;
                            let (left, right) = difference(reference, sites);
                            if !left.is_empty() || !right.is_empty() {
                                fail(tool, json!({"missing": left.iter().take(SHOWN).collect::<Vec<_>>(), "extra": right.iter().take(SHOWN).collect::<Vec<_>>(), "differences": left.len() + right.len()}));
                            }
                        }
                    }
                }
            }
        }
        let tools: serde_json::Map<String, Value> = ["coverage", "profiler", "debugger"].iter().map(|tool| (tool.to_string(), match tools.get(tool) {
            None => json!("UNSUPPORTED"),
            Some([mapped, sites, refused, compared]) => json!({"mapped": mapped, "sites": sites, "unsupported": refused, "compared": compared}),
        })).collect();
        // Two compilers that share no program have not been compared.
        if compared == 0 { failures.push(json!({"compiler": compiler.name, "what": "nothing compared"})); }
        report.insert(compiler.name.clone(), json!({"indexed": indexed, "refused": refused, "compared": compared, "records": count, "maps": tools}));
    }
    let ok = failures.is_empty();
    Ok((json!({"ok": ok, "programs": units.len(), "reference": compilers[0].name, "compilers": report, "failures": failures, "hit_counts": "NOT_EXECUTED"}), ok))
}
