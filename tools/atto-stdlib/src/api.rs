//! The public names of the shared library, and what changed between two commits.
//!
//! `api` lists every public declaration of a commit with its signature.
//! `api-diff` compares two commits. With `--require-notes`, each name that was
//! removed or changed needs a new row in `contracts/library-changes-v1.tsv`
//! that says what to write instead. Nothing here is generated into the
//! repository, so two pull requests never conflict over a list of functions.
//! See "Changing the library" in `docs/SHARED_STDLIB.md`.
//!
//! This reads declarations only. It is not a type checker: it compares the
//! text of signatures, without comments and with normalized spaces.
use crate::{fail, git, git_blobs, git_line, Error, Result};
use std::collections::{BTreeMap, BTreeSet};
use std::fmt::Write;
use std::path::Path;

pub const NOTES: &str = "contracts/library-changes-v1.tsv";
const NOTES_HEADER: &str = "unit\tname\tchange\tdate\tinstead";

/// (unit such as `core/cmp`, name such as `Ordering.reverse`)
pub type Key = (String, String);
/// Every signature of a name; overloads give more than one.
pub type Api = BTreeMap<Key, BTreeSet<String>>;

#[derive(Debug, Clone, Copy, PartialEq, Eq)]
enum Kind {
    Word,
    Text,
    Mark,
}

#[derive(Debug, Clone)]
struct Token {
    kind: Kind,
    text: String,
    line: usize,
}

const MARKS: [&str; 10] = ["->", "=>", "<-", ":=", "==", "!=", "<=", ">=", "&&", "||"];

fn lex(source: &str) -> std::result::Result<Vec<Token>, String> {
    let chars: Vec<char> = source.chars().collect();
    let starts = |i: usize, s: &str| {
        s.chars()
            .enumerate()
            .all(|(k, c)| chars.get(i + k) == Some(&c))
    };
    let mut out = Vec::new();
    let (mut i, mut line) = (0, 1);
    while i < chars.len() {
        let c = chars[i];
        let begin = i;
        if c == '\n' {
            line += 1;
            i += 1;
        } else if c.is_whitespace() {
            i += 1;
        } else if starts(i, "//") {
            while i < chars.len() && chars[i] != '\n' {
                i += 1;
            }
        } else if starts(i, "/*") {
            let mut depth = 0;
            loop {
                if i >= chars.len() {
                    return Err(format!("line {line}: unclosed comment"));
                }
                if starts(i, "/*") {
                    depth += 1;
                    i += 2;
                } else if starts(i, "*/") {
                    depth -= 1;
                    i += 2;
                    if depth == 0 {
                        break;
                    }
                } else {
                    line += usize::from(chars[i] == '\n');
                    i += 1;
                }
            }
        } else if matches!(c, '"' | '\'' | '`') {
            let opened = line;
            i += 1;
            while chars.get(i).is_some_and(|x| *x != c) {
                i += usize::from(chars[i] == '\\');
                line += usize::from(chars.get(i) == Some(&'\n'));
                i += 1;
            }
            if i >= chars.len() {
                return Err(format!("line {opened}: unclosed text"));
            }
            i += 1;
            out.push(Token {
                kind: Kind::Text,
                text: chars[begin..i].iter().collect(),
                line: opened,
            });
        } else if c.is_alphanumeric() || c == '_' {
            while chars
                .get(i)
                .is_some_and(|x| x.is_alphanumeric() || *x == '_')
            {
                i += 1;
            }
            out.push(Token {
                kind: Kind::Word,
                text: chars[begin..i].iter().collect(),
                line,
            });
        } else {
            let text = MARKS
                .iter()
                .find(|m| starts(i, m))
                .map_or_else(|| c.to_string(), |m| m.to_string());
            i += text.chars().count();
            out.push(Token {
                kind: Kind::Mark,
                text,
                line,
            });
        }
    }
    Ok(out)
}

