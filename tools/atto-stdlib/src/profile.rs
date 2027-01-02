//! Resolve declared library admission from a pinned upstream Git tree.
use crate::{
    fail, git, parse_strict_json, process, read_upstream_source, upstream_pin, Error, Mode, Pin,
    Result, LAYERS,
};
use serde_json::{json, Map, Value};
use std::collections::{BTreeMap, BTreeSet};
use std::fs;
use std::path::Path;

const DOMAINS: &[&str] = &[
    "general",
    "actors",
    "distributed",
    "scientific",
    "time_series",
    "advanced_compute",
    "hot_deployment",
];
/// Domains that serve only an actor runtime, Atto Theatre or tenant VMs.
/// A backend without actors never ships them, whatever layer they sit in.
const ACTOR_DOMAINS: [&str; 3] = ["actors", "distributed", "hot_deployment"];
const FEATURES: &[&str] = &[
    "classes",
    "mutable_receivers",
    "exceptions",
    "module_imports",
    "quantity_declarations",
    "refinement_types",
    "int64_exact",
    "collections_closures",
    "extension_methods",
    "function_values",
    "hot_code_loading",
    "actor_runtime",
];

#[derive(Debug)]
struct Module {
    layer: String,
    requires: BTreeSet<String>,
    domains: BTreeSet<String>,
}

fn tags(field: &str, allowed: &[&str]) -> Result<BTreeSet<String>> {
    if field == "-" {
        return Ok(BTreeSet::new());
    }
    let mut result = BTreeSet::new();
    for tag in field.split(',') {
        if !allowed.contains(&tag) || !result.insert(tag.to_string()) {
            return fail(format!("unknown or duplicate profile tag: {tag}"));
        }
    }
    Ok(result)
}

fn rows<'a>(text: &'a str, header: &str, width: usize) -> Result<Vec<Vec<&'a str>>> {
    if text.contains('\r') || text.contains('\0') {
        return fail("invalid profile text");
    }
    let mut lines = text.lines();
    if lines.next() != Some(header) {
        return fail("unexpected profile schema/header");
    }
    lines
        .map(|line| {
            let fields: Vec<_> = line.split('\t').collect();
            if fields.len() != width || fields.iter().any(|f| f.is_empty()) {
                return fail(format!("malformed profile row: {line}"));
            }
            Ok(fields)
        })
        .collect()
}

fn text_at(up: &Path, pin: &Pin, path: &str) -> Result<String> {
    String::from_utf8(read_upstream_source(up, &pin.commit, path)?)
        .map_err(|_| Error(format!("non-UTF-8 profile: {path}")))
}

fn catalog(text: &str) -> Result<BTreeMap<String, Module>> {
    let mut out = BTreeMap::new();
    for row in rows(text, "path\tlayer\trequires\tdomains", 4)? {
        let path = row[0];
        if !path.starts_with("stdlib/")
            || !path.ends_with(".atto")
            || !path.split('/').all(|part| {
                !part.is_empty()
                    && part != "."
                    && part != ".."
                    && part
                        .bytes()
                        .all(|b| b.is_ascii_alphanumeric() || b == b'_' || b == b'-' || b == b'.')
            })
            || !LAYERS.contains(&row[1])
        {
            return fail(format!("invalid catalog module: {path}"));
        }
        let domains = tags(row[3], DOMAINS)?;
        if domains.is_empty() || (domains.contains("general") && domains.len() != 1) {
            return fail(format!("invalid domain classification: {path}"));
        }
        let module = Module {
            layer: row[1].into(),
            requires: tags(row[2], FEATURES)?,
            domains,
        };
        if out.insert(path.to_string(), module).is_some() {
            return fail(format!("duplicate catalog module: {path}"));
        }
    }
    if out.is_empty() {
        return fail("empty profile catalog");
    }
    Ok(out)
}

fn inventory(up: &Path, pin: &Pin) -> Result<BTreeSet<String>> {
    let bytes = git(up, &["ls-tree", "-r", "-z", &pin.commit, "--", "stdlib"])?;
    let text = String::from_utf8(bytes).map_err(|_| Error("non-UTF-8 library path".into()))?;
    let mut result = BTreeSet::new();
    for entry in text.split_terminator('\0') {
        let (meta, path) = entry
            .split_once('\t')
            .ok_or_else(|| Error("malformed Git tree".into()))?;
        if path.ends_with(".atto")
            && (!meta.starts_with("100644 blob ") || !result.insert(path.to_string()))
        {
            return fail(format!("invalid library source blob: {path}"));
        }
    }
    Ok(result)
}

