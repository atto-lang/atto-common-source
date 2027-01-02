// List of members supplied by the language (contracts/virtual-members-v1).
//
// Host-only structural check; it does not compile Atto. It fails when a row names a shared
// function that does not exist, when a function in a unit that holds only such bodies has no row,
// when a member with a shared body has no program, or when rows are malformed, out of order or repeated.
//
// Run: rustc --edition=2021 --test -D warnings tests/virtual_members.rs \
//        -o /tmp/virtual-members && /tmp/virtual-members
use std::collections::BTreeSet;
use std::fs;
use std::path::PathBuf;

const TABLE: &str = "contracts/virtual-members-v1/members.tsv";
const PROGRAMS: &str = "contracts/virtual-members-v1/programs";
const HEADER: &str = "owner\tmember\tsignature\tkind\tbody\tnote";
// Every public function in these units is the body of a listed member.
const BODY_UNITS: [&str; 5] = [
    "stdlib/alloc/array_with.atto",
    "stdlib/alloc/callable.atto",
    "stdlib/alloc/option_with.atto",
    "stdlib/alloc/result_with.atto",
    "stdlib/std/future_with.atto",
];

fn read(path: &str) -> String {
    let root = std::env::var("ATTO_COMMON_ROOT").map(PathBuf::from).unwrap_or_else(|_| PathBuf::from("."));
    let path = root.join(path);
    fs::read_to_string(&path).unwrap_or_else(|e| panic!("read {}: {e}", path.display()))
}

/// Names after `pub fnc` at the start of a line; comments never match.
fn public_functions(source: &str) -> BTreeSet<String> {
    source
        .lines()
        .filter_map(|line| line.trim_start().strip_prefix("pub fnc "))
        .map(|rest| rest.chars().take_while(|c| c.is_ascii_alphanumeric() || *c == '_').collect())
        .collect()
}

fn problems(table: &str, source: impl Fn(&str) -> Option<String>) -> Vec<String> {
    let mut found = Vec::new();
    let mut lines = table.lines();
    if lines.next() != Some(HEADER) {
        return vec!["wrong header".into()];
    }
    let mut previous: Option<(String, String)> = None;
    let mut bodies = BTreeSet::new();
    for line in lines {
        let cells: Vec<&str> = line.split('\t').collect();
        let [owner, member, signature, kind, body, note] = cells[..] else {
            found.push(format!("{line}: needs six columns"));
            continue;
        };
        let name = format!("{owner}.{member}");
        if cells.iter().any(|cell| cell.is_empty() || cell.trim() != *cell) {
            found.push(format!("{name}: empty or padded cell"));
        }
        if signature == "-" {
            found.push(format!("{name}: no signature"));
        }
        let key = (owner.to_string(), member.to_string());
        if previous.as_ref().is_some_and(|last| *last >= key) {
            found.push(format!("{name}: out of order or repeated"));
        }
        previous = Some(key);
        match kind {
            "atto" => match body.split_once('#') {
                Some((path, function)) => {
                    match source(path) {
                        None => found.push(format!("{name}: no file {path}")),
                        Some(text) if !public_functions(&text).contains(function) => {
                            found.push(format!("{name}: no public function {function} in {path}"));
                        }
                        Some(_) => {}
                    }
                    if !bodies.insert(body.to_string()) {
                        found.push(format!("{name}: {body} is used twice"));
                    }
                }
                None => found.push(format!("{name}: body must be path#function")),
            },
            "compiler" | "syntax" => {
                if body != "-" {
                    found.push(format!("{name}: only atto rows have a body"));
                }
                if note == "-" {
                    found.push(format!("{name}: say why it is not written in Atto"));
                }
            }
            _ => found.push(format!("{name}: unknown kind {kind}")),
        }
    }
    for unit in BODY_UNITS {
        for function in source(unit).map(|text| public_functions(&text)).unwrap_or_default() {
            if !bodies.contains(&format!("{unit}#{function}")) {
                found.push(format!("{unit}#{function}: no row"));
            }
        }
    }
    found
}

#[test]
fn every_row_matches_the_shared_sources() {
    let found = problems(&read(TABLE), |path| Some(read(path)));
    assert!(found.is_empty(), "{}", found.join("\n"));
    for unit in BODY_UNITS {
        assert!(!public_functions(&read(unit)).is_empty(), "{unit} has no public functions");
    }
}

/// `Option<T>` and `unwrap_or` give `option_unwrap_or`.
fn program_name(owner: &str, member: &str) -> String {
    format!("{}_{member}", owner.split('<').next().unwrap_or(owner).to_lowercase())
}

#[test]
fn every_shared_body_has_a_program_that_uses_it() {
    for line in read(TABLE).lines().skip(1).filter(|line| line.contains("\tatto\t")) {
        let cells: Vec<&str> = line.split('\t').collect();
        let path = format!("{PROGRAMS}/{}.atto", program_name(cells[0], cells[1]));
        let sign = if cells[0] == "Function" { "::" } else { "." };
        assert!(read(&path).contains(&format!("{sign}{}", cells[1])), "{path} does not use {}", cells[1]);
    }
}

#[test]
fn mistakes_are_reported() {
    let unit = |path: &str| {
        (path == BODY_UNITS[0]).then(|| "  // pub fnc hidden\n  pub fnc one<T>(T x): T {\n  pub fnc two(): int {\n".to_string())
    };
    let one = format!("A\tone\t(T) => T\tatto\t{}#one\t-", BODY_UNITS[0]);
    let two = format!("A\ttwo\t() => int\tatto\t{}#two\t-", BODY_UNITS[0]);
    let check = |rows: &[&str]| problems(&format!("{HEADER}\n{}\n", rows.join("\n")), unit);
    assert!(check(&[&one, &two]).is_empty());
    let cases: [(&[&str], &str); 8] = [
        (&[&one], "#two: no row"),
        (&[&two, &one], "out of order"),
        (&[&one, &one, &two], "repeated"),
        (&[&one, &two, "B\tx\tint\tcompiler\t-\t-"], "say why"),
        (&[&one, &two, "B\tx\tint\tmagic\t-\tz"], "unknown kind"),
        (&[&one, &two, "B\tx\tint\tatto\tnowhere.atto#x\t-"], "no file"),
        (&[&one, &two, "B\tx\tint\tsyntax\tfile#x\tz"], "only atto rows"),
        (&[&one, &two, "B\tx\tint"], "six columns"),
    ];
    for (rows, expected) in cases {
        let found = check(rows);
        assert!(found.iter().any(|p| p.contains(expected)), "{expected}: {found:?}");
    }
    let hidden = one.replace("#one", "#hidden");
    assert!(check(&[&hidden, &two]).iter().any(|p| p.contains("no public function hidden")));
}
