// Shared stdlib backend-profile contract (contracts/stdlib-profiles-v1).
//
// Host-only structural check. It never compiles or runs an Atto guest.
// It answers one question for every compiler: which shared stdlib modules
// must this backend ship, given its library mode, its concurrency model and
// the language features it declares unsupported? It fails closed when:
//   * a stdlib source is missing from, or extra in, the module table;
//   * a module's layer disagrees with contracts/library-layers-v1.json;
//   * a lexically detectable feature is used but not declared (or declared
//     but not used), so the tags cannot silently drift from the sources;
//   * a backend set differs from the 15 atto-source.* compilers;
//   * an actor-free backend (mini) would ship an actor or hot-load module;
//   * an actor-only feature is required outside the actor layer;
//   * a shipped module imports a module the same backend does not ship;
//   * any row claims an execution outcome other than NOT_EXECUTED.
//
// Run: rustc --edition=2021 --test -D warnings tests/stdlib_profiles.rs \
//        -o /tmp/stdlib-profiles && /tmp/stdlib-profiles
use std::collections::{BTreeMap, BTreeSet};
use std::fs;
use std::path::{Path, PathBuf};

const BACKENDS: [&str; 15] = [
    "atto", "cranelift", "forge", "graal", "hdl", "java", "js", "llvm", "mini", "net", "realtime", "rs",
    "rust", "wasm", "wasmtime",
];
const FEATURES: [&str; 12] = [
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
// Domains that exist only to serve an actor runtime, Atto Theatre or tenant
// VMs. No backend without actors ships them, whatever layer they sit in.
const ACTOR_DOMAINS: [&str; 3] = ["actors", "distributed", "hot_deployment"];
// Features that only a hosted, actor-capable runtime can provide.
const ACTOR_ONLY: [&str; 2] = ["hot_code_loading", "actor_runtime"];
const LAYERS: [&str; 4] = ["core", "alloc", "std", "actor"];
const DOMAINS: [&str; 7] = ["general", "actors", "distributed", "scientific", "time_series", "advanced_compute", "hot_deployment"];

#[derive(Debug, Clone)]
struct Module {
    layer: String,
    requires: BTreeSet<String>,
    domains: BTreeSet<String>,
}

#[derive(Debug, Clone)]
struct Backend {
    mode: String,
    concurrency: String,
    excludes: BTreeSet<String>,
}

fn root() -> PathBuf {
    // Tests run from the repository root in CI; allow an override.
    std::env::var("ATTO_COMMON_ROOT").map(PathBuf::from).unwrap_or_else(|_| PathBuf::from("."))
}

fn read(p: &Path) -> String {
    let s = fs::read_to_string(p).unwrap_or_else(|e| panic!("read {}: {e}", p.display()));
    assert!(!s.contains('\r'), "{}: CRLF is not canonical", p.display());
    s
}

fn set(field: &str) -> BTreeSet<String> {
    if field == "-" {
        return BTreeSet::new();
    }
    let v: Vec<&str> = field.split(',').collect();
    let s: BTreeSet<String> = v.iter().map(|x| x.to_string()).collect();
    assert_eq!(s.len(), v.len(), "duplicate entry in {field}");
    assert!(s.iter().all(|x| !x.is_empty()), "empty entry in {field}");
    s
}

fn rows(text: &str, header: &str) -> Vec<Vec<String>> {
    let mut lines = text.lines();
    assert_eq!(lines.next(), Some(header), "unexpected TSV header");
    let width = header.split('\t').count();
    lines
        .map(|l| {
            let cols: Vec<String> = l.split('\t').map(str::to_string).collect();
            assert_eq!(cols.len(), width, "bad row: {l}");
            cols
        })
        .collect()
}

fn modules_from(text: &str) -> BTreeMap<String, Module> {
    let mut out = BTreeMap::new();
    let mut prior = String::new();
    for c in rows(text, "path\tlayer\trequires\tdomains") {
        assert!(c[0] > prior, "module rows must be sorted and unique: {}", c[0]);
        prior = c[0].clone();
        assert!(LAYERS.contains(&c[1].as_str()), "unknown layer {}", c[1]);
        let requires = set(&c[2]);
        for f in &requires {
            assert!(FEATURES.contains(&f.as_str()), "{}: unknown feature {f}", c[0]);
        }
        let domains = set(&c[3]);
        assert!(!domains.is_empty(), "{}: domain classification required", c[0]);
        for domain in &domains {
            assert!(DOMAINS.contains(&domain.as_str()), "{}: unknown domain {domain}", c[0]);
        }
        assert!(!domains.contains("general") || domains.len() == 1, "{}: general cannot mask a specialized domain", c[0]);
        out.insert(c[0].clone(), Module { layer: c[1].clone(), requires, domains });
    }
    out
}

fn backends_from(text: &str) -> BTreeMap<String, Backend> {
    let mut out = BTreeMap::new();
    for c in rows(text, "backend\tlibrary_mode\tconcurrency\texcludes\toutcome") {
        assert!(
            ["freestanding-core", "freestanding-alloc", "hosted-std"].contains(&c[1].as_str()),
            "{}: unknown library mode {}",
            c[0],
            c[1]
        );
        assert!(
            ["actors", "tasks_await", "none"].contains(&c[2].as_str()),
            "{}: unknown concurrency {}",
            c[0],
            c[2]
        );
        assert_eq!(c[4], "NOT_EXECUTED", "{}: profiles are declarations, not evidence", c[0]);
        let excludes = set(&c[3]);
        for f in &excludes {
            assert!(FEATURES.contains(&f.as_str()), "{}: unknown feature {f}", c[0]);
        }
        let b = Backend { mode: c[1].clone(), concurrency: c[2].clone(), excludes };
        assert!(out.insert(c[0].clone(), b).is_none(), "duplicate backend {}", c[0]);
    }
    out
}

fn layers_of(mode: &str) -> &'static [&'static str] {
    match mode {
        "freestanding-core" => &["core"],
        "freestanding-alloc" => &["core", "alloc"],
        _ => &["core", "alloc", "std"],
    }
}

