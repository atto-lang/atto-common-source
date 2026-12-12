mod coverage;
mod storage;

use std::collections::BTreeSet;
use std::error::Error;
use std::fs;
use std::path::{Path, PathBuf};
use std::process::ExitCode;

use clap::{Parser, Subcommand};
use serde::{Deserialize, Deserializer, Serialize};
use sha2::{Digest, Sha256};

use crate::storage::{blob, git_hash, local_path, replace, resolve, tree};

const LOCK: &str = "vendor/atto-stdlib/lock.json";
const VENDOR: &str = "vendor/atto-stdlib";
const MODULE_END: &[u8] = b"end\n";

type Result<T> = std::result::Result<T, Box<dyn Error>>;
type ReadFile<'a> = dyn Fn(&str) -> Result<Vec<u8>> + 'a;

fn fail<T>(message: impl Into<String>) -> Result<T> {
    return Err(message.into().into());
}

#[derive(Parser)]
#[command(about = "Sync, check or audit pinned Atto standard-library source")]
struct Cli {
    #[arg(long, default_value = ".")]
    compiler: PathBuf,
    #[command(subcommand)]
    action: Action,
}

#[derive(Subcommand)]
enum Action {
    /// Materialize selected units from an upstream commit.
    Sync {
        #[arg(long)]
        upstream: PathBuf,
        #[arg(long)]
        revision: String,
    },
    /// Validate working files offline or against their pinned Git commit.
    Check {
        #[arg(long)]
        upstream: Option<PathBuf>,
    },
    /// Measure ownership from a committed compiler inventory and verified upstream.
    Audit(coverage::Audit),
}

#[derive(Clone, Debug, Deserialize, Eq, PartialEq, Serialize)]
#[serde(deny_unknown_fields)]
struct Pin {
    commit: String,
    tree: String,
}

impl Pin {
    fn resolve(root: &Path, revision: &str) -> Result<Self> {
        let commit = resolve(root, revision, "commit")?;
        let tree = resolve(root, &commit, "tree")?;
        return Ok(Self { commit, tree });
    }
}

#[derive(Debug, Deserialize, Eq, PartialEq, Serialize)]
#[serde(deny_unknown_fields)]
struct Lock {
    version: u8,
    #[serde(deserialize_with = "Option::deserialize")]
    upstream: Option<Pin>,
    units: Vec<Unit>,
}

// Missing fields are valid in a sync request. Explicit null is ambiguous.
fn string_if_present<'de, D: Deserializer<'de>>(
    deserializer: D,
) -> std::result::Result<Option<String>, D::Error> {
    return String::deserialize(deserializer).map(Some);
}

#[derive(Clone, Debug, Deserialize, Eq, PartialEq, Serialize)]
#[serde(deny_unknown_fields)]
struct Unit {
    source: String,
    output: String,
    #[serde(
        default,
        deserialize_with = "string_if_present",
        skip_serializing_if = "Option::is_none"
    )]
    source_sha256: Option<String>,
    #[serde(
        default,
        deserialize_with = "string_if_present",
        skip_serializing_if = "Option::is_none"
    )]
    extension: Option<String>,
    #[serde(
        default,
        deserialize_with = "string_if_present",
        skip_serializing_if = "Option::is_none"
    )]
    extension_sha256: Option<String>,
    #[serde(
        default,
        deserialize_with = "string_if_present",
        skip_serializing_if = "Option::is_none"
    )]
    variant_reason: Option<String>,
    #[serde(
        default,
        deserialize_with = "string_if_present",
        skip_serializing_if = "Option::is_none"
    )]
    output_sha256: Option<String>,
}

struct Materialized {
    unit: Unit,
    canonical: Vec<u8>,
    output: Vec<u8>,
}

fn source_parts(path: &str) -> Option<(&str, &str)> {
    let (layer, file) = path.strip_prefix("stdlib/")?.split_once('/')?;
    let name = file.strip_suffix(".atto")?;
    let mut letters = name.bytes();
    if !matches!(layer, "core" | "alloc" | "std")
        || name.len() > 64
        || !letters.next()?.is_ascii_lowercase()
        || !letters.all(|b| b.is_ascii_lowercase() || b.is_ascii_digit() || b == b'_')
    {
        return None;
    }
    return Some((layer, name));
}

fn source_bytes(path: &str, bytes: Vec<u8>) -> Result<Vec<u8>> {
    let text = std::str::from_utf8(&bytes)?;
    if text.starts_with('\u{feff}') || text.contains(['\r', '\0']) || !text.ends_with('\n') {
        return fail(format!("expected UTF-8 source with LF newlines: {path}"));
    }
    return Ok(bytes);
}

fn digest(bytes: &[u8]) -> String {
    return format!("{:x}", Sha256::digest(bytes));
}

fn upstream_copy(source: &str) -> String {
    return format!("{VENDOR}/upstream/{source}");
}

fn verify_pin(lock: &Lock, upstream: Option<&Path>) -> Result<Pin> {
    let pin = lock
        .upstream
        .clone()
        .ok_or("missing shared stdlib upstream pin")?;
    if !git_hash(&pin.commit) || !git_hash(&pin.tree) {
        return fail("shared stdlib requires full upstream commit and tree hashes");
    }
    if let Some(upstream) = upstream {
        if Pin::resolve(upstream, &pin.commit)? != pin {
            return fail("shared stdlib upstream tree differs from the lock");
        }
    }
    return Ok(pin);
}

