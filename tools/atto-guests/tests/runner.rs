//! Drives the runner with a stand-in compiler, so every outcome is covered
//! without a real AttoLang compiler.

use atto_guests::*;
use std::collections::BTreeMap;
use std::fs;
use std::path::{Path, PathBuf};
use std::sync::atomic::{AtomicUsize, Ordering};
use std::time::Duration;

struct Tree(PathBuf);

impl Tree {
    fn new(files: &[(&str, &str)]) -> Self {
        static NEXT: AtomicUsize = AtomicUsize::new(0);
        let id = NEXT.fetch_add(1, Ordering::Relaxed);
        let root =
            std::env::temp_dir().join(format!("atto guests test {} {id}", std::process::id()));
        let tree = Self(root);
        for (name, text) in files {
            tree.write(name, text);
        }
        tree
    }

    fn write(&self, name: &str, text: &str) {
        let path = self.0.join(name);
        fs::create_dir_all(path.parent().unwrap()).unwrap();
        fs::write(path, text).unwrap();
    }
}

impl Drop for Tree {
    fn drop(&mut self) {
        let _ = fs::remove_dir_all(&self.0);
    }
}

fn guest(name: &str) -> String {
    format!("{GUESTS}/{name}.atto")
}

/// The stand-in reads directives from the program: `REJECT`, `EXIT n`, `PRINT text`, `HANG`.
const FAKE: &str = r#"
src="$2"
if [ "$1" = check ]; then
  if grep -q "REJECT NET" "$src"; then sed -n 's/^REJECT //p' "$src" >&2; exit 1; fi
  if grep -q REJECT "$src"; then echo "noise"; echo "$src:3:1: E_NOPE: not supported" >&2; exit 1; fi
  exit 0
fi
if grep -q HANG "$src"; then exec sleep 30; fi
sed -n 's/^PRINT //p' "$src"
exit "$(sed -n 's/^EXIT //p' "$src")"
"#;

fn run(tree: &Tree, witness: Witness, limit: Duration) -> BTreeMap<String, Row> {
    tree.write("fake.sh", FAKE);
    let backend = Backend {
        compile: "{compiler} check {src}".into(),
        run: "{compiler} run {src}".into(),
        witness,
    };
    let compiler = [
        "sh".to_string(),
        tree.0.join("fake.sh").display().to_string(),
    ];
    let work = tree.0.join("work");
    let job = Job {
        root: &tree.0,
        backend: &backend,
        compiler: &compiler,
        runner: &[],
        limit,
        work: &work,
        library: Library::Staged,
    };
    let rows = job.run_all(&runnable(&tree.0).unwrap(), 3).unwrap();
    rows.into_iter()
        .map(|row| (row.unit.clone(), row))
        .collect()
}

const LONG: Duration = Duration::from_secs(20);

#[test]
fn every_outcome_is_told_apart() {
    let mut files = Vec::new();
    let cases = [
        ("ok", "EXIT 42"),
        ("wrong", "EXIT 7"),
        ("trap", "PRINT Error: overflow\nEXIT 1"),
        ("zero", "EXIT 0"),
        ("refused", "REJECT"),
    ];
    let names: Vec<_> = cases
        .iter()
        .map(|(n, t)| (format!("stdlib/core/{n}.atto"), guest(n), *t))
        .collect();
    for (unit, guest, text) in &names {
        files.push((unit.as_str(), "unit\n"));
        files.push((guest.as_str(), *text));
    }
    let rows = run(&Tree::new(&files), Witness::Exit, LONG);
    let got = |name: &str| {
        let row = &rows[&format!("core/{name}")];
        (row.status, row.detail.as_str())
    };
    assert_eq!(got("ok"), (Status::Pass, ""));
    assert_eq!(got("wrong"), (Status::Fail, "returned 7"));
    assert_eq!(got("trap"), (Status::Fail, "Error: overflow"));
    assert_eq!(got("zero"), (Status::Fail, "returned 0"));
    // The local folder is stripped, so recorded results name no machine paths.
    assert_eq!(
        got("refused"),
        (Status::Rejected, "main.atto:3:1: E_NOPE: not supported")
    );
}