// Source text without // comments and string literals, so tags are judged
// on code only.
fn code_only(src: &str) -> String {
    let mut out = String::new();
    for line in src.lines() {
        let mut in_str = false;
        let mut prev = ' ';
        for ch in line.chars() {
            if !in_str && prev == '/' && ch == '/' {
                out.pop();
                break;
            }
            if ch == '"' {
                in_str = !in_str;
            } else if !in_str {
                out.push(ch);
            }
            prev = ch;
        }
        out.push('\n');
    }
    out
}

fn max_int_literal(code: &str) -> u128 {
    let mut max = 0u128;
    let mut cur = String::new();
    let mut prev_word = false;
    for ch in code.chars().chain(std::iter::once(' ')) {
        if ch.is_ascii_digit() && (!prev_word || !cur.is_empty()) {
            cur.push(ch);
            continue;
        }
        if !cur.is_empty() {
            if let Ok(v) = cur.parse::<u128>() {
                max = max.max(v);
            }
            cur.clear();
        }
        prev_word = ch.is_ascii_alphanumeric() || ch == '_';
    }
    max
}

fn detected(src: &str) -> BTreeSet<&'static str> {
    let code = code_only(src);
    let mut d = BTreeSet::new();
    if code.contains("define class") || code.contains("define pub class") {
        d.insert("classes");
    }
    if code.contains("(mut self") {
        d.insert("mutable_receivers");
    }
    if code.split(|c: char| !c.is_ascii_alphanumeric() && c != '_').any(|w| w == "throws") {
        d.insert("exceptions");
    }
    if code.lines().any(|l| l.trim_start().starts_with("import ")) {
        d.insert("module_imports");
    }
    if code.contains("define dimension") || code.contains("define unit") {
        d.insert("quantity_declarations");
    }
    // A parameter that takes a function. It can be called, but a unit that only
    // does that keeps nothing, so `core` may have it.
    if code.contains("(fnc(") || code.contains("<fnc(") || code.contains("Fnc<") {
        d.insert("function_values");
    }
    if code.contains("where self") {
        d.insert("refinement_types");
    }
    if code.contains("extension mtd (") {
        d.insert("extension_methods");
    }
    // Above 2^53 a double-backed integer is no longer exact.
    // Literal scanning cannot infer the range of arithmetic expressions.
    if max_int_literal(&code) > (1u128 << 53) {
        d.insert("int64_exact");
    }
    d
}

const DETECTABLE: [&str; 9] = [
    "extension_methods",
    "classes",
    "mutable_receivers",
    "exceptions",
    "module_imports",
    "quantity_declarations",
    "refinement_types",
    "int64_exact",
    "function_values",
];

fn stdlib_files(dir: &Path, base: &Path, out: &mut BTreeSet<String>) {
    for e in fs::read_dir(dir).unwrap() {
        let e = e.unwrap();
        let ft = e.file_type().unwrap();
        assert!(!ft.is_symlink(), "symlink in stdlib: {}", e.path().display());
        if ft.is_dir() {
            stdlib_files(&e.path(), base, out);
        } else if e.path().extension().and_then(|x| x.to_str()) == Some("atto") {
            let rel = e.path().strip_prefix(base).unwrap().to_string_lossy().replace('\\', "/");
            out.insert(rel);
        }
    }
}

