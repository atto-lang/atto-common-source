use std::collections::BTreeMap;
use std::path::Path;

use crate::{
    fail, git, git_blobs, git_line, is_git_hash, is_test_program, load_lock, prepare, verify,
    Error, Mode, Result, LIBRARY_ROOTS, LOCK,
};

const LAYERS: [&str; 5] = ["core", "alloc", "std", "actor", "total"];

struct Entry<'a> {
    mode: &'a str,
    oid: &'a str,
    size: Option<u64>,
}

fn resolve(repository: &Path, revision: &str, kind: &str) -> Result<String> {
    let id = git_line(
        repository,
        &[
            "rev-parse",
            "--verify",
            "--end-of-options",
            &format!("{revision}^{{{kind}}}"),
        ],
    )?;
    if !is_git_hash(&id) {
        return fail(format!("expected a full Git {kind} ID"));
    }
    Ok(id)
}

fn tree_entries(output: &str) -> Result<BTreeMap<&str, Entry<'_>>> {
    let mut entries = BTreeMap::new();
    for line in output.split_terminator('\0') {
        let (header, path) = line
            .split_once('\t')
            .ok_or_else(|| Error("invalid Git tree entry".into()))?;
        let fields: Vec<_> = header.split_whitespace().collect();
        let [mode, _, oid, size] = fields.as_slice() else {
            return fail("invalid Git tree metadata");
        };
        let size = match *size {
            "-" => None,
            size => Some(
                size.parse()
                    .map_err(|_| Error("invalid Git blob size".into()))?,
            ),
        };
        entries.insert(path, Entry { mode, oid, size });
    }
    Ok(entries)
}

fn layer(path: &str) -> Option<&'static str> {
    let (root, relative) = path.split_once('/')?;
    let (_, suffix) = relative.rsplit_once('.')?;
    if !matches!(suffix, "atto" | "ores")
        || !LIBRARY_ROOTS.contains(&root)
        || is_test_program(path)
        || relative.split('/').any(|part| part == "experimental")
    {
        return None;
    }
    let unprefixed = relative.strip_prefix("policy/").unwrap_or(relative);
    let directory = unprefixed.split('/').next()?;
    Some(match (root, directory) {
        ("core", _) => "core",
        ("alloc", _) => "alloc",
        (_, "core" | "atto.core" | "ores.core") => "core",
        (_, "alloc" | "atto.alloc" | "ores.alloc") => "alloc",
        (_, "actor" | "atto.actor") => "actor",
        _ => "std",
    })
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

    fn describe(&self, name: &str) -> String {
        let share = if self.bytes == 0 {
            "n/a".to_owned()
        } else {
            format!(
                "{:.2}%",
                100.0 * self.shared_bytes as f64 / self.bytes as f64
            )
        };
        format!(
            "{name} files={} shared_files={} bytes={} shared_bytes={} share={share}\n",
            self.files, self.shared_files, self.bytes, self.shared_bytes
        )
    }

    fn below(&self, baseline: &Self) -> bool {
        u128::from(self.shared_bytes) * u128::from(baseline.bytes.max(1))
            < u128::from(baseline.shared_bytes) * u128::from(self.bytes.max(1))
    }
}

#[derive(Default)]
struct LayerTotals {
    all: Totals,
    atto: Totals,
}

pub struct Options<'a> {
    pub revision: &'a str,
    pub baseline: Option<&'a str>,
    pub upstream: Option<&'a Path>,
    pub upstream_ref: Option<&'a str>,
    pub require_lock: bool,
    pub minimum: Option<u8>,
}

type Coverage = BTreeMap<&'static str, LayerTotals>;