fn dependencies(
    text: &str,
    modules: &BTreeMap<String, Module>,
) -> Result<BTreeMap<String, BTreeSet<String>>> {
    let value = parse_strict_json(text.as_bytes())?;
    if value["schema"] != "atto.library.layers.v1" {
        return fail("unknown library layer manifest schema");
    }
    let sources = value["sources"]
        .as_array()
        .ok_or_else(|| Error("missing layer sources".into()))?;
    let mut result = BTreeMap::new();
    for row in sources {
        let path = row["path"]
            .as_str()
            .ok_or_else(|| Error("missing layer path".into()))?;
        let module = modules
            .get(path)
            .ok_or_else(|| Error(format!("unclassified layer path: {path}")))?;
        if row["layer"].as_str() != Some(&module.layer) {
            return fail(format!("layer disagreement: {path}"));
        }
        let imports = row["imports"]
            .as_array()
            .ok_or_else(|| Error(format!("missing imports: {path}")))?;
        let mut deps = BTreeSet::new();
        for item in imports {
            let dep = item
                .as_str()
                .ok_or_else(|| Error(format!("invalid import: {path}")))?;
            if !modules.contains_key(dep) || !deps.insert(dep.to_string()) {
                return fail(format!("unknown or duplicate dependency: {path} -> {dep}"));
            }
        }
        if result.insert(path.to_string(), deps).is_some() {
            return fail(format!("duplicate layer path: {path}"));
        }
    }
    if result.len() != modules.len() {
        return fail("catalog and layer manifest coverage differs");
    }
    Ok(result)
}

fn closure(set: &BTreeSet<String>, deps: &BTreeMap<String, BTreeSet<String>>) -> Result<()> {
    for path in set {
        let imports = deps
            .get(path)
            .ok_or_else(|| Error(format!("unknown module: {path}")))?;
        if let Some(missing) = imports.difference(set).next() {
            return fail(format!("missing dependency: {path} -> {missing}"));
        }
    }
    Ok(())
}

fn select(
    backend: &str,
    text: &str,
    modules: &BTreeMap<String, Module>,
) -> Result<BTreeSet<String>> {
    let mut found = None;
    let mut seen = BTreeSet::new();
    for row in rows(
        text,
        "backend\tlibrary_mode\tconcurrency\texcludes\toutcome",
        5,
    )? {
        if !seen.insert(row[0])
            || row[4] != "NOT_EXECUTED"
            || !["actors", "tasks_await", "none"].contains(&row[2])
        {
            return fail("invalid backend profile row");
        }
        let layers: &[&str] = match row[1] {
            "hosted-std" => &["core", "alloc", "std"],
            "freestanding-alloc" => &["core", "alloc"],
            "freestanding-core" => &["core"],
            _ => return fail("unknown library mode"),
        };
        let excluded = tags(row[3], FEATURES)?;
        if row[2] != "actors"
            && (!excluded.contains("actor_runtime") || !excluded.contains("hot_code_loading"))
        {
            return fail("actor-free profile must exclude actor runtime and hot loading");
        }
        if row[0] == "mini" && (row[1] != "hosted-std" || row[2] != "tasks_await") {
            return fail("unexpected Mini profile mode");
        }
        if row[0] == "c" && (row[1] != "hosted-std" || row[2] != "none") {
            return fail("unexpected C shared-library profile mode");
        }
        if row[0] == backend {
            found = Some(
                modules
                    .iter()
                    .filter(|(_, m)| {
                        // The actor layer needs an actor runtime and a heap,
                        // but no OS, so it follows the concurrency column.
                        (layers.contains(&m.layer.as_str())
                            || (m.layer == "actor"
                                && row[2] == "actors"
                                && row[1] != "freestanding-core"))
                            && m.requires.is_disjoint(&excluded)
                            && (row[2] == "actors"
                                || !ACTOR_DOMAINS.iter().any(|d| m.domains.contains(*d)))
                            && (!matches!(backend, "mini" | "c")
                                || (m.domains.len() == 1 && m.domains.contains("general")))
                    })
                    .map(|(p, _)| p.clone())
                    .collect(),
            );
        }
    }
    found.ok_or_else(|| Error(format!("unknown backend profile: {backend}")))
}

