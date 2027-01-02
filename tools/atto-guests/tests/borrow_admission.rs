//! The guest of `core/borrow_admission` must check every line of the decision
//! table that the reference borrow checker is tested against.

const TABLE: &str = include_str!("../../../contracts/borrow-admission-v1/decisions.tsv");
const GUEST: &str = include_str!("../../../tests/fixtures/guests/borrow_admission.atto");

#[test]
fn the_guest_checks_every_line_of_the_table() {
    let mut lines = TABLE.lines().filter(|line| !line.starts_with('#'));
    let header =
        "readers\twriter\tlive\tstate\tlend_read\tlend_write\tmove\tdrop\tend_read\tend_write";
    assert_eq!(lines.next(), Some(header));
    let mut expected = Vec::new();
    for line in lines {
        let cells: Vec<&str> = line.split('\t').collect();
        assert_eq!(cells.len(), 10, "{line}");
        // The library answers both with `quiescent_owner`.
        assert_eq!(cells[6], cells[7], "move and drop differ: {line}");
        let mut values = vec![cells[0]];
        for (at, cell) in cells.iter().enumerate().skip(1).filter(|(at, _)| *at != 7) {
            values.push(match (at, *cell) {
                (3, "reachable") => "true",
                (3, "refused") => "false",
                (3, other) => panic!("unknown state {other:?}"),
                (_, "yes") => "true",
                (_, "no") => "false",
                (_, other) => panic!("expected yes or no, found {other:?}"),
            });
        }
        expected.push(format!("if !row({}) do", values.join(", ")));
    }
    let found: Vec<&str> = GUEST
        .lines()
        .map(str::trim)
        .filter(|line| line.starts_with("if !row("))
        .map(|line| line.split_inclusive(" do").next().unwrap())
        .collect();
    assert_eq!(found, expected);
    assert_eq!(expected.len(), 9);
}