#[test]
fn a_printed_witness_needs_a_clean_exit() {
    let files = [
        ("stdlib/core/a.atto", ""),
        ("stdlib/core/b.atto", ""),
        ("stdlib/core/c.atto", ""),
        (&guest("a"), "PRINT noise\nPRINT 42\nEXIT 0"),
        (&guest("b"), "PRINT 42\nEXIT 3"),
        (&guest("c"), "PRINT 1007\nEXIT 0"),
    ];
    let rows = run(&Tree::new(&files), Witness::Stdout, LONG);
    assert_eq!(rows["core/a"].status, Status::Pass);
    assert_eq!(rows["core/b"].status, Status::Fail);
    assert_eq!(
        (rows["core/c"].status, rows["core/c"].detail.as_str()),
        (Status::Fail, "returned 1007")
    );
}

#[test]
fn a_program_may_print_the_witness_or_exit_with_it() {
    let files = [
        ("stdlib/core/a.atto", ""),
        ("stdlib/core/b.atto", ""),
        ("stdlib/core/c.atto", ""),
        ("stdlib/core/d.atto", ""),
        (&guest("a"), "PRINT noise\nPRINT 42\nEXIT 0"),
        (&guest("b"), "PRINT noise\nEXIT 42"),
        (&guest("c"), "PRINT 42\nEXIT 3"),
        (&guest("d"), "PRINT 42\nEXIT 1"),
    ];
    let rows = run(&Tree::new(&files), Witness::Either, LONG);
    assert_eq!(rows["core/a"].status, Status::Pass);
    assert_eq!(rows["core/b"].status, Status::Pass);
    assert_eq!(rows["core/c"].detail, "returned 3");
    assert_eq!(rows["core/d"].status, Status::Fail);
}

#[test]
fn a_guest_that_hangs_is_stopped() {
    let tree = Tree::new(&[("stdlib/core/a.atto", ""), (&guest("a"), "HANG")]);
    let started = std::time::Instant::now();
    // The limit also covers the compile step, which is slow to start on a busy machine.
    let rows = run(&tree, Witness::Exit, Duration::from_secs(3));
    assert_eq!(
        (rows["core/a"].status, rows["core/a"].detail.as_str()),
        (Status::Timeout, "run")
    );
    assert!(started.elapsed() < Duration::from_secs(10));
}

#[test]
fn guests_find_their_unit_by_name_or_path() {
    let tree = Tree::new(&[
        ("stdlib/alloc/vec.atto", ""),
        ("stdlib/alloc/policy/vec.atto", ""),
        ("stdlib/core/reactive.atto", ""),
        ("stdlib/alloc/reactive.atto", ""),
        ("stdlib/std/policy/io.atto", ""),
        (&guest("vec"), ""),
        (&guest("core/reactive"), ""),
        (&guest("io"), ""),
    ]);
    let found: Vec<_> = guests(&tree.0).unwrap().into_keys().collect();
    assert_eq!(found, ["alloc/vec", "core/reactive", "std/policy/io"]);
    tree.write(&guest("reactive"), "");
    assert!(guests(&tree.0).unwrap_err().contains("share this name"));
    fs::remove_file(tree.0.join(guest("reactive"))).unwrap();
    tree.write(&guest("alloc/vec"), "");
    assert!(guests(&tree.0).unwrap_err().contains("two guests"));
    fs::remove_file(tree.0.join(guest("alloc/vec"))).unwrap();
    tree.write(&guest("typo"), "");
    assert!(guests(&tree.0).unwrap_err().contains("no such unit"));
}

