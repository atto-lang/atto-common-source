//! Shared AttoLang `core` / `alloc` / `std` source pinning.
//!
//! A compiler checkout (`atto-source.*`) records which shared units it ships
//! in `vendor/atto-stdlib/lock.json`. `sync` copies the units from an exact
//! commit of `atto-common-source`, `check` verifies the checkout offline (or
//! against the pinned upstream commit) and `ratio` measures how much of the
//! compiler's library source is shared. See `docs/SHARED_STDLIB.md`.
//!
//! Lock version 1 is byte-compatible with the retired `tools/shared-stdlib.py`.

use serde::de::{self, Deserialize, Deserializer, MapAccess, SeqAccess, Visitor};
use serde_json::{Map, Value};
use sha2::{Digest, Sha256};
use std::collections::{BTreeMap, BTreeSet};
use std::fmt;
use std::fs;
use std::io::Write;
use std::path::{Component, Path, PathBuf};
use std::process::{Command, Stdio};

pub mod api;
pub mod audit;
pub mod profile;

pub const LOCK: &str = "vendor/atto-stdlib/lock.json";
pub const UPSTREAM_COPIES: &str = "vendor/atto-stdlib/upstream";
pub const EXTENSIONS: &str = "vendor/atto-stdlib/extensions";
const MODULE_END: &[u8] = b"end\n";
const LAYERS: [&str; 4] = ["core", "alloc", "std", "actor"];
const LIBRARY_ROOTS: [&str; 4] = ["stdlib", "library", "core", "alloc"];
const UNIT_FIELDS: [&str; 8] = [
    "source",
    "output",
    "extension",
    "source_sha256",
    "output_sha256",
    "extension_sha256",
    "variant_reason",
    "module_wrap",
];

#[derive(Debug, Clone, PartialEq, Eq)]
pub struct Error(pub String);

impl fmt::Display for Error {
    fn fmt(&self, f: &mut fmt::Formatter<'_>) -> fmt::Result {
        f.write_str(&self.0)
    }
}

impl std::error::Error for Error {}

pub type Result<T> = std::result::Result<T, Error>;

fn fail<T>(message: impl Into<String>) -> Result<T> {
    Err(Error(message.into()))
}

pub fn sha256(contents: &[u8]) -> String {
    Sha256::digest(contents)
        .iter()
        .map(|b| format!("{b:02x}"))
        .collect()
}

// ---------------------------------------------------------------- paths

fn is_ident(s: &str) -> bool {
    let b = s.as_bytes();
    !b.is_empty()
        && b.len() <= 64
        && b[0].is_ascii_lowercase()
        && b.iter()
            .all(|c| c.is_ascii_lowercase() || c.is_ascii_digit() || *c == b'_')
}

/// A shared source: `stdlib/<layer>/<unit>.atto` or, for a domain group
/// (`policy`, `net`, ...), `stdlib/<layer>/<domain>/<unit>.atto`.
#[derive(Debug, Clone, PartialEq, Eq)]
pub struct SourcePath {
    pub layer: String,
    pub domain: Option<String>,
    pub name: String,
}

pub fn parse_source(path: &str) -> Option<SourcePath> {
    let parts: Vec<&str> = path.split('/').collect();
    if !(parts.len() == 3 || parts.len() == 4) || parts[0] != "stdlib" {
        return None;
    }
    if !LAYERS.contains(&parts[1]) {
        return None;
    }
    let file = parts[parts.len() - 1];
    let name = file.strip_suffix(".atto")?;
    if !is_ident(name) {
        return None;
    }
    let domain = if parts.len() == 4 {
        if !is_ident(parts[2]) {
            return None;
        }
        Some(parts[2].to_string())
    } else {
        None
    };
    Some(SourcePath {
        layer: parts[1].to_string(),
        domain,
        name: name.to_string(),
    })
}

