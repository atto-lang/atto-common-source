//! Drives the benchmarks with a stand-in compiler: no AttoLang compiler is needed.
use atto_guests::bench::{benchmarks, more, parse, render, slower, timed, Bench, Compared, Timing};
use atto_guests::bench::{BENCHMARKS, HEADER};
use atto_guests::{Backend, Library, Witness};
use std::collections::BTreeMap;
use std::fs;
use std::path::Path;
use std::time::Duration;

const PROGRAM: &str = "fnc work(int round): int { return round; }\n\
                       pub fnc main(): int {\n  return 42;\n}\n";

fn timing(ns_per_round: f64) -> Timing {
    Timing {
        ns_per_round,
        rounds: 500,
        spread_percent: 3,
    }
}

#[test]
fn the_answers_are_checked_once_and_every_round_counts() {
    assert_eq!(
        timed(PROGRAM, 30).unwrap(),
        "fnc work(int round): int { return round; }\nfnc checked_answers(): int {\n  return 42;\n}\n\
         pub fnc main(): int {\n  val int answer = checked_answers();\n  \
         if answer != 42 do return answer; fi\n  let mut int sum = 0;\n  \
         for (let mut int round = 0; round < 30; round++) {\n    \
         set sum <- Integer.rem(sum + work(round), 1000003);\n  }\n  \
         return sum == -1000003 ? 1 : 42;\n}\n"
    );
    assert_eq!(timed("pub fnc main(): int { return 42; }", 30), None);
    assert_eq!(timed("fnc work(int round): int { return 1; }", 30), None);
}

#[test]
fn every_benchmark_of_the_library_can_be_timed() {
    let root = Path::new(env!("CARGO_MANIFEST_DIR")).join("../..");
    let all = benchmarks(&root).unwrap();
    assert!(all.len() >= 7, "{all:?}");
    for (name, file) in all {
        let text = fs::read_to_string(file).unwrap();
        assert!(timed(&text, 1).is_some(), "{name}");
    }
}

#[test]
fn the_rounds_grow_towards_the_goal_but_not_at_once() {
    let goal = Duration::from_millis(400);
    assert_eq!(more(100, Duration::ZERO, goal), 2000);
    assert_eq!(more(100, Duration::from_millis(100), goal), 480);
    assert_eq!(more(100, Duration::from_millis(399), goal), 200);
}

#[test]
fn only_a_clear_difference_is_slower() {
    let before = BTreeMap::from([
        ("benchmarks/a".to_string(), timing(100.0)),
        ("benchmarks/b".to_string(), timing(100.0)),
        ("benchmarks/gone".to_string(), timing(5.0)),
    ]);
    let after = BTreeMap::from([
        ("benchmarks/a".to_string(), timing(125.0)),
        ("benchmarks/b".to_string(), timing(125.1)),
        ("benchmarks/new".to_string(), timing(1.0)),
    ]);
    assert_eq!(
        slower(&before, &after, 25),
        [
            "benchmarks/b: 125.1 ns per round, was 100.0",
            "benchmarks/gone: no result any more"
        ]
    );
    assert_eq!(parse(&render(&before)).unwrap(), before);
    assert!(parse("something else\n").is_err());
    for bad in ["a\t1.0\t5", "a\tx\t5\t1", "a\tNaN\t5\t1", "a\t-1\t5\t1"] {
        assert!(parse(&format!("{HEADER}\n{bad}\n")).is_err(), "{bad}");
    }
}

/// Works for as long as the program has rounds.
const FAKE: &str = r#"
[ "$1" = check ] && exit 0
if grep -q BROKEN "$2"; then echo "guest failed" >&2; exit 1; fi
rounds="$(sed -n 's/.*round < \([0-9]*\);.*/\1/p' "$2")"
i=0
while [ "$i" -lt "$rounds" ]; do i=$((i + 1)); done
echo 42
"#;

#[test]
fn a_round_has_a_time_and_a_failure_has_a_reason() {
    let root = std::env::temp_dir().join(format!("atto guests bench {}", std::process::id()));
    fs::create_dir_all(root.join(BENCHMARKS)).unwrap();
    fs::write(root.join("fake.sh"), FAKE).unwrap();
    fs::write(root.join(BENCHMARKS).join("counts.atto"), PROGRAM).unwrap();
    let broken = format!("// BROKEN\n{PROGRAM}");
    fs::write(root.join(BENCHMARKS).join("fails.atto"), broken).unwrap();
    let backend = Backend {
        compile: "{compiler} check {src}".into(),
        run: "{compiler} run {src}".into(),
        witness: Witness::Stdout,
    };
    let compiler = ["sh".to_string(), root.join("fake.sh").display().to_string()];
    let bench = Bench {
        root: &root,
        backend: &backend,
        compiler: &compiler,
        runner: &[],
        limit: Duration::from_secs(60),
        work: &root.join("work"),
        library: Library::Staged,
        goal: Duration::from_millis(50),
    };
    let all = benchmarks(&root).unwrap();
    let measure = |name: &str| bench.measure(name, &all[name]).unwrap();
    let counts = measure("benchmarks/counts").unwrap();
    assert!(
        counts.rounds > 100 && counts.ns_per_round > 1.0,
        "{counts:?}"
    );
    assert_eq!(measure("benchmarks/fails"), Err("guest failed".to_string()));
    fs::remove_dir_all(&root).unwrap();
}

#[test]
fn two_compilers_are_compared_on_the_same_machine() {
    let root = std::env::temp_dir().join(format!("atto-guests-against-{}", std::process::id()));
    fs::create_dir_all(root.join(BENCHMARKS)).unwrap();
    // `slow.sh` counts four times as far, and `none.sh` runs nothing.
    let slow = FAKE.replace("-lt \"$rounds\"", "-lt $((rounds * 4))");
    assert_ne!(slow, FAKE);
    for (name, text) in [
        ("fast.sh", FAKE),
        ("slow.sh", &slow),
        ("none.sh", "echo no >&2; exit 1\n"),
    ] {
        fs::write(root.join(name), text).unwrap();
    }
    fs::write(root.join(BENCHMARKS).join("counts.atto"), PROGRAM).unwrap();
    let backend = Backend {
        compile: "{compiler} check {src}".into(),
        run: "{compiler} run {src}".into(),
        witness: Witness::Stdout,
    };
    let command = |name: &str| ["sh".to_string(), root.join(name).display().to_string()];
    let all = benchmarks(&root).unwrap();
    let compare = |older: &str, newer: &str| {
        let (older, newer, work) = (command(older), command(newer), root.join("work"));
        let with = |compiler| Bench {
            root: &root,
            backend: &backend,
            compiler,
            runner: &[],
            limit: Duration::from_secs(60),
            work: &work,
            library: Library::Staged,
            goal: Duration::from_millis(50),
        };
        let file = &all["benchmarks/counts"];
        with(&newer)
            .against(&with(&older), "benchmarks/counts", file, 100)
            .unwrap()
    };
    assert!(matches!(
        compare("fast.sh", "slow.sh"),
        Compared::Slower(..)
    ));
    assert!(matches!(compare("slow.sh", "fast.sh"), Compared::Same(..)));
    assert!(matches!(compare("none.sh", "fast.sh"), Compared::New(..)));
    assert_eq!(
        compare("fast.sh", "none.sh"),
        Compared::Lost("no".to_string())
    );
    assert_eq!(
        compare("none.sh", "none.sh"),
        Compared::Neither("no".to_string())
    );
    fs::remove_dir_all(&root).unwrap();
}