#[test]
fn imports_are_staged_and_counted_in_the_digest() {
    let tree = Tree::new(&[
        (
            "stdlib/std/top.atto",
            "import module mid from alloc.mid;\nimport module shown from \"atto.core/shown\";\nbody\n",
        ),
        (
            "stdlib/alloc/mid.atto",
            "import module low from \"core.a.low\";\ndefine module mid as\nend\n",
        ),
        ("stdlib/core/shown.atto", "define pub module shown as\nend\n"),
        // No declared module, so this one can only be imported as a namespace.
        ("stdlib/core/a/low.atto", "low\n"),
        (&guest("top"), "guest \"atto.core/a/low\"\n"),
    ]);
    let compose = || {
        let path = tree.0.join(guest("top"));
        compose(&tree.0, "std/top", &path, Library::Staged).unwrap()
    };
    let before = compose();
    assert_eq!(
        before.main,
        "import module mid from \"./units/alloc__mid.atto\";\nimport module shown from \"./units/core__shown.atto\";\nbody\nguest \"atto.core/a/low\"\n"
    );
    assert_eq!(
        before.imports["alloc__mid.atto"],
        "import namespace low from \"./core__a__low.atto\";\ndefine module mid as\nend\n"
    );
    assert_eq!(before.imports["core__a__low.atto"], "low\n");
    tree.write("stdlib/core/a/low.atto", "changed\n");
    let after = compose();
    assert_ne!(before.source, after.source);
    assert_eq!(before.guest, after.guest);
}

fn row(unit: &str, status: Status) -> (String, Row) {
    let row = Row {
        unit: unit.into(),
        status,
        detail: "why".into(),
        source: "s".into(),
        guest: "g".into(),
    };
    (unit.into(), row)
}

#[test]
fn only_lost_passes_are_regressions() {
    let before = BTreeMap::from([
        row("core/kept", Status::Pass),
        row("core/lost", Status::Pass),
        row("core/gone", Status::Pass),
        row("core/never", Status::Rejected),
    ]);
    let after = BTreeMap::from([
        row("core/kept", Status::Pass),
        row("core/lost", Status::Fail),
        row("core/never", Status::Rejected),
        row("core/new", Status::Fail),
    ]);
    assert_eq!(
        regressions(&before, &after),
        [
            "core/gone: passed before, not run now",
            "core/lost: passed before, now fail (why)"
        ]
    );
    assert!(regressions(&before, &before).is_empty());
}

#[test]
fn results_survive_a_round_trip_and_bad_files_are_refused() {
    let rows = vec![
        row("core/a", Status::Pass).1,
        row("core/b", Status::Timeout).1,
    ];
    let text = render(&rows, "abc");
    let back: Vec<_> = parse_results(&text).unwrap().into_values().collect();
    assert_eq!(back, rows);
    assert!(parse_results("unit\tstatus\n").is_err());
    assert!(parse_results(&text.replace("timeout", "maybe")).is_err());
    assert!(parse_results(&format!("{text}core/a\tpass\t\ts\tg\n")).is_err());
}

#[test]
fn paths_with_spaces_stay_one_word() {
    let words = |text: &str| text.split(' ').map(str::to_string).collect::<Vec<_>>();
    let got = expand(
        "{compiler} {src} -o {out}",
        &words("java -cp x"),
        &[],
        "/a b/m.atto",
        "/a b/o",
    );
    assert_eq!(got, ["java", "-cp", "x", "/a b/m.atto", "-o", "/a b/o"]);
}

fn repository() -> PathBuf {
    Path::new(env!("CARGO_MANIFEST_DIR")).join("../..")
}

#[test]
fn committed_guests_and_results_match_this_repository() {
    let root = repository();
    let known = backends(&fs::read_to_string(root.join(BACKENDS)).unwrap()).unwrap();
    let guests = runnable(&root).unwrap();
    assert!(!guests.is_empty());
    for entry in fs::read_dir(root.join("contracts/stdlib-guests-v1/results")).unwrap() {
        let path = entry.unwrap().path();
        assert_eq!(path.extension().unwrap(), "tsv", "{}", path.display());
        let name = path.file_stem().unwrap().to_str().unwrap().to_string();
        let backend = name.split('-').next().unwrap();
        assert!(known.contains_key(backend), "{name}: no such backend");
        for unit in parse_results(&fs::read_to_string(&path).unwrap())
            .unwrap()
            .keys()
        {
            assert!(guests.contains_key(unit), "{name}: {unit} has no guest");
        }
    }
}