/// The compiler-side path a unit is written to. It stays inside the
/// compiler's library roots and keeps the shared file name,
/// so adopting a unit never moves or renames an existing backend file.
pub fn valid_output(source: &str, output: &str) -> bool {
    let parts: Vec<&str> = output.split('/').collect();
    if parts.len() < 2 || parts.len() > 8 || !LIBRARY_ROOTS.contains(&parts[0]) {
        return false;
    }
    if matches!(parts[0], "core" | "alloc")
        && !parse_source(source).is_some_and(|path| path.layer == parts[0])
    {
        return false;
    }
    let safe = |c: &str| {
        !c.is_empty()
            && c != "."
            && c != ".."
            && c.bytes()
                .all(|b| b.is_ascii_alphanumeric() || b == b'_' || b == b'-' || b == b'.')
    };
    parts.iter().all(|c| safe(c)) && parts.last() == source.rsplit('/').next().as_ref()
}

fn extension_path(source: &SourcePath) -> String {
    match &source.domain {
        Some(d) => format!("{EXTENSIONS}/{}/{d}/{}.atto.inc", source.layer, source.name),
        None => format!("{EXTENSIONS}/{}/{}.atto.inc", source.layer, source.name),
    }
}

/// Resolves a validated relative path under `root`, refusing any existing
/// symlink on the way. `root` itself must already be canonical.
pub fn local_path(root: &Path, rel: &str) -> Result<PathBuf> {
    let relative = Path::new(rel);
    if rel.is_empty()
        || relative
            .components()
            .any(|c| !matches!(c, Component::Normal(_)))
    {
        return fail(format!(
            "shared library path must be a local path without symlinks: {rel}"
        ));
    }
    let mut current = root.to_path_buf();
    for component in relative.components() {
        current.push(component);
        if let Ok(meta) = fs::symlink_metadata(&current) {
            if meta.file_type().is_symlink() {
                return fail(format!(
                    "shared library path must be a local path without symlinks: {rel}"
                ));
            }
        }
    }
    Ok(current)
}

fn read(path: &Path, rel: &str) -> Result<Vec<u8>> {
    fs::read(path).map_err(|e| Error(format!("{rel}: {e}")))
}

fn source_bytes(rel: &str, contents: Vec<u8>) -> Result<Vec<u8>> {
    let text = match std::str::from_utf8(&contents) {
        Ok(t) => t,
        Err(_) => return fail(format!("expected UTF-8 source with LF newlines: {rel}")),
    };
    if text.starts_with('\u{feff}')
        || text.contains('\r')
        || text.contains('\0')
        || !text.ends_with('\n')
    {
        return fail(format!("expected UTF-8 source with LF newlines: {rel}"));
    }
    Ok(contents)
}

// ---------------------------------------------------------------- git

fn git(repository: &Path, args: &[&str]) -> Result<Vec<u8>> {
    let output = Command::new("git")
        .env("GIT_NO_REPLACE_OBJECTS", "1")
        .arg("-C")
        .arg(repository)
        .args(args)
        .output()
        .map_err(|e| Error(format!("git: {e}")))?;
    if !output.status.success() {
        return fail(format!(
            "git {} failed: {}",
            args.join(" "),
            String::from_utf8_lossy(&output.stderr).trim()
        ));
    }
    Ok(output.stdout)
}

fn git_line(repository: &Path, args: &[&str]) -> Result<String> {
    Ok(String::from_utf8_lossy(&git(repository, args)?)
        .trim()
        .to_string())
}

fn is_git_hash(s: &str) -> bool {
    s.len() == 40
        && s.bytes()
            .all(|b| b.is_ascii_digit() || (b'a'..=b'f').contains(&b))
}