// path -> (layer, imports) from contracts/library-layers-v1.json. The file is
// pretty-printed with one key per line; parse just those keys.
fn layer_manifest(text: &str) -> BTreeMap<String, (String, Vec<String>)> {
    let mut out = BTreeMap::new();
    let mut path: Option<String> = None;
    let mut layer: Option<String> = None;
    let mut imports: Vec<String> = Vec::new();
    let mut in_imports = false;
    let val = |l: &str| l.split('"').nth(3).map(str::to_string);
    for line in text.lines() {
        let t = line.trim();
        if t.starts_with("\"path\"") {
            path = val(t);
            layer = None;
            imports.clear();
        } else if t.starts_with("\"layer\"") {
            layer = val(t);
        } else if t.starts_with("\"imports\"") {
            in_imports = !t.ends_with("[],");
        } else if in_imports {
            if t.starts_with(']') {
                in_imports = false;
            } else {
                imports.push(t.trim_end_matches(',').trim_matches('"').to_string());
            }
        } else if t.starts_with("\"capabilities\"") {
            if let (Some(p), Some(l)) = (path.take(), layer.take()) {
                out.insert(p, (l, imports.clone()));
            }
        }
    }
    out
}

// The actor layer follows the concurrency model, not the library mode: it
// needs an actor runtime and an allocator, but no OS.
fn admits_layer(b: &Backend, layer: &str) -> bool {
    if layer == "actor" {
        return b.concurrency == "actors" && b.mode != "freestanding-core";
    }
    layers_of(&b.mode).contains(&layer)
}

fn ships(backend: &str, b: &Backend, m: &Module) -> bool {
    admits_layer(b, &m.layer)
        && (b.concurrency == "actors" || !ACTOR_DOMAINS.iter().any(|d| m.domains.contains(*d)))
        && m.requires.is_disjoint(&b.excludes)
        && (backend != "mini" || (m.domains.len() == 1 && m.domains.contains("general")))
}

struct Contract {
    modules: BTreeMap<String, Module>,
    backends: BTreeMap<String, Backend>,
    layers: BTreeMap<String, (String, Vec<String>)>,
}

fn load() -> Contract {
    let r = root();
    let dir = r.join("contracts/stdlib-profiles-v1");
    Contract {
        modules: modules_from(&read(&dir.join("modules.tsv"))),
        backends: backends_from(&read(&dir.join("backends.tsv"))),
        layers: layer_manifest(&read(&r.join("contracts/library-layers-v1.json"))),
    }
}

fn ship_set(c: &Contract, backend: &str) -> BTreeSet<String> {
    let b = &c.backends[backend];
    c.modules.iter().filter(|(_, m)| ships(backend, b, m)).map(|(p, _)| p.clone()).collect()
}

#[test]
fn every_stdlib_source_is_profiled_exactly_once() {
    let c = load();
    let r = root();
    let mut files = BTreeSet::new();
    stdlib_files(&r.join("stdlib"), &r, &mut files);
    let listed: BTreeSet<String> = c.modules.keys().cloned().collect();
    assert_eq!(files, listed, "stdlib sources and modules.tsv must match exactly");
}

#[test]
fn module_layers_agree_with_the_layer_manifest() {
    let c = load();
    let declared: BTreeSet<&String> = c.layers.keys().collect();
    let profiled: BTreeSet<&String> = c.modules.keys().collect();
    assert_eq!(declared, profiled, "library-layers-v1.json and modules.tsv cover different files");
    for (p, m) in &c.modules {
        assert_eq!(c.layers[p].0, m.layer, "{p}: layer differs from library-layers-v1.json");
    }
}

#[test]
fn detectable_feature_tags_match_the_source() {
    let c = load();
    for (p, m) in &c.modules {
        let found = detected(&read(&root().join(p)));
        for f in DETECTABLE {
            if ["int64_exact", "classes"].contains(&f) && m.requires.contains(f) && !found.contains(f) {
                // A semantic requirement may exceed the lexical lower bound: a unit
                // whose parameters are interfaces needs classes but declares none.
                // This is conservative admission, not a claim of guest support.
                continue;
            }
            assert_eq!(
                found.contains(f),
                m.requires.contains(f),
                "{p}: feature {f} is {} in source but {} in modules.tsv",
                if found.contains(f) { "used" } else { "absent" },
                if m.requires.contains(f) { "declared" } else { "undeclared" }
            );
        }
    }
}

#[test]
fn core_never_requires_runtime_services() {
    let c = load();
    for (p, m) in &c.modules {
        if m.layer == "core" {
            for f in ["exceptions", "collections_closures", "hot_code_loading", "actor_runtime"] {
                assert!(!m.requires.contains(f), "{p}: core module requires {f}");
            }
        }
    }
}

#[test]
fn actor_only_features_live_only_in_the_actor_layer() {
    let c = load();
    for (p, m) in &c.modules {
        assert_eq!(p.starts_with("stdlib/actor/"), m.layer == "actor", "{p}: path and actor layer disagree");
        if m.layer == "actor" {
            assert!(!m.domains.contains("general"), "{p}: actor-layer module cannot be general-purpose");
        } else {
            for f in ACTOR_ONLY {
                assert!(!m.requires.contains(f), "{p}: {f} belongs in stdlib/actor");
            }
        }
    }
}

