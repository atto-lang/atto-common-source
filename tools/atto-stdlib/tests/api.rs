//! What `api` and `api-diff` read from library sources, and which changes need a note.
use atto_stdlib::api::{compare, list, parse_notes, read_unit, run, NOTES};
use std::fs;
use std::path::{Path, PathBuf};
use std::process::Command;
use std::sync::atomic::{AtomicUsize, Ordering};

const UNIT: &str = "core/sample";

fn names(source: &str) -> Vec<String> {
    list(&read_unit(UNIT, source).unwrap())
        .lines()
        .map(|l| l.split_once('\t').unwrap().1.replace('\t', " | "))
        .collect()
}

#[test]
fn public_names_have_their_signature_and_private_ones_are_left_out() {
    let source = r#"
// pub fnc in_a_comment(): int { return 0; }
define module sample as
  import module io from core.io;
  pub val int LIMIT = 5;
  pub fnc twice(int x): int { return helper(x, "}"); }
  fnc helper(int x, String s): int { return x; }
  pub fnc apply<T, U>(
    T value, // the input
    (fnc(T) => U) change
  ) -> U { return change(value); }
  pub define class Box as
    pub let (fnc(int) => int) step;
    let int hidden;
    pub constructor(int start) { self.hidden = start; }
    pub grow(mut self)(int by): void { set self.hidden <- by; }
    secret(): int { return 1; }
  end
  define class Inner as
    pub size(): int { return 0; }
  end
end
"#;
    assert_eq!(
        names(source),
        [
            "Box | class Box",
            "Box.constructor | constructor(int start)",
            "Box.grow | grow(mut self)(int by): void",
            "Box.step | let (fnc(int) => int) step",
            "LIMIT | val int LIMIT",
            "apply | fnc apply<T, U>(T value, (fnc(T) => U) change): U",
            "twice | fnc twice(int x): int",
        ]
    );
}

#[test]
fn methods_outside_a_class_enums_interfaces_and_units_are_read() {
    let source = r#"
define pub class Ledger implements io.Closer, Keyed<int, int> as
  pub id(): int { return 1; }
end
pub mtd (mut self: Ledger) retire(): bool { return true; }
pub extension mtd (string self) is_empty(): bool { return false; }
define pub enum Mode as Up, Down(int), end
define pub interface Source<T> as
  next(mut self)(): Option<T>;
  size(): int;
end
define unit Kilometer: Length = Meter * 1000;
define pub inverted struct Place as let int row; end
define inverted struct Hidden as let int row; end
"#;
    assert_eq!(
        names(source),
        [
            "Kilometer | unit Kilometer: Length = Meter * 1000",
            "Ledger | class Ledger",
            "Ledger implements Keyed<int, int> | class Ledger implements Keyed<int, int>",
            "Ledger implements io.Closer | class Ledger implements io.Closer",
            "Ledger.id | id(): int",
            "Ledger.retire | retire(mut self)(): bool",
            "Mode | enum Mode Up, Down(int),",
            "Place | inverted struct Place",
            "Source | interface Source<T> requires next(mut self)(): Option<T>; size(): int;",
            "string.is_empty | extension mtd (string self) is_empty(): bool",
        ]
    );
}

#[test]
fn a_file_that_cannot_be_followed_is_an_error_with_its_line() {
    for (source, expected) in [
        (
            "define module sample as\n  pub fnc f(): int { return 1; }\n",
            "stdlib/core/sample.atto:1: `sample` is not closed",
        ),
        (
            "define module sample as\nend\nend\n",
            "stdlib/core/sample.atto:3: unexpected `end`",
        ),
        (
            "define module sample as\n  pub fnc f(): int\nend\n",
            "stdlib/core/sample.atto:2: this declaration does not end",
        ),
        (
            "pub fnc f(): int {\n",
            "stdlib/core/sample.atto:1: a bracket is not closed",
        ),
        (
            "/* open",
            "stdlib/core/sample.atto: line 1: unclosed comment",
        ),
        (
            "val String s = \"open;\n",
            "stdlib/core/sample.atto: line 1: unclosed text",
        ),
    ] {
        assert_eq!(read_unit(UNIT, source).unwrap_err().0, expected);
    }
}

fn change(old: &str, new: &str) -> Vec<&'static str> {
    compare(
        &read_unit(UNIT, old).unwrap(),
        &read_unit(UNIT, new).unwrap(),
    )
    .breaking
    .iter()
    .map(|b| b.1)
    .collect()
}