/// Reads many blobs with one `git cat-file --batch`, in the order asked for.
/// Starting one process per file made a sync of some 190 units take minutes
/// on a busy machine.
fn git_blobs(repository: &Path, oids: &[&str]) -> Result<Vec<Vec<u8>>> {
    if oids.is_empty() {
        return Ok(Vec::new());
    }
    let mut child = Command::new("git")
        .env("GIT_NO_REPLACE_OBJECTS", "1")
        .arg("-C")
        .arg(repository)
        .args(["cat-file", "--batch"])
        .stdin(Stdio::piped())
        .stdout(Stdio::piped())
        .stderr(Stdio::piped())
        .spawn()
        .map_err(|e| Error(format!("git: {e}")))?;
    let mut stdin = child.stdin.take().expect("piped stdin");
    let mut request = oids.join("\n");
    request.push('\n');
    // Git answers while it reads, so the request needs its own thread: with
    // both pipes full, writing everything first would wait forever.
    let writer = std::thread::spawn(move || stdin.write_all(request.as_bytes()));
    let output = child
        .wait_with_output()
        .map_err(|e| Error(format!("git: {e}")))?;
    let written = writer.join().expect("git request writer");
    if !output.status.success() {
        return fail(format!(
            "git cat-file --batch failed: {}",
            String::from_utf8_lossy(&output.stderr).trim()
        ));
    }
    written.map_err(|e| Error(format!("git cat-file --batch: {e}")))?;
    let mut rest = output.stdout.as_slice();
    let mut blobs = Vec::with_capacity(oids.len());
    for oid in oids {
        let (blob, tail) = batch_blob(rest, oid)
            .ok_or_else(|| Error(format!("git cat-file --batch: cannot read blob {oid}")))?;
        blobs.push(blob.to_vec());
        rest = tail;
    }
    if !rest.is_empty() {
        return fail("git cat-file --batch: unexpected output");
    }
    Ok(blobs)
}

/// Splits `<oid> blob <size>\n<contents>\n` from the front of a batch answer.
fn batch_blob<'a>(answer: &'a [u8], oid: &str) -> Option<(&'a [u8], &'a [u8])> {
    let line = answer.iter().position(|b| *b == b'\n')?;
    let header = std::str::from_utf8(&answer[..line]).ok()?;
    let size: usize = header
        .strip_prefix(oid)?
        .strip_prefix(" blob ")?
        .parse()
        .ok()?;
    let body = &answer[line + 1..];
    (body.get(size) == Some(&b'\n')).then(|| (&body[..size], &body[size + 1..]))
}

/// The selected sources at the pinned commit. Only regular, non-executable
/// blobs count; the working copy of the upstream checkout is never consulted.
fn read_upstream_sources(
    upstream: &Path,
    commit: &str,
    selected: &BTreeSet<&str>,
) -> Result<BTreeMap<String, Vec<u8>>> {
    let tree = git(upstream, &["ls-tree", "-r", "-z", commit, "--", "stdlib"])?;
    let mut paths = Vec::new();
    let mut oids = Vec::new();
    for entry in tree.split(|b| *b == 0) {
        let Ok(entry) = std::str::from_utf8(entry) else {
            continue;
        };
        let Some((meta, path)) = entry.split_once('\t') else {
            continue;
        };
        if let (Some(oid), true) = (meta.strip_prefix("100644 blob "), selected.contains(path)) {
            paths.push(path.to_string());
            oids.push(oid);
        }
    }
    Ok(paths.into_iter().zip(git_blobs(upstream, &oids)?).collect())
}

fn not_a_source<T>(source: &str) -> Result<T> {
    fail(format!(
        "upstream library source must be a regular non-executable Git blob: {source}"
    ))
}

/// Reads a regular, non-executable blob from the pinned commit; the working
/// copy of the upstream checkout is never consulted.
fn read_upstream_source(upstream: &Path, commit: &str, source: &str) -> Result<Vec<u8>> {
    let entry = git(upstream, &["ls-tree", "-z", commit, "--", source])?;
    let entry = entry.strip_suffix(b"\0").unwrap_or(&entry);
    let tab = entry.iter().position(|b| *b == b'\t');
    let ok = tab.and_then(|t| {
        let fields: Vec<&[u8]> = entry[..t].split(|b| *b == b' ').collect();
        (fields.len() == 3
            && fields[0] == b"100644"
            && fields[1] == b"blob"
            && &entry[t + 1..] == source.as_bytes())
        .then(|| String::from_utf8_lossy(fields[2]).to_string())
    });
    match ok {
        Some(blob) => git(upstream, &["cat-file", "blob", &blob]),
        None => not_a_source(source),
    }
}