#[test]
fn actor_layer_ships_exactly_to_backends_with_actors() {
    let c = load();
    let units: BTreeSet<String> =
        c.modules.iter().filter(|(_, m)| m.layer == "actor").map(|(p, _)| p.clone()).collect();
    assert!(!units.is_empty());
    for (name, b) in &c.backends {
        let shipped: BTreeSet<String> = ship_set(&c, name).intersection(&units).cloned().collect();
        if b.concurrency == "actors" {
            assert_eq!(shipped, units, "{name}: actor backend must ship the actor layer");
        } else {
            assert!(shipped.is_empty(), "{name}: actor-free backend ships {shipped:?}");
        }
    }
    let with = |mode: &str, concurrency: &str| Backend {
        mode: mode.into(), concurrency: concurrency.into(), excludes: BTreeSet::new(),
    };
    assert!(admits_layer(&with("freestanding-alloc", "actors"), "actor"));
    assert!(!admits_layer(&with("freestanding-core", "actors"), "actor"));
    for mode in ["hosted-std", "freestanding-alloc", "freestanding-core"] {
        for concurrency in ["tasks_await", "none"] {
            assert!(!admits_layer(&with(mode, concurrency), "actor"));
        }
    }
}

// Identifiers of the actor platform. A general-purpose unit must not carry
// them, so a compiler without actors never receives platform concepts.
fn platform_identifiers(src: &str) -> BTreeSet<String> {
    const WORDS: [&str; 8] =
        ["actor", "actors", "supervisor", "mailbox", "theatre", "tenant", "shard", "cohort"];
    code_only(src)
        .split(|c: char| !c.is_ascii_alphanumeric() && c != '_')
        .filter(|id| {
            let mut parts = Vec::new();
            for snake in id.split('_') {
                // Split CamelCase as well: TenantVm -> tenant, vm.
                let mut word = String::new();
                for ch in snake.chars() {
                    if ch.is_ascii_uppercase() && !word.is_empty() {
                        parts.push(std::mem::take(&mut word));
                    }
                    word.push(ch.to_ascii_lowercase());
                }
                parts.push(word);
            }
            parts.iter().any(|p| WORDS.contains(&p.as_str()))
        })
        .map(str::to_string)
        .collect()
}

#[test]
fn general_units_carry_no_actor_platform_identifiers() {
    // Published names that compilers already test. Shrink this list, never grow it.
    let known: BTreeSet<(&str, &str)> = BTreeSet::from([
        ("stdlib/core/error.atto", "is_actor_api_code"),
    ]);
    let c = load();
    let mut seen = BTreeSet::new();
    for (p, m) in &c.modules {
        if m.domains.contains("general") {
            for id in platform_identifiers(&read(&root().join(p))) {
                let hit = known.iter().find(|(kp, ki)| kp == p && *ki == id);
                seen.insert(*hit.unwrap_or_else(|| {
                    panic!("{p}: general unit uses actor-platform name {id}; move it to stdlib/actor")
                }));
            }
        }
    }
    assert_eq!(seen, known, "remove entries that no longer occur");
}

#[test]
fn platform_identifier_scan_splits_names_and_ignores_comments() {
    for bad in ["int tenant_used", "TenantVm vm", "actor_user_mail_queue()", "atto.theatre.x", "isActorCode"] {
        assert!(!platform_identifiers(bad).is_empty(), "missed {bad}");
    }
    for ok in ["// tenant actor", "factor", "extractor(x)", "val string s = \"actor\";", "sharded"] {
        assert!(platform_identifiers(ok).is_empty(), "false hit {ok}");
    }
}

#[test]
fn backends_without_actors_ship_no_actor_domain() {
    let c = load();
    for (name, b) in &c.backends {
        if b.concurrency != "actors" {
            for p in ship_set(&c, name) {
                for d in ACTOR_DOMAINS {
                    assert!(!c.modules[&p].domains.contains(d), "{name} ships {d} module {p}");
                }
            }
        }
    }
}

#[test]
fn backends_are_exactly_the_compiler_repositories() {
    let c = load();
    let got: Vec<&str> = c.backends.keys().map(String::as_str).collect();
    assert_eq!(got, BACKENDS.to_vec());
}

#[test]
fn backends_without_actors_exclude_actor_only_modules() {
    let c = load();
    for (name, b) in &c.backends {
        if b.concurrency != "actors" {
            for f in ACTOR_ONLY {
                assert!(b.excludes.contains(f), "{name}: no actors but does not exclude {f}");
            }
        }
    }
    assert_eq!(c.backends["mini"].concurrency, "tasks_await", "mini is actor-free: tasks + await");
}

#[test]
fn shipped_modules_have_their_imports_shipped() {
    let c = load();
    for name in c.backends.keys() {
        let set = ship_set(&c, name);
        for p in &set {
            for i in &c.layers[p].1 {
                assert!(set.contains(i), "{name}: ships {p} but not its import {i}");
            }
        }
    }
}