fn measure(
    compiler: &Path,
    commit: &str,
    options: &Options<'_>,
    require_lock: bool,
) -> Result<(String, Coverage)> {
    let tree = resolve(compiler, commit, "tree")?;
    let mut args = vec!["--literal-pathspecs", "ls-tree", "-rlz", commit, "--"];
    args.extend(LIBRARY_ROOTS);
    args.push("vendor/atto-stdlib");
    let output = String::from_utf8(git(compiler, &args)?)
        .map_err(|_| Error("library tree contains a non-UTF-8 path".into()))?;
    let entries = tree_entries(&output)?;
    // A locked audit reads every shared unit twice (the vendored copy and the
    // compiler source), so one Git process reads them all.
    let mut tracked = BTreeMap::new();
    if entries.contains_key(LOCK) {
        let (paths, oids): (Vec<_>, Vec<_>) = entries
            .iter()
            .filter(|(path, entry)| {
                entry.mode == "100644" && (path.ends_with(".atto") || path.ends_with(".atto.inc"))
            })
            .map(|(path, entry)| (path.to_string(), entry.oid))
            .unzip();
        tracked.extend(paths.into_iter().zip(git_blobs(compiler, &oids)?));
    }
    let read = |path: &str| {
        let entry = entries
            .get(path)
            .ok_or_else(|| Error(format!("missing tracked file: {path}")))?;
        if entry.mode != "100644" {
            return fail(format!(
                "expected a regular non-executable Git blob: {path}"
            ));
        }
        match tracked.get(path) {
            Some(contents) => Ok(contents.clone()),
            None => git(compiler, &["cat-file", "blob", entry.oid]),
        }
    };
    let mut credited = BTreeMap::new();
    let mut summary = format!("ATTO_STDLIB_AUDIT compiler_commit={commit} compiler_tree={tree}\n");
    if entries.contains_key(LOCK) {
        let upstream = options
            .upstream
            .ok_or_else(|| Error("a locked audit requires --upstream".into()))?;
        let lock = load_lock(&read(LOCK)?)?;
        let prepared = prepare(&lock, Some(upstream), &Mode::Check, &read)?;
        let report = verify(lock, prepared, &read)?;
        if let Some(reference) = options.upstream_ref {
            let trusted_tip = resolve(upstream, reference, "commit")?;
            git(
                upstream,
                &[
                    "merge-base",
                    "--is-ancestor",
                    &report.pin.commit,
                    &trusted_tip,
                ],
            )
            .map_err(|_| {
                Error(format!(
                    "shared stdlib pin {} is outside trusted upstream ref {reference}",
                    report.pin.commit
                ))
            })?;
        }
        summary.push_str(&report.summary());
        for unit in report.units {
            if !unit.variant {
                credited.insert(unit.output, unit.source_bytes.len() as u64);
            }
        }
    } else if require_lock {
        return fail("missing tracked shared stdlib lock");
    } else {
        summary.push_str("ATTO_SHARED_STDLIB no_production_lock\n");
    }

    let mut totals: BTreeMap<_, _> = LAYERS
        .into_iter()
        .map(|name| (name, LayerTotals::default()))
        .collect();
    for (path, entry) in entries {
        let Some(layer) = layer(path) else {
            continue;
        };
        if !matches!(entry.mode, "100644" | "100755") {
            return fail(format!(
                "expected tracked library source to be a regular file: {path}"
            ));
        }
        let size = entry
            .size
            .ok_or_else(|| Error("missing library source size".into()))?;
        let shared = credited.remove(path).unwrap_or(0);
        for name in [layer, "total"] {
            let status = totals.get_mut(name).expect("known layer");
            status.all.add(size, shared);
            if path.ends_with(".atto") {
                status.atto.add(size, shared);
            }
        }
    }
    if !credited.is_empty() {
        return fail("pinned output falls outside the tracked library inventory");
    }

    Ok((summary, totals))
}

pub fn run(compiler: &Path, options: Options<'_>) -> Result<String> {
    if options
        .minimum
        .is_some_and(|floor| !(1..=100).contains(&floor))
    {
        return fail("audit minimum must be between 1 and 100");
    }
    if options.upstream_ref.is_some() && options.upstream.is_none() {
        return fail("--upstream-ref requires --upstream");
    }
    let commit = resolve(compiler, options.revision, "commit")?;
    let (mut summary, totals) = measure(
        compiler,
        &commit,
        &options,
        options.require_lock || options.minimum.is_some(),
    )?;
    let mut below_floor = Vec::new();
    for name in LAYERS {
        let status = &totals[name].all;
        summary.push_str(&status.describe(name));
        if status.bytes == 0 {
            continue;
        }
        // The sharing floor covers core/alloc/std (and the total). The actor
        // layer is reported and ratcheted, but has no floor until its
        // compiler copies are hoisted.
        if let Some(minimum) = options.minimum.filter(|_| name != "actor") {
            if u128::from(status.shared_bytes) * 100
                < u128::from(status.bytes) * u128::from(minimum)
            {
                below_floor.push(name);
            }
        }
    }
    for name in LAYERS {
        summary.push_str(&totals[name].atto.describe(&format!("atto_only_{name}")));
    }
    if let Some(baseline) = options.baseline {
        let base = resolve(compiler, baseline, "commit")?;
        let (baseline_summary, previous) = measure(compiler, &base, &options, false)?;
        summary.push_str("ATTO_STDLIB_BASELINE\n");
        summary.push_str(&baseline_summary);
        let mut regressed = Vec::new();
        for name in LAYERS.iter().filter(|name| **name != "total") {
            let current = &totals[name];
            let prior = &previous[name];
            summary.push_str(&prior.all.describe(&format!("baseline_{name}")));
            summary.push_str(&prior.atto.describe(&format!("baseline_atto_only_{name}")));
            if current.all.below(&prior.all) || current.atto.below(&prior.atto) {
                regressed.push(*name);
            }
        }
        if !regressed.is_empty() {
            return fail(format!(
                "{summary}shared stdlib coverage regressed in {}",
                regressed.join(", ")
            ));
        }
    }
    if !below_floor.is_empty() {
        return fail(format!(
            "{summary}shared stdlib below {}% in {}",
            options.minimum.expect("floor set"),
            below_floor.join(", ")
        ));
    }
    Ok(summary)
}