struct Profile {
    pin: Pin,
    selected: BTreeSet<String>,
    deps: BTreeMap<String, BTreeSet<String>>,
}

fn resolve(up: &Path, revision: &str, backend: &str) -> Result<Profile> {
    let pin = upstream_pin(&Map::new(), Some(up), Some(revision))?;
    let modules = catalog(&text_at(
        up,
        &pin,
        "contracts/stdlib-profiles-v1/modules.tsv",
    )?)?;
    if inventory(up, &pin)? != modules.keys().cloned().collect() {
        return fail("profile catalog does not cover exact Git source inventory");
    }
    let deps = dependencies(
        &text_at(up, &pin, "contracts/library-layers-v1.json")?,
        &modules,
    )?;
    let selected = select(
        backend,
        &text_at(up, &pin, "contracts/stdlib-profiles-v1/backends.tsv")?,
        &modules,
    )?;
    closure(&selected, &deps)?;
    Ok(Profile {
        pin,
        selected,
        deps,
    })
}

/// Output a deterministic, pinned eligibility manifest. This is not guest evidence.
pub fn manifest(up: &Path, revision: &str, backend: &str) -> Result<Value> {
    let profile = resolve(up, revision, backend)?;
    Ok(json!({
        "schema": "atto.stdlib.profile-selection.v1",
        "backend": backend,
        "upstream": { "commit": profile.pin.commit, "tree": profile.pin.tree },
        "sources": profile.selected,
        "execution": "NOT_EXECUTED"
    }))
}

// Mini has one canonical library root. Do not permit an allowed source to
// masquerade as another module by changing its output directory.
fn mini_output(source: &str) -> Result<String> {
    let suffix = source
        .strip_prefix("stdlib/")
        .ok_or_else(|| Error(format!("invalid Mini source: {source}")))?;
    Ok(format!("library/{suffix}"))
}

fn mini_inventory(root: &Path) -> Result<BTreeSet<String>> {
    fn walk(
        root: &Path,
        path: &Path,
        out: &mut BTreeSet<String>,
        optional_root: bool,
    ) -> Result<()> {
        let meta = match fs::symlink_metadata(path) {
            Ok(meta) => meta,
            Err(err) if optional_root && err.kind() == std::io::ErrorKind::NotFound => {
                return Ok(());
            }
            Err(err) => return fail(format!("library inventory: {err}")),
        };
        if meta.file_type().is_symlink() {
            return fail(format!(
                "symlink in Mini library inventory: {}",
                path.display()
            ));
        }
        if optional_root && !meta.is_dir() {
            return fail(format!("invalid Mini library root: {}", path.display()));
        }
        if meta.is_dir() {
            for entry in fs::read_dir(path).map_err(|e| Error(e.to_string()))? {
                let entry = entry.map_err(|e| Error(e.to_string()))?;
                walk(root, &entry.path(), out, false)?;
            }
        } else if matches!(
            path.extension().and_then(|e| e.to_str()),
            Some("atto" | "ores")
        ) {
            if !meta.is_file() {
                return fail(format!("nonregular Mini source: {}", path.display()));
            }
            let relative = path.strip_prefix(root).map_err(|e| Error(e.to_string()))?;
            let name = relative
                .to_str()
                .ok_or_else(|| Error("non-UTF-8 Mini source path".into()))?;
            // On Unix a literal backslash is not a directory separator.
            // Reject it rather than normalizing an alias into a valid path.
            #[cfg(unix)]
            if name.contains('\\') {
                return fail("backslash in Mini source path");
            }
            if !out.insert(name.replace('\\', "/")) {
                return fail("duplicate Mini source identity");
            }
        }
        Ok(())
    }
    let mut result = BTreeSet::new();
    for directory in ["library", "stdlib", "core", "alloc", "std", "actor"] {
        walk(root, &root.join(directory), &mut result, true)?;
    }
    Ok(result)
}