#[test]
fn mini_excludes_specialized_domains() {
    let c = load();
    let mini = ship_set(&c, "mini");
    let all: BTreeSet<String> = c.modules.keys().cloned().collect();
    let missing: Vec<&String> = all.difference(&mini).collect();
    assert_eq!(missing, vec![
        "stdlib/actor/actor_heap.atto",
        "stdlib/actor/actor_result_policy.atto",
        "stdlib/actor/code_lease.atto",
        "stdlib/actor/deployment.atto",
        "stdlib/actor/perf_ids.atto",
        "stdlib/actor/policy.atto",
        "stdlib/actor/request.atto",
        "stdlib/alloc/incremental/zset_int.atto",
        "stdlib/alloc/string_methods.atto",
        "stdlib/core/canary_control.atto",
        "stdlib/core/deploy_receipt.atto",
        "stdlib/core/deploy_route.atto",
        "stdlib/core/deploy_upgrade.atto",
        "stdlib/core/distributed/delivery.atto",
        "stdlib/core/fp64_storage.atto",
        "stdlib/core/incremental/count_delta.atto",
        "stdlib/core/incremental/preflight.atto",
        "stdlib/core/incremental/single_key_transaction.atto",
        "stdlib/core/incremental_scalar.atto",
        "stdlib/core/int_methods.atto",
        "stdlib/core/measure-derived-linear.atto",
        "stdlib/core/measure.atto",
        "stdlib/core/shard_route.atto",
        "stdlib/core/strided_ranges.atto",
        "stdlib/core/tensor.atto",
        "stdlib/core/time_index_aligned_layout.atto",
        "stdlib/core/time_index_fenwick_update.atto",
        "stdlib/core/time_index_partition.atto",
        "stdlib/core/time_index_positions.atto",
        "stdlib/core/time_index_rank4.atto",
        "stdlib/core/time_index_segment_range.atto",
        "stdlib/core/time_index_segment_ranges.atto",
        "stdlib/core/time_index_storage_sizing.atto",
        "stdlib/core/time_index_strided_storage.atto",
        "stdlib/core/time_index_tree_coordinates.atto",
        "stdlib/core/timeseries_bounds.atto",
        "stdlib/core/zset_weights.atto",
        "stdlib/std/compute.atto",
        "stdlib/std/distributed/transaction.atto",
    ]);
    for p in ["stdlib/core/num.atto", "stdlib/alloc/stats.atto", "stdlib/std/io.atto", "stdlib/core/net/udp.atto"] {
        assert!(mini.contains(p), "mini must retain general-purpose module {p}");
    }
    for p in missing {
        assert!(ship_set(&c, "llvm").contains(p), "full hosted profile lost {p}");
    }
}

#[test]
fn conditional_extension_imports_are_in_the_hosted_profile() {
    let c = load();
    for backend in ["net", "cranelift"] {
        let selected = ship_set(&c, backend);
        for path in ["stdlib/core/int_methods.atto", "stdlib/alloc/string_methods.atto"] {
            assert!(selected.contains(path), "{backend} missing {path}");
        }
    }
}

#[test]
fn hdl_ships_only_pure_core() {
    let c = load();
    for p in ship_set(&c, "hdl") {
        assert_eq!(c.modules[&p].layer, "core", "hdl ships non-core {p}");
    }
}

#[test]
fn rejections_fail_closed() {
    // Unknown feature, unknown layer, false evidence, duplicate and unsorted rows.
    for bad in [
        "path\tlayer\trequires\tdomains\nstdlib/core/a.atto\tcore\tthreads\tgeneral\n",
        "path\tlayer\trequires\tdomains\nstdlib/core/a.atto\tkernel\t-\tgeneral\n",
        "path\tlayer\trequires\tdomains\nstdlib/core/b.atto\tcore\t-\tgeneral\nstdlib/core/a.atto\tcore\t-\tgeneral\n",
        "path\tlayer\trequires\tdomains\nstdlib/core/a.atto\tcore\tclasses,classes\tgeneral\n",
        "path\tlayer\trequires\tdomains\nstdlib/core/a.atto\tcore\t-\t-\n",
        "path\tlayer\trequires\tdomains\nstdlib/core/a.atto\tcore\t-\tunknown\n",
        "path\tlayer\trequires\tdomains\nstdlib/core/a.atto\tcore\t-\tgeneral,scientific\n",
    ] {
        assert!(std::panic::catch_unwind(|| modules_from(bad)).is_err(), "accepted: {bad:?}");
    }
    let h = "backend\tlibrary_mode\tconcurrency\texcludes\toutcome\n";
    for bad in [
        format!("{h}mini\thosted-std\ttasks_await\t-\tPASSED\n"),
        format!("{h}mini\tbare\ttasks_await\t-\tNOT_EXECUTED\n"),
        format!("{h}mini\thosted-std\tthreads\t-\tNOT_EXECUTED\n"),
        format!("{h}mini\thosted-std\tnone\t-\tNOT_EXECUTED\nmini\thosted-std\tnone\t-\tNOT_EXECUTED\n"),
    ] {
        assert!(std::panic::catch_unwind(|| backends_from(&bad)).is_err(), "accepted: {bad:?}");
    }
}