#[test]
fn a_built_in_unit_is_imported_by_the_names_the_guest_uses() {
    let tree = Tree::new(&[
        ("stdlib/core/low.atto", "define module low as\nend\n"),
        (
            "stdlib/alloc/top.atto",
            "import module low from core.low;\ndefine pub module top as\n  pub fnc inner(): int { return 1; }\nend\n",
        ),
        (
            "stdlib/std/plain.atto",
            "pub fnc used(int a): int {\n  return a;\n}\npub fnc other(): int { return 1; }\nfnc hidden(): int { return 1; }\npub define class Box as\nend\n",
        ),
        (
            "stdlib/core/members.atto",
            "pub extension mtd (int self) is_even(): bool {\n  return true;\n}\npub extension mtd (int self) is_odd(): bool {\n  return true;\n}\n",
        ),
        (&guest("members"), "4.is_even()\n"),
        (&guest("top"), "top.inner low.x\n"),
        (&guest("plain"), "used(1) hidden() Box\n"),
    ]);
    let main = |unit: &str, name: &str| {
        let path = tree.0.join(guest(name));
        let program = compose(&tree.0, unit, &path, Library::BuiltIn).unwrap();
        assert!(program.imports.is_empty());
        program.main
    };
    assert_eq!(
        main("alloc/top", "top"),
        "import module low from core.low;\nimport module top from alloc.top;\n\ntop.inner low.x\n"
    );
    assert_eq!(
        main("core/members", "members"),
        "import extension is_even from core.members;\n\n4.is_even()\n"
    );
    assert_eq!(
        main("std/plain", "plain"),
        "import fnc used from std.plain;\nimport class Box from std.plain;\n\nused(1) hidden() Box\n"
    );
}

#[test]
fn a_unit_that_calls_the_host_always_comes_from_the_compiler() {
    let unit = "define pub module std_env as\n  pub fnc has(String name): bool { return env.has(name); }\nend\n";
    let tree = Tree::new(&[
        ("stdlib/std/env.atto", unit),
        ("stdlib/std/other.atto", unit),
        (&guest("env"), "std_env.has(name)\n"),
    ]);
    let path = tree.0.join(guest("env"));
    let main = |unit: &str, library| compose(&tree.0, unit, &path, library).unwrap().main;
    let imported = "import module std_env from std.env;\n\nstd_env.has(name)\n";
    assert_eq!(main("std/env", Library::Staged), imported);
    assert_eq!(main("std/env", Library::BuiltIn), imported);
    assert!(main("std/other", Library::Staged).starts_with("define pub module std_env as\n"));
}

#[test]
fn a_refused_program_passes_only_for_the_named_reason() {
    let file = |name: &str| format!("{MEMBERS}/refused/{name}.atto");
    let tree = Tree::new(&[
        (&format!("{MEMBERS}/works.atto"), "EXIT 42\n"),
        (&file("right"), "// refused: E_NOPE\nREJECT\n"),
        (&file("other"), "// refused: E_MOVED\nREJECT\n"),
        (&file("renamed"), "// refused: E_MOVED\nREJECT NET_MOVED\n"),
        (&file("accepted"), "// refused: E_MOVED\nEXIT 42\n"),
    ]);
    let rows = run(&tree, Witness::Exit, Duration::from_secs(20));
    let found: Vec<_> = rows
        .values()
        .map(|row| (row.unit.as_str(), row.status, row.detail.as_str()))
        .collect();
    let why = "main.atto:3:1: E_NOPE: not supported";
    assert_eq!(
        found,
        [
            (
                "members/refused/accepted",
                Status::Fail,
                "accepted, but E_MOVED was expected"
            ),
            ("members/refused/other", Status::Rejected, why),
            ("members/refused/renamed", Status::Pass, ""),
            ("members/refused/right", Status::Pass, ""),
            ("members/works", Status::Pass, ""),
        ]
    );
}

#[test]
fn a_refused_program_has_to_say_why() {
    let name = format!("{MEMBERS}/refused/silent.atto");
    let tree = Tree::new(&[(&name, "REJECT\n")]);
    let result = std::panic::catch_unwind(|| run(&tree, Witness::Exit, Duration::from_secs(20)));
    assert!(result.is_err(), "a program without a reason is a mistake");
}

