//! The examples of the guides are copies of programs that run on the compilers.
//! This keeps both equal.
use atto_guests::{programs, runnable};
use std::collections::BTreeSet;
use std::fs;
use std::path::Path;

const GUIDES: [&str; 2] = ["docs/LIBRARY_GUIDE.md", "docs/INVERTED_ARRAYS_GUIDE.md"];

/// Each `atto` block with the program that the comment above it names.
fn examples(text: &str) -> Vec<(String, String)> {
    let mut out = Vec::new();
    let mut lines = text.lines().peekable();
    let mut above = "";
    while let Some(line) = lines.next() {
        if line == "```atto" {
            let name = above
                .strip_prefix("<!-- ")
                .and_then(|rest| rest.strip_suffix(" -->"));
            let name =
                name.unwrap_or_else(|| panic!("no program is named above an example: {above:?}"));
            let body: Vec<_> = lines.by_ref().take_while(|line| *line != "```").collect();
            out.push((name.to_string(), body.join("\n")));
        }
        above = line;
    }
    out
}

#[test]
fn every_example_is_part_of_a_program_that_runs() {
    let root = Path::new(env!("CARGO_MANIFEST_DIR")).join("../..");
    let guide = GUIDES.map(|path| fs::read_to_string(root.join(path)).unwrap());
    let all = runnable(&root).unwrap();
    let mut shown = BTreeSet::new();
    for (name, body) in examples(&guide.join("\n")) {
        let path = all
            .get(&name)
            .unwrap_or_else(|| panic!("no program {name}"));
        let program = fs::read_to_string(path).unwrap();
        assert!(
            format!("{program}\n").contains(&format!("{body}\n")),
            "{name}: the guide and the program differ; change both"
        );
        shown.insert(name);
    }
    let guides: BTreeSet<_> = programs(&root)
        .unwrap()
        .into_keys()
        .filter(|name| name.starts_with("programs/guide_"))
        .collect();
    assert_eq!(shown, guides, "each guide program belongs to one example");
}

#[test]
fn an_example_ends_at_its_fence() {
    let text = "<!-- programs/a -->\n```atto\none\n\ntwo\n```\n```sh\nls\n```\n";
    assert_eq!(
        examples(text),
        [("programs/a".to_string(), "one\n\ntwo".to_string())]
    );
}
