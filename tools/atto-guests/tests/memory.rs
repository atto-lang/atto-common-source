//! Drives the memory check with a stand-in compiler: no AttoLang compiler is needed.
use atto_guests::memory::{judge, repeat, Check, Measured, Verdict, NOISE};
use atto_guests::{guests, Backend, Library, Witness, GUESTS};
use std::fs;
use std::path::PathBuf;
use std::time::Duration;

#[test]
fn main_is_repeated_and_every_round_is_checked() {
    let program =
        "fnc half(int x): int { return x; }\npub fnc main(): int {\n  return half(42);\n}\n";
    assert_eq!(
        repeat(program, 30).unwrap(),
        "fnc half(int x): int { return x; }\nfnc guest_round(): int {\n  return half(42);\n}\n\
         pub fnc main(): int {\n  for (let mut int round = 0; round < 30; round++) {\n    \
         val int answer = guest_round();\n    if answer != 42 do return answer; fi\n  }\n  \
         return 42;\n}\n"
    );
    let waiting = repeat("pub susp fnc main(): int { return 42; }", 5).unwrap();
    assert!(waiting.starts_with("susp fnc guest_round(): int {"));
    assert!(waiting.contains("pub susp fnc main(): int {"));
    assert!(waiting.contains("val int answer = await guest_round();"));
    assert_eq!(repeat("fnc main(): int { return 42; }", 5), None);
}

#[test]
fn a_few_pages_are_no_finding() {
    assert_eq!(judge(5_000_000, 5_000_000 + NOISE), Verdict::Steady);
    assert_eq!(judge(5_000_000, 4_000_000), Verdict::Steady);
    assert_eq!(judge(5_000_000, 5_000_001 + NOISE), Verdict::Grows);
}

/// Runs the program with a real process of that size, or reports a size as a runner can.
const FAKE: &str = r#"
src="$2"
[ "$1" = check ] && exit 0
rounds="$(sed -n 's/.*round < \([0-9]*\);.*/\1/p' "$src")"
if grep -q GROWS "$src"; then dd if=/dev/zero of=/dev/null bs=$((rounds * 1048576)) count=1 2>/dev/null; fi
if grep -q REPORTS "$src"; then echo "peak memory: $((rounds * 9000000)) bytes" >&2; fi
if grep -q WRONG "$src"; then echo 7; exit 0; fi
echo 42
"#;

#[test]
fn growth_is_found_from_the_process_and_from_the_runner() {
    let root = std::env::temp_dir().join(format!("atto guests memory {}", std::process::id()));
    let write = |name: &str, text: &str| {
        let path = root.join(name);
        fs::create_dir_all(path.parent().unwrap()).unwrap();
        fs::write(path, text).unwrap();
    };
    write("fake.sh", FAKE);
    for name in ["steady", "grows", "reports", "wrong", "without_main"] {
        write(&format!("stdlib/core/{name}.atto"), "// a unit\n");
        let main = match name {
            "without_main" => "// nothing".to_string(),
            _ => format!(
                "// {}\npub fnc main(): int {{ return 42; }}\n",
                name.to_uppercase()
            ),
        };
        write(&format!("{GUESTS}/{name}.atto"), &main);
    }
    let backend = Backend {
        compile: "{compiler} check {src}".into(),
        run: "{compiler} run {src}".into(),
        witness: Witness::Stdout,
    };
    let compiler = ["sh".to_string(), root.join("fake.sh").display().to_string()];
    let work: PathBuf = root.join("work");
    let check = Check {
        root: &root,
        backend: &backend,
        compiler: &compiler,
        runner: &[],
        limit: Duration::from_secs(20),
        work: &work,
        library: Library::Staged,
        rounds: 5,
    };
    let rows = check.measure_all(&guests(&root).unwrap(), 3).unwrap();
    let _ = fs::remove_dir_all(&root);
    let of = |name: &str| -> &Measured {
        rows.iter()
            .find(|r| r.unit == format!("core/{name}"))
            .unwrap()
    };
    assert_eq!(of("steady").verdict, Verdict::Steady);
    assert!(of("steady").few > 0);
    assert_eq!(of("grows").verdict, Verdict::Grows);
    assert!(
        of("grows").bytes_per_round(5) > 500_000,
        "{:?}",
        of("grows")
    );
    assert_eq!(
        (of("reports").few, of("reports").many),
        (45_000_000, 450_000_000)
    );
    assert_eq!(of("reports").bytes_per_round(5), 9_000_000);
    assert_eq!(of("wrong").verdict, Verdict::NotRun("returned 7".into()));
    assert_eq!(
        of("without_main").verdict,
        Verdict::NotRun("no main to repeat".into())
    );
}