// ---------------------------------------------------------------- lock JSON

/// serde_json keeps the last of duplicate keys; a lock must not have any.
struct Strict(Value);

impl<'de> Deserialize<'de> for Strict {
    fn deserialize<D: Deserializer<'de>>(d: D) -> std::result::Result<Self, D::Error> {
        d.deserialize_any(StrictVisitor).map(Strict)
    }
}

struct StrictVisitor;

impl<'de> Visitor<'de> for StrictVisitor {
    type Value = Value;
    fn expecting(&self, f: &mut fmt::Formatter<'_>) -> fmt::Result {
        f.write_str("JSON")
    }
    fn visit_bool<E>(self, v: bool) -> std::result::Result<Value, E> {
        Ok(Value::Bool(v))
    }
    fn visit_i64<E>(self, v: i64) -> std::result::Result<Value, E> {
        Ok(Value::from(v))
    }
    fn visit_u64<E>(self, v: u64) -> std::result::Result<Value, E> {
        Ok(Value::from(v))
    }
    fn visit_f64<E>(self, v: f64) -> std::result::Result<Value, E> {
        Ok(serde_json::Number::from_f64(v)
            .map(Value::Number)
            .unwrap_or(Value::Null))
    }
    fn visit_str<E>(self, v: &str) -> std::result::Result<Value, E> {
        Ok(Value::String(v.to_string()))
    }
    fn visit_unit<E>(self) -> std::result::Result<Value, E> {
        Ok(Value::Null)
    }
    fn visit_seq<A: SeqAccess<'de>>(self, mut seq: A) -> std::result::Result<Value, A::Error> {
        let mut items = Vec::new();
        while let Some(Strict(v)) = seq.next_element()? {
            items.push(v);
        }
        Ok(Value::Array(items))
    }
    fn visit_map<A: MapAccess<'de>>(self, mut map: A) -> std::result::Result<Value, A::Error> {
        let mut object = Map::new();
        while let Some(key) = map.next_key::<String>()? {
            if object.contains_key(&key) {
                return Err(de::Error::custom(format!("duplicate lock field: {key}")));
            }
            let Strict(value) = map.next_value()?;
            object.insert(key, value);
        }
        Ok(Value::Object(object))
    }
}

pub fn parse_strict_json(bytes: &[u8]) -> Result<Value> {
    serde_json::from_slice::<Strict>(bytes)
        .map(|s| s.0)
        .map_err(|e| Error(format!("invalid shared stdlib lock: {e}")))
}

/// Same bytes as Python's `json.dumps(value, indent=2) + "\n"`.
pub fn render_lock(value: &Value) -> String {
    let pretty = serde_json::to_string_pretty(value).expect("lock serializes");
    let mut out = String::with_capacity(pretty.len() + 1);
    for c in pretty.chars() {
        if c.is_ascii() {
            out.push(c);
        } else {
            let mut units = [0u16; 2];
            for u in c.encode_utf16(&mut units) {
                out.push_str(&format!("\\u{u:04x}"));
            }
        }
    }
    out.push('\n');
    out
}

fn load_lock(bytes: &[u8]) -> Result<Map<String, Value>> {
    let lock = parse_strict_json(bytes)?;
    let Value::Object(lock) = lock else {
        return fail("invalid shared stdlib lock");
    };
    let keys: BTreeSet<&str> = lock.keys().map(String::as_str).collect();
    if keys != BTreeSet::from(["version", "upstream", "units"]) {
        return fail("invalid shared stdlib lock");
    }
    let version_ok = matches!(&lock["version"], Value::Number(n) if n.as_u64() == Some(1));
    let units_ok = matches!(&lock["units"], Value::Array(u) if !u.is_empty());
    if !version_ok || !units_ok {
        return fail("expected a nonempty version 1 shared stdlib lock");
    }
    Ok(lock)
}

#[derive(Debug, Clone, PartialEq, Eq)]
pub struct Pin {
    pub commit: String,
    pub tree: String,
}

