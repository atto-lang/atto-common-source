use std::collections::BTreeMap;
use std::fs;
use std::io::{self, Write};
use std::path::{Path, PathBuf};
use std::process::Command;

use crate::{fail, Result};

pub fn git(root: &Path, args: &[&str]) -> Result<Vec<u8>> {
    let output = Command::new("git")
        .env("GIT_NO_REPLACE_OBJECTS", "1")
        .arg("-C")
        .arg(root)
        .args(args)
        .output()?;
    if !output.status.success() {
        return fail(format!(
            "git {}: {}",
            args[0],
            String::from_utf8_lossy(&output.stderr).trim()
        ));
    }
    return Ok(output.stdout);
}

pub fn resolve(root: &Path, revision: &str, kind: &str) -> Result<String> {
    let id = git(
        root,
        &[
            "rev-parse",
            "--verify",
            "--end-of-options",
            &format!("{revision}^{{{kind}}}"),
        ],
    )?;
    let id = String::from_utf8(id)?.trim().to_owned();
    if !git_hash(&id) {
        return fail(format!("expected a full SHA-1 {kind} ID"));
    }
    return Ok(id);
}

pub fn git_hash(id: &str) -> bool {
    return id.len() == 40
        && id
            .bytes()
            .all(|byte| byte.is_ascii_digit() || (b'a'..=b'f').contains(&byte));
}

pub struct Entry {
    pub mode: String,
    pub oid: String,
    pub size: Option<u64>,
}

pub fn tree(root: &Path, revision: &str, paths: &[&str]) -> Result<BTreeMap<String, Entry>> {
    let mut args = vec![
        "--literal-pathspecs",
        "ls-tree",
        "-r",
        "-l",
        "-z",
        revision,
        "--",
    ];
    args.extend_from_slice(paths);
    let output = String::from_utf8(git(root, &args)?)?;
    let mut entries = BTreeMap::new();
    for line in output.split_terminator('\0') {
        let (header, path) = line.split_once('\t').ok_or("invalid Git tree entry")?;
        let fields: Vec<_> = header.split_whitespace().collect();
        let [mode, _, oid, size] = fields.as_slice() else {
            return fail("invalid Git tree metadata");
        };
        let size = if *size == "-" {
            None
        } else {
            Some(size.parse()?)
        };
        entries.insert(
            path.to_owned(),
            Entry {
                mode: mode.to_string(),
                oid: oid.to_string(),
                size,
            },
        );
    }
    return Ok(entries);
}

pub fn blob(root: &Path, path: &str, entry: Option<&Entry>) -> Result<Vec<u8>> {
    let entry = entry.ok_or_else(|| format!("missing tracked file: {path}"))?;
    if entry.mode != "100644" {
        return fail(format!(
            "expected a regular non-executable Git blob: {path}"
        ));
    }
    return git(root, &["cat-file", "blob", &entry.oid]);
}

pub fn local_path(root: &Path, relative: &str) -> Result<PathBuf> {
    let mut path = root.to_path_buf();
    for component in Path::new(relative).components() {
        let std::path::Component::Normal(name) = component else {
            return fail(format!("expected a relative path: {relative}"));
        };
        path.push(name);
        match fs::symlink_metadata(&path) {
            Ok(metadata) if metadata.file_type().is_symlink() => {
                return fail(format!(
                    "shared library path must not use symlinks: {relative}"
                ));
            }
            Ok(_) => {}
            Err(error) if error.kind() == io::ErrorKind::NotFound => {}
            Err(error) => return Err(error.into()),
        }
    }
    return Ok(path);
}

pub fn replace(path: &Path, bytes: &[u8]) -> Result<()> {
    let parent = path.parent().ok_or("expected a parent directory")?;
    fs::create_dir_all(parent)?;
    let mut temporary = tempfile::NamedTempFile::new_in(parent)?;
    temporary.write_all(bytes)?;
    temporary.persist(path)?;
    return Ok(());
}
