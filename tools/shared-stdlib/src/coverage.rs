use std::collections::BTreeMap;
use std::path::{Path, PathBuf};

use clap::Args;

use crate::storage::{blob, git, resolve, tree};
use crate::{fail, materialize, print_pin, verify_files, verify_pin, Lock, Result, LOCK, VENDOR};

const ROOTS: [&str; 5] = ["stdlib", "library", "core", "alloc", VENDOR];
const LAYERS: [&str; 4] = ["core", "alloc", "std", "total"];

#[derive(Args)]
pub struct Audit {
    #[arg(long, default_value = "HEAD")]
    revision: String,
    #[arg(long)]
    upstream: Option<PathBuf>,
    /// Require that the source pin is reachable from this trusted upstream ref.
    #[arg(long, requires = "upstream")]
    upstream_ref: Option<String>,
    #[arg(long)]
    require_lock: bool,
    /// Apply a byte-share floor to each layer with audited sources.
    #[arg(long, value_parser = clap::value_parser!(u8).range(1..=100))]
    minimum: Option<u8>,
}

fn layer(path: &str) -> Option<&'static str> {
    let mut parts = path.split('/');
    let root = parts.next()?;
    let next = parts.next()?;
    let Some((_, suffix)) = path.rsplit_once('.') else {
        return None;
    };
    if !matches!(suffix, "atto" | "ores")
        || !ROOTS[..4].contains(&root)
        || path
            .split('/')
            .any(|part| matches!(part, "tests" | "fixtures" | "testdata" | "experimental"))
    {
        return None;
    }
    return Some(match (root, next) {
        ("core", _) | (_, "core" | "atto.core" | "ores.core") => "core",
        ("alloc", _) | (_, "alloc" | "atto.alloc" | "ores.alloc") => "alloc",
        _ => "std",
    });
}

#[derive(Default)]
struct Totals {
    files: u64,
    bytes: u64,
    shared_files: u64,
    shared_bytes: u64,
}

impl Totals {
    fn add(&mut self, size: u64, shared: u64) {
        self.files += 1;
        self.bytes += size;
        self.shared_files += u64::from(shared > 0);
        self.shared_bytes += shared;
    }
}

pub fn run(compiler: &Path, options: Audit) -> Result<()> {
    let commit = resolve(compiler, &options.revision, "commit")?;
    let tree_id = resolve(compiler, &commit, "tree")?;
    let entries = tree(compiler, &commit, &ROOTS)?;
    let read = |path: &str| blob(compiler, path, entries.get(path));
    let mut credited = BTreeMap::new();

    println!("ATTO_STDLIB_AUDIT compiler_commit={commit} compiler_tree={tree_id}");
    if entries.contains_key(LOCK) {
        let upstream = options
            .upstream
            .as_deref()
            .ok_or("a locked audit requires --upstream")?;
        let lock: Lock = serde_json::from_slice(&read(LOCK)?)?;
        let pin = verify_pin(&lock, Some(upstream))?;
        if let Some(reference) = options.upstream_ref {
            let trusted_tip = resolve(upstream, &reference, "commit")?;
            git(
                upstream,
                &["merge-base", "--is-ancestor", &pin.commit, &trusted_tip],
            )
            .map_err(|_| {
                format!(
                    "shared stdlib pin {} is outside trusted upstream ref {reference}",
                    pin.commit
                )
            })?;
        }
        let files = materialize(&lock, &pin, Some(upstream), &read)?;
        verify_files(&lock, &files, &read)?;
        for file in &files {
            if file.unit.variant_reason.is_none() {
                credited.insert(file.unit.output.clone(), file.canonical.len() as u64);
            }
        }
        print_pin(&pin, &files);
    } else if options.require_lock || options.minimum.is_some() {
        return fail("missing tracked shared stdlib lock");
    } else {
        println!("ATTO_SHARED_STDLIB no_production_lock");
    }

    let mut totals: BTreeMap<_, _> = LAYERS
        .into_iter()
        .map(|name| (name, Totals::default()))
        .collect();
    for (path, entry) in entries {
        let Some(layer) = layer(&path) else {
            continue;
        };
        if !matches!(entry.mode.as_str(), "100644" | "100755") {
            return fail(format!(
                "expected tracked library source to be a regular file: {path}"
            ));
        }
        let size = entry.size.ok_or("missing library source size")?;
        let shared = credited.get(&path).copied().unwrap_or(0);
        totals
            .get_mut(layer)
            .expect("known layer")
            .add(size, shared);
        totals
            .get_mut("total")
            .expect("total layer")
            .add(size, shared);
    }

    let mut below_floor = Vec::new();
    for name in LAYERS {
        let status = &totals[name];
        if status.bytes == 0 {
            println!(
                "{name} files={} shared_files=0 bytes=0 shared_bytes=0 share=n/a",
                status.files
            );
            continue;
        }
        let share = 100.0 * status.shared_bytes as f64 / status.bytes as f64;
        println!(
            "{name} files={} shared_files={} bytes={} shared_bytes={} share={share:.2}%",
            status.files, status.shared_files, status.bytes, status.shared_bytes
        );
        if let Some(minimum) = options.minimum {
            if u128::from(status.shared_bytes) * 100
                < u128::from(status.bytes) * u128::from(minimum)
            {
                below_floor.push(name);
            }
        }
    }
    if !below_floor.is_empty() {
        return fail(format!(
            "shared stdlib below {}% in {}",
            options.minimum.expect("floor set"),
            below_floor.join(", ")
        ));
    }
    return Ok(());
}