#[test]
fn a_whole_program_runs_with_its_own_imports() {
    let program = "import module a from core.a;\npub fnc main(): int { return a.one(); }\n";
    let tree = Tree::new(&[
        (
            "stdlib/core/a.atto",
            "define module a as\n  pub fnc one(): int { return 1; }\nend\n",
        ),
        (&format!("{PROGRAMS}/laws.atto"), program),
    ]);
    assert!(
        guests(&tree.0).unwrap().is_empty(),
        "a program is no guest of a unit"
    );
    let all = runnable(&tree.0).unwrap();
    assert_eq!(all.keys().collect::<Vec<_>>(), ["programs/laws"]);

    let path = &all["programs/laws"];
    let staged = compose(&tree.0, "programs/laws", path, Library::Staged).unwrap();
    assert!(staged.main.contains("from \"./units/core__a.atto\""));
    assert!(staged.imports.contains_key("core__a.atto"));
    let built_in = compose(&tree.0, "programs/laws", path, Library::BuiltIn).unwrap();
    assert_eq!(built_in.main, program);

    // A change in an imported unit makes a recorded row out of date.
    let row = Row {
        unit: "programs/laws".into(),
        status: Status::Pass,
        detail: String::new(),
        source: staged.source,
        guest: staged.guest,
    };
    let rows = BTreeMap::from([(row.unit.clone(), row)]);
    assert!(stale(&tree.0, &rows).unwrap().is_empty());
    tree.write("stdlib/core/a.atto", "define module a as\nend\n");
    assert_eq!(stale(&tree.0, &rows).unwrap().len(), 1);
}

/// A receipt with the given cases and a summary that agrees with them.
fn receipt(cases: &[&str]) -> String {
    let count = |kind: &str| cases.iter().filter(|c| c.starts_with(kind)).count();
    let (passed, failed, skipped) = (count("PASS|"), count("FAIL|"), count("SKIP|"));
    let mut out = String::from("other output\n");
    for case in cases {
        out.push_str(&format!("ORES_TEST|{case}\n"));
    }
    out + &format!(
        "ORES_TEST|SUMMARY|total={}|passed={passed}|failed={failed}|skipped={skipped}|filtered=0\n",
        cases.len()
    )
}

#[test]
fn a_receipt_counts_only_when_it_is_whole_and_true() {
    let good = receipt(&["PASS|s/a|", "SKIP|s/b|later"]);
    assert_eq!(check_receipt(&good, Some(0)), Ok(()));
    let why = |text: &str, returned| check_receipt(text, returned).unwrap_err();

    assert_eq!(why("", Some(0)), "no summary: the suite did not finish");
    let cut = good.split("ORES_TEST|SUMMARY").next().unwrap();
    assert_eq!(why(cut, Some(0)), "no summary: the suite did not finish");
    assert_eq!(why(&receipt(&[]), Some(0)), "no case ran");
    assert_eq!(why(&receipt(&["SKIP|s/a|x"]), Some(1)), "no case ran");
    assert_eq!(
        why(&good, Some(1)),
        "every case passed, but main returned 1"
    );
    assert_eq!(
        why(&good, None),
        "every case passed, but the program crashed"
    );

    let bad = receipt(&["PASS|s/a|", "FAIL|s/b|expected 1, got 2"]);
    assert_eq!(
        why(&bad, Some(1)),
        "1 of 2 cases failed; s/b: expected 1, got 2"
    );
    assert_eq!(
        why(&bad, Some(0)),
        "1 of 2 cases failed, but main returned 0; s/b: expected 1, got 2"
    );

    let twice = receipt(&["PASS|s/a|", "PASS|s/a|"]);
    assert!(why(&twice, Some(0)).contains("listed twice"));
    assert!(why(&format!("{good}ORES_TEST|PASS|s/c|\n"), Some(0)).contains("after the summary"));
    assert!(why(&format!("{good}{good}"), Some(0)).contains("after the summary"));
    assert!(why(&good.replace("passed=1", "passed=2"), Some(0)).contains("summary says"));
    assert!(why(&good.replace("SKIP|", "MAYBE|"), Some(0)).contains("unknown line"));
}