/// Verify the compiler's existing lock and assembled bytes, then check that
/// its staged shared-source subset is admitted and dependency-closed.
pub fn check(compiler: &Path, up: &Path, backend: &str) -> Result<usize> {
    let report = process(compiler, Some(up), &Mode::Check)?;
    // The caller must independently pin the upstream checkout. A Mini lock
    // cannot choose its own historical or attacker-authored policy catalog.
    if backend == "mini" {
        let trusted = upstream_pin(&Map::new(), Some(up), Some("HEAD"))?;
        if report.pin != trusted {
            return fail("Mini source lock differs from independently pinned upstream HEAD");
        }
    }
    let profile = resolve(up, &report.pin.commit, backend)?;
    if report.pin != profile.pin {
        return fail("profile pin differs from verified source lock");
    }
    let mut adopted = BTreeSet::new();
    let mut outputs = BTreeSet::new();
    for unit in &report.units {
        if !profile.selected.contains(&unit.source) || !adopted.insert(unit.source.clone()) {
            return fail(format!("profile denies shared unit: {}", unit.source));
        }
        if backend == "mini" {
            if unit.variant || unit.extension_bytes.is_some() {
                return fail(format!(
                    "Mini shared unit requires a separate adapter admission: {}",
                    unit.source
                ));
            }
            if unit.output != mini_output(&unit.source)? {
                return fail(format!("noncanonical Mini output: {}", unit.output));
            }
            outputs.insert(unit.output.clone());
        }
    }
    closure(&adopted, &profile.deps)?;
    if backend == "mini" && mini_inventory(compiler)? != outputs {
        return fail("Mini library inventory differs from its verified source lock");
    }
    Ok(adopted.len())
}

#[cfg(test)]
mod tests {
    use super::*;
    const HEADER: &str = "path\tlayer\trequires\tdomains\n";
    #[test]
    fn rejects_bad_domains_and_duplicate_modules() {
        for bad in [
            "stdlib/core/a.atto\tcore\t-\t-\n",
            "stdlib/core/a.atto\tcore\t-\tunknown\n",
            "stdlib/core/a.atto\tcore\t-\tgeneral,scientific\n",
            "stdlib/core/a.atto\tcore\t-\tgeneral\nstdlib/core/a.atto\tcore\t-\tgeneral\n",
        ] {
            assert!(catalog(&format!("{HEADER}{bad}")).is_err());
        }
    }
    #[test]
    fn mini_excludes_pure_specialized_modules_and_unknown_backend() {
        let modules = catalog(&format!("{HEADER}stdlib/core/a.atto\tcore\t-\tgeneral\nstdlib/core/b.atto\tcore\t-\ttime_series\n")).unwrap();
        let backend = "backend\tlibrary_mode\tconcurrency\texcludes\toutcome\nmini\thosted-std\ttasks_await\tactor_runtime,hot_code_loading\tNOT_EXECUTED\n";
        assert_eq!(
            select("mini", backend, &modules).unwrap(),
            BTreeSet::from(["stdlib/core/a.atto".into()])
        );
        assert!(select("unknown", backend, &modules).is_err());
    }
    #[test]
    fn c_selects_only_general_supported_policy_units() {
        let modules = catalog(&format!("{HEADER}stdlib/core/a.atto\tcore\t-\tgeneral\nstdlib/core/b.atto\tcore\t-\tscientific\nstdlib/alloc/c.atto\talloc\tclasses\tgeneral\nstdlib/std/d.atto\tstd\t-\tgeneral\n")).unwrap();
        let backend = "backend\tlibrary_mode\tconcurrency\texcludes\toutcome\nc\thosted-std\tnone\tactor_runtime,hot_code_loading,classes\tNOT_EXECUTED\n";
        assert_eq!(
            select("c", backend, &modules).unwrap(),
            BTreeSet::from(["stdlib/core/a.atto".into(), "stdlib/std/d.atto".into()])
        );
        assert!(select("c", &backend.replace("\tnone\t", "\tactors\t"), &modules).is_err());
    }
    #[test]
    fn dependency_closure_fails_closed() {
        let deps = BTreeMap::from([
            ("a".into(), BTreeSet::from(["b".into()])),
            ("b".into(), BTreeSet::new()),
        ]);
        assert!(closure(&BTreeSet::from(["a".into()]), &deps).is_err());
        assert!(closure(&BTreeSet::from(["a".into(), "b".into()]), &deps).is_ok());
    }
}