/// One spelling for equal token sequences, whatever the line breaks were.
fn print(tokens: &[Token]) -> String {
    let mut out = String::new();
    for (k, token) in tokens.iter().enumerate() {
        let text = token.text.as_str();
        let before = k.checked_sub(1).map(|p| &tokens[p]);
        let tight = match before {
            None => true,
            Some(p) => {
                matches!(text, ")" | "]" | ">" | "," | ";" | ":" | "." | "?" | "!")
                    || matches!(p.text.as_str(), "(" | "[" | "<" | "." | "@" | "~" | "&")
                    || (matches!(text, "(" | "<" | "[")
                        && !matches!(p.text.as_str(), "let" | "val" | "const" | "mut" | "mtd")
                        && (p.kind == Kind::Word || matches!(p.text.as_str(), ")" | ">" | "]")))
            }
        };
        if !tight {
            out.push(' ');
        }
        out.push_str(text);
    }
    out
}

/// `mtd (mut self: Queue) push(int x)` is the method `push(mut self)(int x)`
/// written outside its class. Callers see no difference, so both read the same.
fn in_class_form(signature: String) -> String {
    let Some(rest) = signature.strip_prefix("mtd ") else {
        return signature;
    };
    let Some((receiver, method)) = rest.strip_prefix('(').and_then(|r| r.split_once(") ")) else {
        return rest.to_string();
    };
    match method.find('(') {
        Some(open) if receiver.starts_with("mut ") => {
            format!("{}(mut self){}", &method[..open], &method[open..])
        }
        _ => method.to_string(),
    }
}

/// Splits `A, B<C, D>` into `A` and `B<C, D>`.
fn top_level_items(list: &str) -> Vec<&str> {
    let mut depth = 0;
    list.split(|c| {
        match c {
            '<' | '(' => depth += 1,
            '>' | ')' => depth -= 1,
            _ => {}
        }
        c == ',' && depth == 0
    })
    .map(str::trim)
    .filter(|item| !item.is_empty())
    .collect()
}

struct Frame {
    name: String,
    public: bool,
    /// The module of a unit is its namespace, so names do not repeat it.
    unit_module: bool,
    /// An interface's members are public without `pub`, and together they are
    /// part of its signature: a new one breaks every class that implements it.
    interface: Option<(Key, String, Vec<String>)>,
    closes: &'static str,
    line: usize,
}

const CONTAINERS: [&str; 7] = [
    "module",
    "class",
    "interface",
    "struct",
    "enum",
    "actor",
    "trait",
];
const CALLABLE: [&str; 4] = ["fnc", "mtd", "constructor", "operator"];

struct Reader<'a> {
    unit: &'a str,
    tokens: Vec<Token>,
    at: usize,
    frames: Vec<Frame>,
    api: Api,
}

