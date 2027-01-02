//! `compare` with small stand-in compilers, which write the files they are given.
#![cfg(unix)]

use std::fs;
use std::os::unix::fs::PermissionsExt;
use std::path::{Path, PathBuf};
use std::sync::atomic::{AtomicUsize, Ordering};

use atto_hooks_conform::compare::{arguments, compare, difference, records};
use serde_json::{json, Value};

/// The second part lets one test run at a time. Linux does not start a script
/// that a process of another test still has open for writing.
struct Dir(PathBuf, #[allow(dead_code)] std::sync::MutexGuard<'static, ()>);
impl Drop for Dir {
    fn drop(&mut self) { let _ = fs::remove_dir_all(&self.0); }
}

const FACTS: &str = r#"{"kind":"unit","schema":"atto-index-facts-v1","unit":"p.atto","compiler":"x","outcome":"accepted"}
{"kind":"function","id":"main/0","line":1,"col":9,"coverage":"full","gaps":[]}
{"kind":"guard","id":"main/0/g0","fn":"main/0","parent":null,"form":"if","arm":0,"line":2,"col":8,"text":"x > 1","reads":[],"negates":[]}
{"kind":"site","id":"main/0/site/0","fn":"main/0","line":2,"col":3,"guard":null}
{"kind":"ref","fn":"main/0","binding":"main/0#x@0","line":2,"col":6,"guard":"main/0/g0"}
"#;
const MAP: &str = r#"{"build":{"source_tree":"a","artifact_sha256":"a","compiler_sha256":"a","config_sha256":"a"},"sites":[{"semantic_id":"p.atto::main/0/site/0","kind":"region","line":2,"column":3}]}"#;

fn dir() -> Dir {
    static NEXT: AtomicUsize = AtomicUsize::new(0);
    static TURN: std::sync::Mutex<()> = std::sync::Mutex::new(());
    let turn = TURN.lock().unwrap_or_else(|e| e.into_inner());
    let d = std::env::temp_dir().join(format!("atto-compare-test-{}-{}", std::process::id(), NEXT.fetch_add(1, Ordering::Relaxed)));
    fs::create_dir_all(d.join("src")).unwrap();
    fs::write(d.join("src/p.atto"), "pub fnc main(): int { return 42; }\n").unwrap();
    Dir(d, turn)
}

/// A compiler that gives `facts` with `exit`, and for coverage runs `coverage`.
fn compiler(d: &Path, name: &str, facts: &str, exit: i32, coverage: &str) -> String {
    let path = d.join(name);
    fs::write(d.join(format!("{name}.facts")), facts).unwrap();
    fs::write(d.join(format!("{name}.map")), MAP).unwrap();
    let here = d.join(name).display().to_string();
    fs::write(&path, format!("#!/bin/sh
case \"$1\" in
--instrument-capabilities) echo '{{\"flags\":{{\"coverage\":\"cover SOURCE.atto UNIT MAP.json -o OUTPUT.o\"}}}}' ;;
--check) cp '{here}.facts' \"$4\"; exit {exit} ;;
cover) {} ;;
*) exit 2 ;;
esac
", coverage.replace("MAP", &format!("cp '{here}.map' \"$4\"")))).unwrap();
    fs::set_permissions(&path, fs::Permissions::from_mode(0o755)).unwrap();
    format!("{name}={here}")
}

fn run(d: &Dir, args: &[String]) -> (Value, bool) {
    compare(d.0.join("src").to_str().unwrap(), args).unwrap()
}

fn failed(report: &Value) -> Vec<(String, String)> {
    report["failures"].as_array().unwrap().iter()
        .map(|f| (f["compiler"].as_str().unwrap().into(), f["what"].as_str().unwrap().into())).collect()
}

#[test]
fn equal_indexes_and_maps_pass() {
    let d = dir();
    let args = [compiler(&d.0, "a", FACTS, 0, "MAP"), compiler(&d.0, "b", &FACTS.replace("\"col\":6", "\"col\":7").replace("\"full\"", "\"partial\""), 0, "MAP")];
    let (r, ok) = run(&d, &args);
    assert!(ok, "{r:#}");
    assert_eq!(r["compilers"]["b"]["compared"], 1);
    assert_eq!(r["compilers"]["b"]["maps"]["coverage"], json!({"mapped": 1, "sites": 1, "unsupported": 0, "compared": 1}));
    assert_eq!(r["compilers"]["b"]["maps"]["debugger"], "UNSUPPORTED");
    assert_eq!(r["hit_counts"], "NOT_EXECUTED");
}