#[test]
fn only_changes_that_can_break_a_program_count() {
    let old = "pub fnc f(int x): int { return x; }";
    // Layout, comments, the body, a second `->` spelling and new names are free.
    assert!(change(
        old,
        "// new\npub fnc f(\n  int x\n) -> int { return x + 0; }"
    )
    .is_empty());
    assert!(change(old, &format!("{old} pub fnc g(): int {{ return 1; }}")).is_empty());
    assert!(change(
        old,
        &format!("{old} pub fnc f(String s): int {{ return 1; }}")
    )
    .is_empty());
    let closer = "define pub class C as end";
    assert!(change(closer, "define pub class C implements io.Closer as end").is_empty());

    assert!(change(
        "define pub class C<T> as end pub mtd (mut self: C<T>) put<U>(T x, U y): int { return 1; }
         pub mtd (self: C<T>) size(): int { return 1; }",
        "define pub class C<T> as pub put<U>(mut self)(T x, U y): int { return 1; }
         pub size(): int { return 1; } end",
    )
    .is_empty());

    assert_eq!(change(old, "fnc f(int x): int { return x; }"), ["removed"]);
    for new in [
        "pub fnc f(int y): int { return y; }", // callers may name the argument
        "pub fnc f(mut int x): int { return x; }",
        "pub fnc f(int x): Option<int> { return None; }",
        "pub susp fnc f(int x): int { return x; }",
    ] {
        assert_eq!(change(old, new), ["changed"], "{new}");
    }
    assert_eq!(
        change("define pub class C implements io.Closer as end", closer),
        ["removed"]
    );
    assert_eq!(
        change(
            "define pub enum E as A end",
            "define pub enum E as A, B end"
        ),
        ["changed"]
    );
    let interface = |body: &str| format!("define pub interface I as {body} end");
    assert_eq!(
        change(&interface("a(): int;"), &interface("a(): int; b(): int;")),
        ["changed"]
    );
    assert_eq!(
        change(
            "define unit Mile: Length = Meter * 1609;",
            "define unit Mile: Length = Meter * 1852;"
        ),
        ["changed"]
    );
}

#[test]
fn note_rows_are_checked() {
    let head = "unit\tname\tchange\tdate\tinstead\n";
    let good = "core/a\tf\tremoved\t2027-01-02\tcall g\n";
    assert_eq!(parse_notes(&format!("{head}{good}")).unwrap().len(), 1);
    for bad in [
        good.to_string(),
        format!("{head}{good}{good}"),
        format!("{head}core/b\tf\tremoved\t2027-01-02\tcall g\n{good}"),
        format!("{head}core/a\tf\tadded\t2027-01-02\tcall g\n"),
        format!("{head}core/a\tf\tremoved\tyesterday\tcall g\n"),
        format!("{head}core/a\tf\tremoved\t2027-01-02\t \n"),
        format!("{head}core/a\tf\tremoved\t2027-01-02\n"),
    ] {
        assert!(parse_notes(&bad).is_err(), "{bad}");
    }
}

static NEXT: AtomicUsize = AtomicUsize::new(0);

struct Repository(PathBuf);

impl Drop for Repository {
    fn drop(&mut self) {
        let _ = fs::remove_dir_all(&self.0);
    }
}

impl Repository {
    fn new() -> Self {
        let id = NEXT.fetch_add(1, Ordering::SeqCst);
        let dir = std::env::temp_dir().join(format!("atto-api-test-{}-{id}", std::process::id()));
        fs::create_dir_all(&dir).unwrap();
        let repository = Repository(dir);
        repository.git(&["init", "-q"]);
        repository
    }

    fn git(&self, args: &[&str]) -> String {
        let out = Command::new("git")
            .arg("-C")
            .arg(&self.0)
            .args([
                "-c",
                "user.name=test",
                "-c",
                "user.email=test@example.invalid",
            ])
            .args(["-c", "commit.gpgsign=false"])
            .args(args)
            .output()
            .unwrap();
        assert!(
            out.status.success(),
            "{}",
            String::from_utf8_lossy(&out.stderr)
        );
        String::from_utf8(out.stdout).unwrap().trim().into()
    }

    fn commit(&self, files: &[(&str, &str)]) -> String {
        for (path, text) in files {
            let path = self.0.join(Path::new(path));
            fs::create_dir_all(path.parent().unwrap()).unwrap();
            fs::write(path, text).unwrap();
        }
        self.git(&["add", "-A"]);
        self.git(&["commit", "-q", "-m", "change"]);
        self.git(&["rev-parse", "HEAD"])
    }
}

#[test]
fn a_removed_name_needs_a_new_note_and_the_note_is_shown() {
    let r = Repository::new();
    let unit = "stdlib/core/sample.atto";
    let old = r.commit(&[(
        unit,
        "pub fnc f(): int { return 1; }\npub fnc g(): int { return 1; }\n",
    )]);
    let silent = r.commit(&[(unit, "pub fnc g(): int { return 1; }\n")]);
    let (text, missing) = run(&r.0, &old, &silent).unwrap();
    assert_eq!(missing, 1);
    assert!(
        text.contains("removed core/sample f\n  - fnc f(): int\n  no note"),
        "{text}"
    );

    let head = "unit\tname\tchange\tdate\tinstead\n";
    let note = format!("{head}core/sample\tf\tremoved\t2027-01-02\tcall g, which does the same\n");
    let noted = r.commit(&[(NOTES, &note)]);
    let (text, missing) = run(&r.0, &old, &noted).unwrap();
    assert_eq!(missing, 0);
    assert!(
        text.contains("2027-01-02: call g, which does the same"),
        "{text}"
    );

    // The old note does not cover the next removal of a name that came back.
    let back = r.commit(&[(unit, "pub fnc f(): int { return 1; }\n")]);
    let gone = r.commit(&[(unit, "fnc f(): int { return 1; }\n")]);
    assert_eq!(run(&r.0, &back, &gone).unwrap().1, 1);

    // Notes stay: a compiler that moves over many versions needs all of them.
    let lost = r.commit(&[(NOTES, head)]);
    let error = run(&r.0, &noted, &lost).unwrap_err().0;
    assert!(
        error.contains("the note for core/sample f was removed or edited"),
        "{error}"
    );
}