impl Reader<'_> {
    fn text(&self, i: usize) -> &str {
        self.tokens.get(i).map_or("", |t| t.text.as_str())
    }

    fn wrong<T>(&self, i: usize, what: &str) -> Result<T> {
        let line = self
            .tokens
            .get(i)
            .or(self.tokens.last())
            .map_or(1, |t| t.line);
        fail(format!("stdlib/{}.atto:{line}: {what}", self.unit))
    }

    /// The index after the bracket that closes the one at `i`.
    fn after_group(&self, i: usize) -> Result<usize> {
        let mut depth = 0usize;
        for k in i..self.tokens.len() {
            if self.tokens[k].kind != Kind::Mark {
                continue;
            }
            match self.text(k) {
                "(" | "[" | "{" => depth += 1,
                ")" | "]" | "}" => {
                    depth -= 1;
                    if depth == 0 {
                        return Ok(k + 1);
                    }
                }
                _ => {}
            }
        }
        self.wrong(i, "a bracket is not closed")
    }

    fn qualified(&self, name: &str) -> String {
        let named = self.frames.iter().filter(|f| !f.unit_module);
        let mut parts: Vec<&str> = named.map(|f| f.name.as_str()).collect();
        parts.push(name);
        parts.join(".")
    }

    fn open(&self) -> bool {
        self.frames.iter().all(|f| f.public)
    }

    fn record(&mut self, name: String, signature: String) {
        self.api
            .entry((self.unit.to_string(), name))
            .or_default()
            .insert(signature);
    }

    fn close(&mut self) {
        let frame = self.frames.pop().expect("open frame");
        if let Some((key, header, mut members)) = frame.interface {
            members.sort();
            let signature = format!("{header} requires {}", members.join(" "));
            self.api.entry(key).or_default().insert(signature);
        }
    }

    fn run(mut self) -> Result<Api> {
        while self.at < self.tokens.len() {
            let text = self.text(self.at).to_string();
            let closes = self.frames.last().map_or("", |f| f.closes);
            if text == ";" {
                self.at += 1;
            } else if text == closes {
                self.close();
                self.at += 1;
            } else if matches!(text.as_str(), "end" | "}" | ")" | "]") {
                return self.wrong(self.at, &format!("unexpected `{text}`"));
            } else if text == "@" || text == "#" {
                self.at += 1;
                if text == "@" {
                    self.at += 1;
                }
                if matches!(self.text(self.at), "(" | "[") {
                    self.at = self.after_group(self.at)?;
                }
            } else {
                self.item()?;
            }
        }
        match self.frames.last() {
            Some(f) => fail(format!(
                "stdlib/{}.atto:{}: `{}` is not closed",
                self.unit, f.line, f.name
            )),
            None => Ok(self.api),
        }
    }

    fn item(&mut self) -> Result<()> {
        let start = self.at;
        let mut i = start;
        let (mut public, mut kind) = (false, "");
        // The words in front of a name. `define` and `pub` come in either order.
        while self.tokens.get(i).is_some_and(|t| t.kind == Kind::Word) {
            let word = self.text(i);
            public |= word == "pub";
            if let Some(k) = CONTAINERS.iter().find(|k| **k == word) {
                // `class` may also be a word in an import; a definition has `as` or `{`.
                kind = k;
                break;
            }
            // A method may have this name too.
            let inverted = word == "inverted" && matches!(self.text(i + 1), "struct" | "class");
            if CALLABLE.contains(&word)
                || !inverted
                    && !matches!(
                        word,
                        "pub"
                            | "define"
                            | "final"
                            | "isolated"
                            | "static"
                            | "abstract"
                            | "sealed"
                            | "async"
                            | "susp"
                            | "extension"
                    )
            {
                break;
            }
            i += 1;
        }
        if i > start && matches!(self.text(i), "dimension" | "unit") {
            // `define unit Kilometer: Length = Meter * 1000;` is public without
            // `pub`, and its scale is part of what a program relies on.
            let stop = (i..self.tokens.len()).find(|k| self.text(*k) == ";");
            let Some(stop) = stop else {
                return self.wrong(i, "this declaration does not end");
            };
            let text = print(&self.tokens[i..stop]);
            self.record(self.text(i + 1).to_string(), text);
            self.at = stop + 1;
            return Ok(());
        }
        if kind.is_empty() {
            return self.member(start, i, public);
        }
        let mut header = i;
        while !matches!(self.text(header), "as" | "{" | ";" | "") {
            header = if self.text(header) == "(" {
                self.after_group(header)?
            } else {
                header + 1
            };
        }
        let closes = match self.text(header) {
            "as" => "end",
            "{" => "}",
            ";" => {
                self.at = header + 1;
                return Ok(());
            }
            _ => return self.wrong(i, "this declaration has no body"),
        };
        let name = self.text(i + 1).to_string();
        let public = public || kind == "module";
        let visible = public && self.open();
        let full = self.qualified(&name);
        // The rows of an inverted struct are not objects, so the word is part of what users rely on.
        let from = i - usize::from(i > start && self.text(i - 1) == "inverted");
        let text = print(&self.tokens[from..header]);
        let mut interface = None;
        if kind == "enum" {
            // Its cases are its signature: a `match` must name all of them.
            let mut stop = header + 1;
            while self.text(stop) != closes {
                if self.text(stop).is_empty() {
                    return self.wrong(i, "this enum is not closed");
                }
                stop = if matches!(self.text(stop), "(" | "{") {
                    self.after_group(stop)?
                } else {
                    stop + 1
                };
            }
            if visible {
                let cases = print(&self.tokens[header + 1..stop]);
                self.record(full, format!("{text} {cases}"));
            }
            self.at = stop + 1;
            return Ok(());
        }
        if kind == "interface" {
            interface = visible.then(|| ((self.unit.to_string(), full), text, Vec::new()));
        } else if visible && kind != "module" {
            // One more interface breaks nobody, so each has its own entry.
            let (own, list) = match text.split_once(" implements ") {
                Some((own, list)) => (own.to_string(), list),
                None => (text.clone(), ""),
            };
            for one in top_level_items(list) {
                self.record(
                    format!("{full} implements {one}"),
                    format!("{own} implements {one}"),
                );
            }
            self.record(full, own);
        }
        let line = self.tokens[i].line;
        let unit_module = kind == "module" && self.frames.is_empty();
        self.frames.push(Frame {
            name,
            public,
            unit_module,
            interface,
            closes,
            line,
        });
        self.at = header + 1;
        Ok(())
    }

    /// A function, method, constructor, field, constant, import or `use` line.
    fn member(&mut self, start: usize, kind: usize, public: bool) -> Result<()> {
        // The signature stops at the body, at a value or at the end of the line.
        let mut stop = kind;
        while !matches!(self.text(stop), "{" | "=>" | "=" | ":=" | ";") {
            match self.text(stop) {
                "" | "end" => return self.wrong(start, "this declaration does not end"),
                "(" | "[" => stop = self.after_group(stop)?,
                _ => stop += 1,
            }
        }
        let mut next = stop;
        if self.text(stop) == "{" {
            next = self.after_group(stop)?;
        } else {
            while self.text(next) != ";" {
                match self.text(next) {
                    "" => return self.wrong(start, "this declaration does not end"),
                    "(" | "[" | "{" => next = self.after_group(next)?,
                    _ => next += 1,
                }
            }
            next += 1;
        }
        self.at = next;
        let in_interface = self.frames.last().is_some_and(|f| f.interface.is_some());
        if !(public || in_interface) || !self.open() {
            return Ok(());
        }
        let name = self.member_name(kind, stop)?;
        let mut words: Vec<Token> = self.tokens[start..stop]
            .iter()
            .filter(|t| t.text != "pub")
            .cloned()
            .collect();
        // `f() -> int` and `f(): int` are two spellings of one signature.
        let mut depth = 0;
        for token in &mut words {
            match token.text.as_str() {
                "(" => depth += 1,
                ")" => depth -= 1,
                "->" if depth == 0 => token.text = ":".into(),
                _ => {}
            }
        }
        let signature = in_class_form(print(&words));
        if let Some((_, _, members)) = self.frames.last_mut().and_then(|f| f.interface.as_mut()) {
            members.push(format!("{signature};"));
        } else {
            let name = self.qualified(&name);
            self.record(name, signature);
        }
        Ok(())
    }

    fn member_name(&self, kind: usize, stop: usize) -> Result<String> {
        let mut i = kind;
        let mut owner = String::new();
        if matches!(self.text(i), "fnc" | "mtd") {
            i += 1;
            if self.text(i) == "(" {
                // `mtd (mut self: Queue) push(int x)`: a method outside its class.
                let end = self.after_group(i)?;
                owner = self.tokens[i + 1..end - 1]
                    .iter()
                    .find(|t| {
                        t.kind == Kind::Word
                            && !matches!(t.text.as_str(), "mut" | "self" | "borrow" | "rebind")
                    })
                    .map_or(String::new(), |t| format!("{}.", t.text));
                i = end;
            }
        }
        // A call has its name in front of `(` or `<`; a field in front of `:` or last.
        let field = matches!(self.text(i), "val" | "let" | "const" | "var");
        let mut last = None;
        let mut next = i;
        while next < stop {
            let k = next;
            next += 1;
            match self.text(k) {
                "(" if field => next = self.after_group(k)?,
                "(" if k > i => return Ok(format!("{owner}{}", self.callee(i, k))),
                ":" => break,
                _ if self.tokens[k].kind == Kind::Word => last = Some(k),
                _ => {}
            }
        }
        match last {
            Some(k) => Ok(format!("{owner}{}", self.text(k))),
            None => self.wrong(kind, "this public declaration has no name"),
        }
    }

    /// The name in front of the parameters at `k`, without type parameters.
    fn callee(&self, from: usize, k: usize) -> String {
        let generic = (from..k).find(|i| self.text(*i) == "<").unwrap_or(k);
        self.tokens[from..generic]
            .last()
            .map_or(String::new(), |t| t.text.clone())
    }
}