fn upstream_pin(
    lock: &Map<String, Value>,
    upstream: Option<&Path>,
    revision: Option<&str>,
) -> Result<Pin> {
    if let Some(revision) = revision {
        let upstream = upstream.ok_or_else(|| Error("sync requires --upstream".into()))?;
        let commit = git_line(
            upstream,
            &[
                "rev-parse",
                "--verify",
                "--end-of-options",
                &format!("{revision}^{{commit}}"),
            ],
        )?;
        let tree = git_line(
            upstream,
            &["rev-parse", "--verify", &format!("{commit}^{{tree}}")],
        )?;
        return Ok(Pin { commit, tree });
    }
    let pin = match &lock["upstream"] {
        Value::Object(o)
            if o.len() == 2
                && o.get("commit")
                    .and_then(Value::as_str)
                    .is_some_and(is_git_hash)
                && o.get("tree")
                    .and_then(Value::as_str)
                    .is_some_and(is_git_hash) =>
        {
            Pin {
                commit: o["commit"].as_str().unwrap().into(),
                tree: o["tree"].as_str().unwrap().into(),
            }
        }
        _ => return fail("shared stdlib requires full upstream commit and tree hashes"),
    };
    if let Some(upstream) = upstream {
        let commit = git_line(
            upstream,
            &[
                "rev-parse",
                "--verify",
                &format!("{}^{{commit}}", pin.commit),
            ],
        )?;
        if commit != pin.commit {
            return fail("shared stdlib pin must identify a commit");
        }
        let tree = git_line(
            upstream,
            &["rev-parse", "--verify", &format!("{commit}^{{tree}}")],
        )?;
        if tree != pin.tree {
            return fail("shared stdlib upstream tree differs from the lock");
        }
    }
    Ok(pin)
}

// ---------------------------------------------------------------- sync / check

#[derive(Debug, Clone, PartialEq, Eq)]
pub enum Mode {
    /// Verify lock, vendored upstream copies and compiler sources. With an
    /// upstream checkout, also compare against the pinned commit.
    Check,
    /// Copy from this upstream revision and rewrite the lock.
    Sync(String),
}

#[derive(Debug, Clone)]
pub struct UnitRecord {
    pub source: String,
    pub layer: String,
    pub output: String,
    pub variant: bool,
    pub source_bytes: Vec<u8>,
    pub extension_bytes: Option<Vec<u8>>,
    pub record: Map<String, Value>,
}

#[derive(Debug, Clone)]
pub struct Report {
    pub pin: Pin,
    pub units: Vec<UnitRecord>,
}

impl Report {
    pub fn summary(&self) -> String {
        let mut s = format!(
            "ATTO_SHARED_STDLIB upstream_commit={} upstream_tree={}\n",
            self.pin.commit, self.pin.tree
        );
        for u in &self.units {
            s.push_str(&format!(
                "{} source_sha256={} output_sha256={}\n",
                u.output,
                u.record["source_sha256"].as_str().unwrap_or_default(),
                u.record["output_sha256"].as_str().unwrap_or_default()
            ));
        }
        s
    }
}

fn compose(
    read_input: &impl Fn(&str) -> Result<Vec<u8>>,
    unit: &Map<String, Value>,
    source: &str,
    parsed: &SourcePath,
    canonical: &[u8],
) -> Result<(Vec<u8>, Option<Vec<u8>>)> {
    let Some(ext) = unit.get("extension") else {
        return Ok((canonical.to_vec(), None));
    };
    let Some(ext) = ext.as_str() else {
        return fail(format!("{source}: extension must be a path"));
    };
    if ext != extension_path(parsed) {
        return fail(format!("invalid extension path for {source}: {ext}"));
    }
    let mut tail = b"\n".to_vec();
    tail.extend_from_slice(MODULE_END);
    if !canonical.ends_with(&tail) {
        return fail(format!(
            "{source}: module extension requires a final standalone end"
        ));
    }
    let extension = source_bytes(ext, read_input(ext)?)?;
    let mut out = canonical[..canonical.len() - MODULE_END.len()].to_vec();
    out.extend_from_slice(&extension);
    out.extend_from_slice(MODULE_END);
    Ok((out, Some(extension)))
}