const HOLDS: &str = "PRINT ORES_TEST|PASS|s/a|\n\
    PRINT ORES_TEST|SUMMARY|total=1|passed=1|failed=0|skipped=0|filtered=0\n";
const FAILS: &str = "PRINT ORES_TEST|FAIL|s/a|no\n\
    PRINT ORES_TEST|SUMMARY|total=1|passed=0|failed=1|skipped=0|filtered=0\n";

#[test]
fn suites_pass_by_their_receipt_and_failing_ones_by_their_reason() {
    let good = |name: &str| format!("{SUITES}/{name}.atto");
    let bad = |name: &str| format!("{SUITES}/failing/{name}.atto");
    let tree = Tree::new(&[
        (&good("good"), &format!("{HOLDS}EXIT 0\n")),
        (&good("bad"), &format!("{FAILS}EXIT 1\n")),
        // 42 means nothing here.
        (&good("silent"), "EXIT 42\n"),
        (&good("refused"), "REJECT\n"),
        (
            &bad("right"),
            &format!("// must fail: 1 of 1 cases failed; s/a: no\n{FAILS}EXIT 1\n"),
        ),
        (
            &bad("other_reason"),
            &format!("// must fail: no case ran\n{FAILS}EXIT 1\n"),
        ),
        (
            &bad("passes"),
            &format!("// must fail: no case ran\n{HOLDS}EXIT 0\n"),
        ),
        // Not compiling is not the failure that was asked for.
        (&bad("refused"), "// must fail: no case ran\nREJECT\n"),
    ]);
    let rows = run(&tree, Witness::Exit, LONG);
    let found: Vec<_> = rows
        .values()
        .map(|row| (row.unit.as_str(), row.status, row.detail.as_str()))
        .collect();
    let no = "1 of 1 cases failed; s/a: no";
    let refused = "E_NOPE: not supported";
    assert_eq!(
        found,
        [
            ("suites/bad", Status::Fail, no),
            ("suites/failing/other_reason", Status::Fail, no),
            (
                "suites/failing/passes",
                Status::Fail,
                "it passed, but must fail"
            ),
            (
                "suites/failing/refused",
                Status::Rejected,
                &format!("main.atto:3:1: {refused}")
            ),
            ("suites/failing/right", Status::Pass, ""),
            ("suites/good", Status::Pass, ""),
            (
                "suites/refused",
                Status::Rejected,
                &format!("main.atto:3:1: {refused}")
            ),
            (
                "suites/silent",
                Status::Fail,
                "no summary: the suite did not finish; no output"
            ),
        ]
    );
}

#[test]
fn every_kind_of_witness_gives_the_value_that_a_suite_returned() {
    let file = |name: &str| format!("{SUITES}/{name}.atto");
    let tree = Tree::new(&[
        (&file("printed"), &format!("{HOLDS}PRINT 0\nEXIT 0\n")),
        (&file("printed_one"), &format!("{HOLDS}PRINT 1\nEXIT 0\n")),
        (&file("not_printed"), &format!("{HOLDS}EXIT 0\n")),
        (&file("ended_badly"), &format!("{HOLDS}EXIT 1\n")),
    ]);
    let crashed = "every case passed, but the program crashed";
    let one = "every case passed, but main returned 1";
    // In the order of the names: ended_badly, not_printed, printed, printed_one.
    for (witness, expected) in [
        (Witness::Stdout, [crashed, crashed, "", one]),
        (Witness::Either, [one, "", "", one]),
        (Witness::Exit, [one, "", "", ""]),
    ] {
        let rows = run(&tree, witness, LONG);
        let found: Vec<_> = rows.values().map(|row| row.detail.as_str()).collect();
        assert_eq!(found, expected, "{witness:?}");
    }
}

#[test]
fn only_suites_that_must_fail_say_so() {
    for (path, text) in [
        ("failing/unmarked", HOLDS),
        ("marked", "// must fail: x\nEXIT 0\n"),
    ] {
        let tree = Tree::new(&[(&format!("{SUITES}/{path}.atto"), text)]);
        let result = std::panic::catch_unwind(|| run(&tree, Witness::Exit, LONG));
        assert!(result.is_err(), "{path} is a mistake");
    }
}