/// The public declarations of one unit.
pub fn read_unit(unit: &str, source: &str) -> Result<Api> {
    let tokens = lex(source).map_err(|e| Error(format!("stdlib/{unit}.atto: {e}")))?;
    Reader {
        unit,
        tokens,
        at: 0,
        frames: Vec::new(),
        api: Api::new(),
    }
    .run()
}

/// The public declarations of every library unit at a commit.
pub fn read(upstream: &Path, revision: &str) -> Result<Api> {
    let commit = commit_of(upstream, revision)?;
    let tree = git(upstream, &["ls-tree", "-r", "-z", &commit, "--", "stdlib"])?;
    let tree = String::from_utf8(tree).map_err(|_| Error("non-UTF-8 library path".into()))?;
    let (mut units, mut oids) = (Vec::new(), Vec::new());
    for entry in tree.split_terminator('\0') {
        let Some((meta, path)) = entry.split_once('\t') else {
            return fail("malformed Git tree");
        };
        let unit = path
            .strip_prefix("stdlib/")
            .and_then(|p| p.strip_suffix(".atto"));
        if let (Some(unit), Some(oid)) = (unit, meta.strip_prefix("100644 blob ")) {
            units.push(unit);
            oids.push(oid);
        }
    }
    let mut api = Api::new();
    for (unit, blob) in units.into_iter().zip(git_blobs(upstream, &oids)?) {
        let source = String::from_utf8(blob)
            .map_err(|_| Error(format!("stdlib/{unit}.atto is not UTF-8")))?;
        api.extend(read_unit(unit, &source)?);
    }
    Ok(api)
}