/// Runs `check` or `sync` for one compiler checkout. Nothing is written
/// unless every unit validates.
pub fn process(compiler: &Path, upstream: Option<&Path>, mode: &Mode) -> Result<Report> {
    let root = compiler
        .canonicalize()
        .map_err(|e| Error(format!("{}: {e}", compiler.display())))?;
    let read_input = |path: &str| read(&local_path(&root, path)?, path);
    let lock = load_lock(&read_input(LOCK)?)?;
    let prepared = prepare(&lock, upstream, mode, &read_input)?;
    if matches!(mode, Mode::Check) {
        return verify(lock, prepared, &read_input);
    }
    let files = prepared
        .files
        .into_iter()
        .map(|(relative, contents)| Ok((local_path(&root, &relative)?, contents)))
        .collect::<Result<Vec<_>>>()?;
    for (path, contents) in files {
        if let Some(parent) = path.parent() {
            fs::create_dir_all(parent).map_err(|e| Error(format!("{}: {e}", parent.display())))?;
        }
        fs::write(&path, contents).map_err(|e| Error(format!("{}: {e}", path.display())))?;
    }
    fs::write(local_path(&root, LOCK)?, render_lock(&prepared.lock))
        .map_err(|e| Error(format!("{LOCK}: {e}")))?;
    Ok(prepared.report)
}

struct Prepared {
    report: Report,
    lock: Value,
    files: Vec<(String, Vec<u8>)>,
}

fn prepare(
    lock: &Map<String, Value>,
    upstream: Option<&Path>,
    mode: &Mode,
    read_input: &impl Fn(&str) -> Result<Vec<u8>>,
) -> Result<Prepared> {
    let revision = match mode {
        Mode::Sync(r) => Some(r.as_str()),
        Mode::Check => None,
    };
    let pin = upstream_pin(lock, upstream, revision)?;
    let upstream_sources = match upstream {
        Some(up) => {
            let units = lock["units"].as_array().unwrap();
            let selected = units.iter().filter_map(|unit| unit["source"].as_str());
            Some(read_upstream_sources(up, &pin.commit, &selected.collect())?)
        }
        None => None,
    };
    let mut files = Vec::new();
    let mut units = Vec::new();
    let mut sources = BTreeSet::new();
    let mut outputs = BTreeSet::new();
    for unit in lock["units"].as_array().unwrap() {
        let Value::Object(unit) = unit else {
            return fail("invalid shared stdlib unit");
        };
        if !unit.contains_key("source") || !unit.contains_key("output") {
            return fail("invalid shared stdlib unit");
        }
        if unit.keys().any(|k| !UNIT_FIELDS.contains(&k.as_str())) {
            return fail("unknown shared stdlib unit field");
        }
        let source = unit["source"].as_str().unwrap_or_default().to_string();
        let Some(parsed) = parse_source(&source) else {
            return fail(format!("invalid upstream source path: {}", unit["source"]));
        };
        if !sources.insert(source.clone()) {
            return fail(format!("duplicate canonical module: {source}"));
        }
        let output = unit["output"].as_str().unwrap_or_default().to_string();
        if !valid_output(&source, &output) || !outputs.insert(output.clone()) {
            return fail(format!(
                "invalid or duplicate compiler source path: {}",
                unit["output"]
            ));
        }
        let copy_rel = format!("{UPSTREAM_COPIES}/{source}");
        let original = match (&upstream_sources, mode) {
            (Some(sources), _) => match sources.get(&source) {
                Some(contents) => contents.clone(),
                None => return not_a_source(&source),
            },
            (None, Mode::Check) => read_input(&copy_rel)?,
            (None, Mode::Sync(_)) => unreachable!("sync requires upstream"),
        };
        let canonical = source_bytes(&source, original)?;
        let mut record = Map::new();
        record.insert("source".into(), source.clone().into());
        record.insert("output".into(), output.clone().into());
        record.insert("source_sha256".into(), sha256(&canonical).into());
        let (effective, extension, variant) = if let Some(wrap) = unit.get("module_wrap") {
            if wrap != &Value::Bool(true)
                || unit.contains_key("extension")
                || unit.contains_key("variant_reason")
            {
                return fail(format!(
                    "{source}: module_wrap requires true and a whole shared source"
                ));
            }
            let mut effective = format!("define module {} as\n", parsed.name).into_bytes();
            effective.extend_from_slice(&canonical);
            effective.extend_from_slice(MODULE_END);
            record.insert("module_wrap".into(), Value::Bool(true));
            (effective, None, false)
        } else if let Some(reason) = unit.get("variant_reason") {
            let valid = reason.as_str().is_some_and(|r| !r.trim().is_empty());
            if !valid || unit.contains_key("extension") {
                return fail(format!(
                    "{source}: a local variant needs a reason and has no extension"
                ));
            }
            record.insert("variant_reason".into(), reason.clone());
            (source_bytes(&output, read_input(&output)?)?, None, true)
        } else {
            let (effective, extension) = compose(read_input, unit, &source, &parsed, &canonical)?;
            if let Some(ext) = &extension {
                record.insert("extension".into(), unit["extension"].clone());
                record.insert("extension_sha256".into(), sha256(ext).into());
            }
            (effective, extension, false)
        };
        record.insert("output_sha256".into(), sha256(&effective).into());
        files.push((copy_rel, canonical.clone()));
        files.push((output.clone(), effective));
        units.push(UnitRecord {
            source,
            layer: parsed.layer,
            output,
            variant,
            source_bytes: canonical,
            extension_bytes: extension,
            record,
        });
    }

    let mut expected = Map::new();
    expected.insert("version".into(), 1.into());
    let mut pin_json = Map::new();
    pin_json.insert("commit".into(), pin.commit.clone().into());
    pin_json.insert("tree".into(), pin.tree.clone().into());
    expected.insert("upstream".into(), Value::Object(pin_json));
    expected.insert(
        "units".into(),
        Value::Array(
            units
                .iter()
                .map(|u| Value::Object(u.record.clone()))
                .collect(),
        ),
    );

    Ok(Prepared {
        report: Report { pin, units },
        lock: Value::Object(expected),
        files,
    })
}