fn materialize(
    lock: &Lock,
    pin: &Pin,
    upstream: Option<&Path>,
    read: &ReadFile<'_>,
) -> Result<Vec<Materialized>> {
    if lock.version != 1 || lock.units.is_empty() {
        return fail("expected a nonempty version 1 shared stdlib lock");
    }

    let mut sources = BTreeSet::new();
    let mut files = Vec::new();
    for unit in &lock.units {
        let (layer, name) = source_parts(&unit.source)
            .ok_or_else(|| format!("invalid upstream source path: {}", unit.source))?;
        if !sources.insert(&unit.source) {
            return fail(format!("duplicate canonical module: {}", unit.source));
        }
        if unit.output != unit.source && unit.output != format!("library/{layer}/{name}.atto") {
            return fail(format!("invalid compiler source path: {}", unit.output));
        }
        let bytes = match upstream {
            Some(upstream) => {
                let entries = tree(upstream, &pin.commit, &[&unit.source])?;
                blob(upstream, &unit.source, entries.get(&unit.source))?
            }
            None => read(&upstream_copy(&unit.source))?,
        };
        let canonical = source_bytes(&unit.source, bytes)?;
        let mut record = unit.clone();
        record.source_sha256 = Some(digest(&canonical));
        record.extension_sha256 = None;
        let output = match (&unit.variant_reason, &unit.extension) {
            (Some(reason), None) if !reason.trim().is_empty() => {
                source_bytes(&unit.output, read(&unit.output)?)?
            }
            (Some(_), _) => {
                return fail(format!(
                    "{}: a local variant needs a reason and has no extension",
                    unit.source
                ))
            }
            (None, Some(path)) => {
                if path != &format!("{VENDOR}/extensions/{layer}/{name}.atto.inc") {
                    return fail(format!("{}: invalid extension path: {path}", unit.source));
                }
                let module_body = canonical
                    .strip_suffix(MODULE_END)
                    .filter(|body| body.ends_with(b"\n"))
                    .ok_or("module extension requires a final standalone end")?;
                let extension = source_bytes(path, read(path)?)?;
                record.extension_sha256 = Some(digest(&extension));
                [module_body, &extension, MODULE_END].concat()
            }
            (None, None) => canonical.clone(),
        };
        record.output_sha256 = Some(digest(&output));
        files.push(Materialized {
            unit: record,
            canonical,
            output,
        });
    }
    return Ok(files);
}

fn verify_files(lock: &Lock, files: &[Materialized], read: &ReadFile<'_>) -> Result<()> {
    for (unit, file) in lock.units.iter().zip(files) {
        if unit != &file.unit {
            return fail(format!(
                "shared stdlib lock does not match its inputs: {}",
                unit.source
            ));
        }
        for (path, contents) in [
            (upstream_copy(&unit.source), &file.canonical),
            (unit.output.clone(), &file.output),
        ] {
            if read(&path)? != *contents {
                return fail(format!("shared library source is out of date: {path}"));
            }
        }
    }
    return Ok(());
}

fn print_pin(pin: &Pin, files: &[Materialized]) {
    println!(
        "ATTO_SHARED_STDLIB upstream_commit={} upstream_tree={}",
        pin.commit, pin.tree
    );
    for file in files {
        println!(
            "{} source_sha256={} output_sha256={}",
            file.unit.output,
            digest(&file.canonical),
            digest(&file.output)
        );
    }
}

fn run(cli: Cli) -> Result<()> {
    if let Action::Audit(options) = cli.action {
        return coverage::run(&cli.compiler, options);
    }
    let root = cli.compiler.canonicalize()?;
    let read = |path: &str| -> Result<Vec<u8>> {
        return Ok(fs::read(local_path(&root, path)?)?);
    };
    let lock: Lock = serde_json::from_slice(&read(LOCK)?)?;

    match cli.action {
        Action::Sync { upstream, revision } => {
            let pin = Pin::resolve(&upstream, &revision)?;
            let files = materialize(&lock, &pin, Some(&upstream), &read)?;
            let mut writes = Vec::new();
            for file in &files {
                writes.push((
                    local_path(&root, &upstream_copy(&file.unit.source))?,
                    &file.canonical,
                ));
                writes.push((local_path(&root, &file.unit.output)?, &file.output));
            }
            let expected = Lock {
                version: 1,
                upstream: Some(pin.clone()),
                units: files.iter().map(|file| file.unit.clone()).collect(),
            };
            let encoded = serde_json::to_string_pretty(&expected)? + "\n";
            for (path, contents) in writes {
                replace(&path, contents)?;
            }
            replace(&local_path(&root, LOCK)?, encoded.as_bytes())?;
            print_pin(&pin, &files);
        }
        Action::Check { upstream } => {
            let pin = verify_pin(&lock, upstream.as_deref())?;
            let files = materialize(&lock, &pin, upstream.as_deref(), &read)?;
            verify_files(&lock, &files, &read)?;
            print_pin(&pin, &files);
        }
        Action::Audit(_) => unreachable!(),
    }
    return Ok(());
}

fn main() -> ExitCode {
    if let Err(error) = run(Cli::parse()) {
        eprintln!("shared stdlib: {error}");
        return ExitCode::FAILURE;
    }
    return ExitCode::SUCCESS;
}