#[test]
fn detector_ignores_comments_and_strings() {
    let d = detected("// define class X throws 9007199254740993\nfnc f() -> int { return 1; }\n");
    assert!(d.is_empty(), "{d:?}");
    let d = detected("fnc f() -> int { return 9007199254740993; }\n");
    assert!(d.contains("int64_exact"));
    let d = detected("fnc f() -> int { return 9007199254740992; }\n");
    assert!(!d.contains("int64_exact"), "2^53 itself is still exact");
    let d = detected("fnc u32_x() -> int { return 1; }\n");
    assert!(d.is_empty(), "digits inside identifiers are not literals");
}

#[test]
fn detector_recognizes_extension_methods() {
    let d = detected("pub extension mtd (int self) is_even(): bool { return true; }\n");
    assert!(d.contains("extension_methods"));
    let d = detected("// extension mtd (int self)\npub mtd (Box self) get(): int { return 1; }\n");
    assert!(d.is_empty(), "{d:?}");
}

#[test]
fn detector_recognizes_hoisted_declaration_and_receiver_spellings() {
    let d = detected("define pub class Box<T> as\nend\npub mtd (mut self: Box<T>) replace() -> void {}\n");
    assert!(d.contains("classes"));
    assert!(d.contains("mutable_receivers"));
    let d = detected("pub define class Buffer as\n  pub append(mut self)(int v): bool { return true; }\nend\n");
    assert!(d.contains("classes"));
    assert!(d.contains("mutable_receivers"));
}

// Finite exhaustive check of the actual ship predicate over every nonempty
// subset of specialized domains, all layer choices and actor/hot-load bits.
#[test]
fn mini_domain_exclusion_exhaustive() {
    let c = load();
    let b = &c.backends["mini"];
    for layer in LAYERS {
        for mask in 1..(1usize << DOMAINS.len()) {
            let domains: BTreeSet<String> = DOMAINS.iter().enumerate()
                .filter(|(i, _)| mask & (1 << i) != 0)
                .map(|(_, d)| d.to_string()).collect();
            for features in 0..4 {
                let requires: BTreeSet<String> = ACTOR_ONLY.iter().enumerate()
                    .filter(|(i, _)| features & (1 << i) != 0)
                    .map(|(_, f)| f.to_string()).collect();
                let m = Module { layer: layer.into(), requires, domains: domains.clone() };
                assert_eq!(ships("mini", b, &m), layer != "actor" && mask == 1 && features == 0);
            }
        }
    }
}

#[test]
fn scientific_strided_ranges_require_exact_integer_and_exclude_mini() {
    let c=load();
    let p="stdlib/core/strided_ranges.atto";
    let m=&c.modules[p];
    assert!(m.requires.contains("int64_exact"));
    assert_eq!(m.domains,BTreeSet::from(["scientific".to_string()]));
    assert!(!ship_set(&c,"mini").contains(p));
}

// Shared sources import other shared units only as
//   import module <unit> from <layer>.<unit>;
// or, when the unit declares no module, with `namespace` in place of `module`.
// The rs, Java, LLVM and .NET registries all resolve atto.<layer>/<unit>
// (atto-spec static-imports-v2 §1: a compatibility spelling of the dotted
// canonical <layer>.<unit>, which Java/LLVM/.NET do not resolve yet). rs
// rejects a legacy `module` binding that differs from the unit name. A
// repository path such as "stdlib/core/x.atto" resolves on no backend.
fn import_clauses(src: &str) -> Vec<(String, String)> {
    src.lines()
        .map(str::trim_start)
        .filter(|l| l.starts_with("import "))
        .map(|l| {
            let words: Vec<&str> = l.split_whitespace().collect();
            let last = words.last().copied().unwrap_or_default();
            let selector = last.strip_suffix(';').unwrap_or_else(|| panic!("import without `;`: {l}"));
            // `module <unit> as <alias>` is only for a unit that declares a module
            // of the same name, such as std/policy/io importing core/io.
            // A file without a module may have the name of the namespace that it imports,
            // as alloc/reactive does.
            let renamed = words.len() == 7
                && words[3] == "as"
                && words[5] == "from"
                && (words[1] == "namespace" || declared_module(src) == Some(words[2]));
            assert!(
                matches!(words[1], "module" | "namespace") && words.len() == 5 && words[3] == "from"
                    || matches!(words[1], "module" | "namespace") && renamed,
                "shared import must be `import module|namespace <unit> from <layer>.<unit>;`: {l}"
            );
            (words[2].to_string(), selector.to_string())
        })
        .collect()
}