#[test]
fn differences_are_failures() {
    let d = dir();
    let a = compiler(&d.0, "a", FACTS, 0, "MAP");
    for (name, facts, what) in [
        ("missing", FACTS.replace("{\"kind\":\"ref\"", "{\"kind\":\"other\""), vec!["index"]),
        ("guard", FACTS.replace("\"col\":8", "\"col\":6"), vec!["index"]),
        // The map still names the old column, so map and index disagree as well.
        ("site", FACTS.replace("\"col\":3", "\"col\":4"), vec!["error", "index"]),
    ] {
        let (r, ok) = run(&d, &[a.clone(), compiler(&d.0, name, &facts, 0, "MAP")]);
        assert!(!ok);
        assert_eq!(failed(&r), what.iter().map(|w| (name.to_string(), w.to_string())).collect::<Vec<_>>(), "{r:#}");
    }
}

#[test]
fn a_map_is_refused_only_with_its_code() {
    let d = dir();
    let a = compiler(&d.0, "a", FACTS, 0, "MAP");
    let (r, ok) = run(&d, &[a.clone(), compiler(&d.0, "says", FACTS, 0, "echo E_COVERAGE_UNSUPPORTED: defer >&2; exit 1")]);
    assert!(ok, "{r:#}");
    assert_eq!(r["compilers"]["says"]["maps"]["coverage"]["unsupported"], 1);
    for (name, script) in [("silent", "exit 1"), ("parser", "echo unexpected token >&2; exit 1"), ("nothing", "exit 0")] {
        let (r, ok) = run(&d, &[a.clone(), compiler(&d.0, name, FACTS, 0, script)]);
        assert!(!ok, "{name}");
        assert_eq!(failed(&r)[0], (name.to_string(), "error".to_string()), "{r:#}");
    }
}

#[test]
fn a_run_that_compares_nothing_fails() {
    let d = dir();
    let refusal = FACTS.lines().next().unwrap().replace("accepted", "rejected");
    let a = compiler(&d.0, "a", FACTS, 0, "MAP");
    let b = compiler(&d.0, "b", &refusal, 1, "MAP");
    let (r, ok) = run(&d, &[a.clone(), b.clone()]);
    assert!(!ok);
    assert_eq!(failed(&r), [("b".to_string(), "nothing compared".to_string())]);
    assert_eq!(r["compilers"]["b"]["refused"], 1);
    let (r, _) = run(&d, &[a.clone(), b, "--all".into()]);
    assert_eq!(failed(&r)[0], ("b".to_string(), "refused".to_string()));
    // Exit 0 for a refusal, or 1 for an accepted source, is no answer.
    for (name, facts, exit) in [("yes", FACTS, 1), ("crash", FACTS, 139)] {
        let (r, ok) = run(&d, &[a.clone(), compiler(&d.0, name, facts, exit, "MAP")]);
        assert!(!ok);
        assert_eq!(failed(&r)[0], (name.to_string(), "error".to_string()), "{r:#}");
    }
    let src = d.0.join("src");
    let src = src.to_str().unwrap();
    assert!(compare(src, std::slice::from_ref(&a)).is_err(), "one compiler");
    assert!(compare(src, &[a.clone(), a]).is_err(), "the same name twice");
    assert!(compare(d.0.join("gone").to_str().unwrap(), &[]).is_err());
}

#[test]
fn commands_of_the_manifests_become_arguments() {
    let args = |t: &str| arguments(t, "s.atto", "u.atto", "/t/m.json", Path::new("/t"));
    assert_eq!(args("--emit SOURCE.atto UNIT MAP.json -o OUTPUT.o").unwrap(), ["--emit", "s.atto", "u.atto", "/t/m.json", "-o", "/t/OUTPUT.o"]);
    assert_eq!(args("c SOURCE.atto UNIT --map MAP.json --out path/Guest.dll").unwrap(), ["c", "s.atto", "u.atto", "--map", "/t/m.json", "--out", "/t/Guest.dll"]);
    assert!(args("--index-facts-v1 SOURCE UNIT").is_err(), "a map command has to name its map");
}

#[test]
fn guards_are_compared_by_text_and_repeats_count() {
    let renumbered = FACTS.replace("main/0/g0", "main/0/g7").replace("x > 1", "x  >  1");
    assert_eq!(records(FACTS).unwrap(), records(&renumbered).unwrap());
    let (a, b) = (["x".to_string(), "x".to_string()], ["x".to_string()]);
    assert_eq!(difference(&a, &b), (vec!["x".to_string()], vec![]));
    assert!(records("{}\nnot json\n").is_err());
}