fn commit_of(upstream: &Path, revision: &str) -> Result<String> {
    git_line(
        upstream,
        &["rev-parse", "--verify", &format!("{revision}^{{commit}}")],
    )
}

pub fn list(api: &Api) -> String {
    let mut out = String::new();
    for ((unit, name), signatures) in api {
        for signature in signatures {
            let _ = writeln!(out, "{unit}\t{name}\t{signature}");
        }
    }
    out
}

#[derive(Debug, Clone, PartialEq, Eq, PartialOrd, Ord)]
pub struct Note {
    pub unit: String,
    pub name: String,
    pub change: String,
    pub date: String,
    pub instead: String,
}

fn is_date(s: &str) -> bool {
    s.len() == 10
        && s.bytes().enumerate().all(|(i, b)| match i {
            4 | 7 => b == b'-',
            _ => b.is_ascii_digit(),
        })
}

pub fn parse_notes(text: &str) -> Result<BTreeSet<Note>> {
    let mut lines = text.lines();
    if lines.next() != Some(NOTES_HEADER) {
        return fail(format!("{NOTES}: the first line must be {NOTES_HEADER:?}"));
    }
    let mut out = BTreeSet::new();
    let mut previous = None;
    for line in lines {
        let fields: Vec<&str> = line.split('\t').collect();
        let [unit, name, change, date, instead] = fields[..] else {
            return fail(format!("{NOTES}: a row needs five fields: {line}"));
        };
        if fields.iter().any(|f| f.trim().is_empty())
            || !matches!(change, "removed" | "changed")
            || !is_date(date)
        {
            return fail(format!("{NOTES}: invalid row: {line}"));
        }
        if previous.is_some_and(|p| p >= line) {
            return fail(format!("{NOTES}: rows must be sorted and unique: {line}"));
        }
        previous = Some(line);
        out.insert(Note {
            unit: unit.into(),
            name: name.into(),
            change: change.into(),
            date: date.into(),
            instead: instead.into(),
        });
    }
    Ok(out)
}