fn verify(
    lock: Map<String, Value>,
    prepared: Prepared,
    read_input: &impl Fn(&str) -> Result<Vec<u8>>,
) -> Result<Report> {
    if Value::Object(lock) != prepared.lock {
        return fail("shared stdlib lock does not match its inputs");
    }
    for (path, contents) in prepared.files {
        if read_input(&path)? != contents {
            return fail(format!("shared library source is out of date: {path}"));
        }
    }
    Ok(prepared.report)
}

// ---------------------------------------------------------------- ratio

/// Lines that carry code or declarations: non-blank and not a `//` comment.
pub fn code_lines(contents: &[u8]) -> usize {
    String::from_utf8_lossy(contents)
        .lines()
        .map(str::trim)
        .filter(|l| !l.is_empty() && !l.starts_with("//"))
        .count()
}

/// True for a program that tests the library and is not part of it: a file in
/// a test folder, or a `guest_*` file. Some of these sit next to the unit
/// they test, because compilers refuse `../` imports. `path` is relative to
/// the compiler checkout, with `/` separators.
pub(crate) fn is_test_program(path: &str) -> bool {
    let (folders, name) = path.rsplit_once('/').unwrap_or(("", path));
    name.starts_with("guest_")
        || folders
            .split('/')
            .any(|part| matches!(part, "tests" | "fixtures" | "testdata"))
}

#[derive(Debug, Clone, Default)]
pub struct Ratio {
    pub shared_lines: usize,
    pub local_lines: usize,
    pub shared_units: usize,
    pub variant_units: usize,
    /// Test programs in the library roots. Their lines are not counted.
    pub test_programs: usize,
    pub shared_by_layer: BTreeMap<String, usize>,
    /// Backend-local library files with their code-line counts, largest first.
    pub local_files: Vec<(String, usize)>,
}