fn selector_path(selector: &str) -> Option<(String, String)> {
    let (layer, unit) = selector.split_once('.')?;
    let ok = LAYERS.contains(&layer)
        && !unit.is_empty()
        && unit.len() <= 64
        && unit.as_bytes()[0].is_ascii_lowercase()
        && unit.bytes().all(|b| b.is_ascii_lowercase() || b.is_ascii_digit() || b == b'_');
    ok.then(|| (unit.to_string(), format!("stdlib/{layer}/{unit}.atto")))
}

#[test]
fn shared_imports_use_unit_bound_compiler_selectors() {
    let c = load();
    for p in c.modules.keys() {
        let mut resolved = Vec::new();
        for (binding, selector) in import_clauses(&read(&root().join(p))) {
            let (unit, path) = selector_path(&selector)
                .unwrap_or_else(|| panic!("{p}: import {selector:?} is not <layer>.<unit>"));
            assert_eq!(binding, unit, "{p}: module binding must equal the unit name");
            assert!(c.modules.contains_key(&path), "{p}: imports {path}, not a shared stdlib unit");
            resolved.push(path);
        }
        let mut declared = c.layers[p].1.clone();
        resolved.sort();
        declared.sort();
        assert_eq!(resolved, declared, "{p}: source imports differ from library-layers-v1.json");
    }
}

#[test]
fn selector_rule_wants_a_name_with_dots() {
    assert_eq!(
        selector_path("core.byte_bounds"),
        Some(("byte_bounds".into(), "stdlib/core/byte_bounds.atto".into()))
    );
    for bad in [
        "stdlib/core/byte_bounds.atto", "./byte_bounds.atto", "core/byte_bounds", "atto.core/byte_bounds",
        "\"core.byte_bounds\"", "kernel.x", "core.", "core.Byte", "core.a.b", "core..x", "ores.core.x",
    ] {
        assert_eq!(selector_path(bad), None, "accepted {bad}");
    }
    // A binding that differs from the unit is caught by the main test.
    for bad in [
        "import module byte_bounds from core.byte_bounds",
        "import fnc byte_bounds from core.byte_bounds;",
        "import module byte_bounds as b from core.byte_bounds;",
    ] {
        assert!(std::panic::catch_unwind(|| import_clauses(bad)).is_err(), "accepted {bad}");
    }
}

#[test]
fn an_import_may_be_renamed_only_on_a_name_clash() {
    let import = "import module io as core_io from core.io;\n";
    let clash = format!("{import}define module io as\nend\n");
    assert_eq!(import_clauses(&clash), [("io".to_string(), "core.io".to_string())]);
    let other = format!("{import}define module other as\nend\n");
    assert!(std::panic::catch_unwind(|| import_clauses(&other)).is_err());
}

/// Public functions and methods. A method is `pub mtd (receiver) name(`, or
/// `pub name(` inside a class. A class that a module does not export has none.
fn declared_functions(source: &str) -> BTreeSet<String> {
    let in_module = declared_module(source).is_some();
    let mut private_class: Option<usize> = None;
    source
        .lines()
        .filter(|line| {
            let indent = line.len() - line.trim_start().len();
            if in_module && line.trim_start().starts_with("define class ") {
                private_class = Some(indent);
            }
            let hidden = private_class.is_some();
            if line.trim() == "end" && private_class == Some(indent) {
                private_class = None;
            }
            !hidden
        })
        .filter_map(|line| line.trim_start().strip_prefix("pub "))
        .filter(|rest| !rest.starts_with("val ") && !rest.starts_with("let "))
        .filter_map(|rest| match rest.trim_start_matches("extension ").strip_prefix("mtd (") {
            Some(method) => method.split_once(')').map(|(_, name)| name),
            None => Some(rest.trim_start_matches("static ").trim_start_matches("susp ").trim_start_matches("fnc ")),
        })
        .filter_map(|rest| rest.split_once('(').map(|(name, _)| name))
        .map(|name| name.split('<').next().unwrap_or(name).trim().to_string())
        .filter(|name| name != "constructor" && name.chars().all(|c| c.is_ascii_alphanumeric() || c == '_'))
        .collect()
}

/// The name after `define module`, which is not always the file name.
fn declared_module(source: &str) -> Option<&str> {
    source.lines().find_map(|line| {
        let line = line.trim();
        let named = ["define module ", "define pub module ", "pub define module "];
        named.iter().find_map(|prefix| line.strip_prefix(prefix))?.split_whitespace().next()
    })
}

/// Whole programs, for what does not fit into the one guest of a unit.
fn library_programs(root: &Path) -> String {
    let folder = root.join("tests/fixtures/library-programs");
    let mut files = BTreeSet::new();
    stdlib_files(&folder, &folder, &mut files);
    files.iter().map(|file| fs::read_to_string(folder.join(file)).expect("library program")).collect()
}