fn notes_at(upstream: &Path, revision: &str) -> Result<BTreeSet<Note>> {
    let commit = commit_of(upstream, revision)?;
    if git(upstream, &["ls-tree", &commit, "--", NOTES])?.is_empty() {
        return Ok(BTreeSet::new());
    }
    let text = git(
        upstream,
        &["cat-file", "blob", &format!("{commit}:{NOTES}")],
    )?;
    parse_notes(&String::from_utf8(text).map_err(|_| Error(format!("{NOTES} is not UTF-8")))?)
}

#[derive(Debug, Default, PartialEq, Eq)]
pub struct Diff {
    /// (key, "removed" or "changed", old signatures, new signatures)
    pub breaking: Vec<(Key, &'static str, Vec<String>, Vec<String>)>,
    pub added: Vec<(Key, String)>,
}

pub fn compare(old: &Api, new: &Api) -> Diff {
    let none = BTreeSet::new();
    let mut diff = Diff::default();
    for key in old.keys().chain(new.keys()).collect::<BTreeSet<_>>() {
        let before = old.get(key).unwrap_or(&none);
        let after = new.get(key).unwrap_or(&none);
        let gone: Vec<String> = before.difference(after).cloned().collect();
        let fresh: Vec<String> = after.difference(before).cloned().collect();
        if gone.is_empty() {
            diff.added
                .extend(fresh.into_iter().map(|s| (key.clone(), s)));
        } else {
            let change = if after.is_empty() {
                "removed"
            } else {
                "changed"
            };
            diff.breaking.push((key.clone(), change, gone, fresh));
        }
    }
    diff
}

/// Compares two commits. The text says what a program that uses the older
/// library has to change; the count is the number of changes without a note.
pub fn run(upstream: &Path, baseline: &str, revision: &str) -> Result<(String, usize)> {
    let diff = compare(&read(upstream, baseline)?, &read(upstream, revision)?);
    let old_notes = notes_at(upstream, baseline)?;
    let new_notes = notes_at(upstream, revision)?;
    if let Some(lost) = old_notes.difference(&new_notes).next() {
        return fail(format!(
            "{NOTES}: the note for {} {} was removed or edited",
            lost.unit, lost.name
        ));
    }
    let mut out = String::new();
    let mut missing = 0;
    for ((unit, name), change, gone, fresh) in &diff.breaking {
        let _ = writeln!(out, "{change} {unit} {name}");
        for signature in gone {
            let _ = writeln!(out, "  - {signature}");
        }
        for signature in fresh {
            let _ = writeln!(out, "  + {signature}");
        }
        let notes: Vec<&Note> = new_notes
            .difference(&old_notes)
            .filter(|n| &n.unit == unit && &n.name == name)
            .collect();
        for note in &notes {
            let _ = writeln!(out, "  {}: {}", note.date, note.instead);
        }
        if notes.is_empty() {
            missing += 1;
            let _ = writeln!(out, "  no note in {NOTES}");
        }
    }
    for ((unit, name), signature) in &diff.added {
        let _ = writeln!(out, "added {unit} {name}\n  + {signature}");
    }
    let _ = writeln!(
        out,
        "ATTO_STDLIB_API_DIFF breaking={} without_note={missing} added={}",
        diff.breaking.len(),
        diff.added.len()
    );
    Ok((out, missing))
}