impl Ratio {
    pub fn ratio(&self) -> f64 {
        let total = self.shared_lines + self.local_lines;
        if total == 0 {
            0.0
        } else {
            self.shared_lines as f64 / total as f64
        }
    }
}

fn walk(dir: &Path, out: &mut Vec<PathBuf>) -> Result<()> {
    let Ok(entries) = fs::read_dir(dir) else {
        return Ok(());
    };
    for entry in entries {
        let entry = entry.map_err(|e| Error(e.to_string()))?;
        let kind = entry.file_type().map_err(|e| Error(e.to_string()))?;
        let path = entry.path();
        if kind.is_dir() {
            walk(&path, out)?;
        } else if kind.is_file() && path.extension().is_some_and(|x| x == "atto" || x == "ores") {
            out.push(path);
        }
    }
    Ok(())
}

/// Shared-source ratio for a compiler checkout: code lines that come
/// verbatim from pinned shared units, over all code lines in the compiler's
/// library roots. Test programs in those roots are not library code. Variants and extension bodies count as
/// backend-local. The lock is verified offline first; a stale checkout has
/// no ratio.
pub fn ratio(compiler: &Path) -> Result<Ratio> {
    let root = compiler
        .canonicalize()
        .map_err(|e| Error(format!("{}: {e}", compiler.display())))?;
    let mut r = Ratio::default();
    let mut accounted = BTreeSet::new();
    if local_path(&root, LOCK)?.exists() {
        let report = process(&root, None, &Mode::Check)?;
        for u in report.units {
            accounted.insert(root.join(&u.output));
            if u.variant {
                r.variant_units += 1;
                let lines = code_lines(&fs::read(root.join(&u.output)).unwrap_or_default());
                r.local_lines += lines;
                r.local_files.push((u.output, lines));
                continue;
            }
            let lines = code_lines(&u.source_bytes);
            r.shared_units += 1;
            r.shared_lines += lines;
            *r.shared_by_layer.entry(u.layer).or_default() += lines;
            if let Some(ext) = u.extension_bytes {
                let lines = code_lines(&ext);
                r.local_lines += lines;
                r.local_files
                    .push((format!("{} (extension)", u.output), lines));
            }
            if u.record.contains_key("module_wrap") {
                r.local_lines += 2;
                r.local_files.push((format!("{} (wrapper)", u.output), 2));
            }
        }
    }
    let mut files = Vec::new();
    for tree in LIBRARY_ROOTS {
        walk(&root.join(tree), &mut files)?;
    }
    for path in files {
        if accounted.contains(&path) {
            continue;
        }
        let rel = path
            .strip_prefix(&root)
            .unwrap_or(&path)
            .to_string_lossy()
            .replace('\\', "/");
        if is_test_program(&rel) {
            r.test_programs += 1;
            continue;
        }
        let lines =
            code_lines(&fs::read(&path).map_err(|e| Error(format!("{}: {e}", path.display())))?);
        r.local_lines += lines;
        r.local_files.push((rel, lines));
    }
    r.local_files
        .sort_by(|a, b| b.1.cmp(&a.1).then(a.0.cmp(&b.0)));
    Ok(r)
}

#[cfg(test)]
mod tests {
    use super::batch_blob;

    #[test]
    fn batch_answers_are_split_by_size() {
        // Contents may look like the next header, and may be empty.
        let answer = b"aa blob 10\nbb blob 1\n\nbb blob 0\n\ncc missing\n";
        let (first, rest) = batch_blob(answer, "aa").unwrap();
        assert_eq!(first, b"bb blob 1\n");
        let (second, rest) = batch_blob(rest, "bb").unwrap();
        assert_eq!(second, b"");
        assert!(batch_blob(rest, "cc").is_none());
        assert!(batch_blob(b"aa blob 4\nabc\n", "aa").is_none());
        assert!(batch_blob(b"aa tree 1\nx\n", "aa").is_none());
        assert!(batch_blob(answer, "bb").is_none());
    }
}