/// A guest or a library program calls every public function of a unit, so a new export cannot
/// ship without an executable check. This test never runs the guest.
#[test]
fn guest_fixtures_call_every_public_function() {
    let root = Path::new(".");
    let mut seen = BTreeSet::new();
    let mut uncalled = Vec::new();
    let programs = library_programs(root);
    let layers = ["core", "alloc", "std", "actor"];
    let guests = root.join("tests/fixtures/guests");
    let mut files = BTreeSet::new();
    stdlib_files(&guests, &guests, &mut files);
    let stdlib = root.join("stdlib");
    let mut units = BTreeSet::new();
    stdlib_files(&stdlib, &stdlib, &mut units);
    for file in files {
        // <name>.atto, or <layer>/<name>.atto when two layers share a name.
        // A unit may sit in a folder below its layer, such as std/incremental.
        let path = guests.join(&file);
        let named = Path::new(&file).with_extension("");
        let guest = fs::read_to_string(&path).expect("guest source");
        let sources: Vec<String> = if layers.iter().any(|layer| named.starts_with(layer)) {
            fs::read_to_string(root.join("stdlib").join(&named).with_extension("atto")).into_iter().collect()
        } else {
            let named_alike = |unit: &&String| {
                Path::new(unit.as_str()).file_name() == path.file_name()
                    && layers.iter().any(|layer| Path::new(unit.as_str()).starts_with(layer))
            };
            let alike: Vec<&String> = units.iter().filter(named_alike).collect();
            // A unit directly in its layer goes before one in a folder below it.
            let direct: Vec<&String> = alike.iter().copied().filter(|unit| Path::new(unit.as_str()).components().count() == 2).collect();
            let chosen = if direct.is_empty() { alike } else { direct };
            chosen.iter().filter_map(|unit| fs::read_to_string(stdlib.join(unit)).ok()).collect()
        };
        assert_eq!(sources.len(), 1, "{}: a guest names exactly one shared unit", named.display());
        let unit = path.file_stem().and_then(|s| s.to_str()).expect("unit name").to_string();
        let public = declared_functions(&sources[0]);
        // A catalog of units of measure has no functions.
        let catalog = sources[0].lines().any(|line| line.starts_with("define unit "));
        assert!(catalog || !public.is_empty(), "{unit}: no public function found");
        let module = declared_module(&sources[0]);
        for name in &public {
            // Through a module, a value or a class.
            let called = guest.contains(&format!(".{name}("))
                || guest.contains(&format!(".{name}<"))
                || (module.is_none() && guest.contains(&format!("{name}(")))
                || module.is_some_and(|module| programs.contains(&format!("{module}.{name}("))
                    || programs.contains(&format!("{module}.{name}<")));
            if !called {
                uncalled.push(format!("{unit}.{name}"));
            }
        }
        // A guest that awaits has a suspending main.
        let main = ["pub fnc main(): int", "pub susp fnc main(): int"];
        assert!(main.iter().any(|m| guest.contains(m)), "{unit}: guest has no main");
        seen.insert(unit);
    }
    assert!(uncalled.is_empty(), "no guest calls {uncalled:?}");
    for unit in ["ascii", "bits", "hash", "integer", "log", "math", "vec"] {
        assert!(seen.contains(unit), "{unit}: guest fixture is missing");
    }
}

#[test]
fn declared_module_reads_the_name_in_the_source() {
    assert_eq!(declared_module("// x\ndefine module ProcessPolicy as\n"), Some("ProcessPolicy"));
    assert_eq!(declared_module("define pub module json_text as\n"), Some("json_text"));
    assert_eq!(declared_module("pub fnc a(): int {"), None);
}

#[test]
fn declared_functions_reads_only_public_functions() {
    let found = declared_functions("  pub fnc a(): int {\nfnc b(): int {\npub fnc c(int x): int {\npub susp fnc d(): int {");
    assert_eq!(found.into_iter().collect::<Vec<_>>(), ["a", "c", "d"]);
    let methods = declared_functions(concat!(
        "pub mtd (mut self: Vec<T>) push(take! T item) -> void {\n",
        "  pub static fnc open(int id): X {\n  pub append(mut self)(int v): bool {\n",
        "  pub constructor(int n) {\n  pub val int kind;\n  pub define class E as\n",
        "pub fnc boxed<T>(take! T value) -> OwnedBox<T> {\nprivate hidden(): int {",
    ));
    assert_eq!(methods.into_iter().collect::<Vec<_>>(), ["append", "boxed", "open", "push"]);
    let hidden = declared_functions(concat!(
        "define module m as\n  define class Block as\n    pub token(): int { return 1; }\n  end\n",
        "  pub define class Heap as\n    pub size(): int { return 1; }\n  end\nend\n",
    ));
    assert_eq!(hidden.into_iter().collect::<Vec<_>>(), ["size"]);
}
