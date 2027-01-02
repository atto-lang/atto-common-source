//! Conformance checks for `atto.tool-hooks.v1` (docs/TOOL_HOOKS_V1.md).
//!
//! The checks are mechanical: L1 (artifacts well-formed) and L2 (identities
//! exact). L3 (semantics executed on a corpus) needs run receipts and is
//! reported as `NOT_EXECUTED`; this crate never claims it.

use std::collections::{BTreeMap, BTreeSet};

use serde_json::{json, Value};
use sha2::{Digest, Sha256};

pub mod compare;

pub const CONTRACT: &str = include_str!("../../../contracts/v1/tool-hooks-v1.json");

pub fn contract() -> Value {
    serde_json::from_str(CONTRACT).expect("embedded contract is valid JSON")
}

/// Source names start with a letter or `_`; a leading `$` marks a body the
/// compiler synthesized (e.g. a lifted lambda, `$lambda_0`).
fn is_name(s: &str) -> bool {
    let mut c = s.strip_prefix('$').unwrap_or(s).chars();
    matches!(c.next(), Some(ch) if ch.is_ascii_alphabetic() || ch == '_')
        && c.all(|ch| ch.is_ascii_alphanumeric() || matches!(ch, '_' | '.' | '$'))
}

fn is_ordinal(s: &str) -> bool {
    !s.is_empty() && s.bytes().all(|b| b.is_ascii_digit()) && (s == "0" || !s.starts_with('0'))
}

/// `<qname>/<arity>` with an optional overload suffix `~<n>`.
pub fn is_function_key(k: &str) -> bool {
    let Some((name, rest)) = k.rsplit_once('/') else { return false };
    let arity = rest.split_once('~').map_or(rest, |(a, n)| if is_ordinal(n) { a } else { "x" });
    is_name(name) && !arity.is_empty() && arity.bytes().all(|b| b.is_ascii_digit())
}

/// `<fn>/site/<n>`
pub fn is_site_key(k: &str) -> bool {
    k.rsplit_once("/site/").is_some_and(|(f, n)| is_function_key(f) && is_ordinal(n))
}

/// `<fn>/g<n>`
pub fn is_guard_key(k: &str) -> bool {
    k.rsplit_once("/g").is_some_and(|(f, n)| is_function_key(f) && is_ordinal(n))
}

/// `<fn>/coverage/<n>`: synthetic per-body event ordinal for a hook with no
/// static entity (implicit else, cleanup, catch). Always unmapped.
pub fn is_synthetic_event_key(k: &str) -> bool {
    k.rsplit_once("/coverage/").is_some_and(|(f, n)| is_function_key(f) && is_ordinal(n))
}

/// Derived compatibility ids (runtime/v1 instrumentation contract).
pub fn function_id(unit: &str, function_key: &str) -> String {
    hex32(&format!("atto-function-v1\0{unit}\0{function_key}"))
}

pub fn probe_id(function_id: &str, hook: &str, site_key: &str) -> String {
    hex32(&format!("atto-probe-v1\0{function_id}\0{hook}\0{site_key}"))
}

fn hex32(s: &str) -> String {
    Sha256::digest(s.as_bytes()).iter().map(|b| format!("{b:02x}")).collect::<String>()[..32].to_string()
}

fn is_status(s: &str) -> bool { matches!(s, "supported" | "unsupported" | "partial") }

/// Status of `hook` for `tool`: a plain string applies to every tool; a map is
/// looked up by tool name, then `"*"`. Absent means unsupported (I8).
pub fn hook_status<'a>(declared: &'a serde_json::Map<String, Value>, hook: &str, tool: &str) -> Option<&'a str> {
    match declared.get(hook)? {
        Value::String(s) => Some(s.as_str()),
        Value::Object(m) => m.get(tool).or_else(|| m.get("*")).and_then(Value::as_str),
        _ => None,
    }
}

/// Validate a compiler capability manifest. Returns (report, ok).
pub fn check_capabilities(manifest: &Value) -> (Value, bool) {
    let c = contract();
    let mut errors: Vec<String> = Vec::new();
    let tools: BTreeSet<String> = c["tools"].as_array().unwrap().iter().filter_map(Value::as_str).map(str::to_string).collect();
    let modes: BTreeSet<&str> = c["modes"].as_array().unwrap().iter().filter_map(Value::as_str).collect();
    let hooks = c["hooks"].as_object().unwrap();
    if manifest["schema"] != c["capability_schema"] { errors.push(format!("schema must be {}", c["capability_schema"])); }
    if manifest["contract"] != c["schema"] { errors.push(format!("contract must be {}", c["schema"])); }
    if manifest["backend"].as_str().is_none_or(str::is_empty) { errors.push("backend is required".into()); }
    let declared = manifest["hooks"].as_object().cloned().unwrap_or_default();
    for (h, v) in &declared {
        if !hooks.contains_key(h) { errors.push(format!("unknown hook '{h}'")); }
        match v {
            Value::String(s) if is_status(s) => {}
            Value::Object(per_tool) if !per_tool.is_empty() => {
                for (t, s) in per_tool {
                    if t != "*" && !tools.contains(t) { errors.push(format!("hook '{h}': unknown tool '{t}'")); }
                    if !s.as_str().is_some_and(is_status) { errors.push(format!("hook '{h}'.{t} must be supported | unsupported | partial")); }
                }
            }
            _ => errors.push(format!("hook '{h}' must be supported | unsupported | partial, or a per-tool map of those")),
        }
    }
    let mut verdicts = serde_json::Map::new();
    let empty = serde_json::Map::new();
    for (t, spec) in manifest["tools"].as_object().unwrap_or(&empty) {
        if !tools.contains(t) { errors.push(format!("unknown tool '{t}'")); continue; }
        let tool_modes: Vec<&str> = spec["modes"].as_array().map(|a| a.iter().filter_map(Value::as_str).collect()).unwrap_or_default();
        for m in &tool_modes {
            if !modes.contains(m) || *m == "none" { errors.push(format!("tool '{t}': invalid mode '{m}'")); }
        }
        let level = spec["level"].as_str().unwrap_or("");
        if !matches!(level, "L0" | "L1" | "L2" | "L3") { errors.push(format!("tool '{t}': level must be L0..L3")); }
        if (level == "L0") != tool_modes.is_empty() { errors.push(format!("tool '{t}': L0 exactly when no modes are declared")); }
        // L2+ requires every hook this tool needs to be supported.
        let required: Vec<&String> = hooks.iter().filter(|(_, d)| d["required_for"].as_array().is_some_and(|a| a.iter().any(|x| x == t))).map(|(h, _)| h).collect();
        let missing: Vec<&&String> = required.iter().filter(|h| hook_status(&declared, h, t) != Some("supported")).collect();
        let structurally = if tool_modes.is_empty() { "L0" } else if missing.is_empty() { "L2" } else { "L1" };
        if matches!(level, "L2" | "L3") && !missing.is_empty() {
            errors.push(format!("tool '{t}' claims {level} but required hooks are not supported: {}", missing.iter().map(|h| h.as_str()).collect::<Vec<_>>().join(", ")));
        }
        verdicts.insert(t.clone(), json!({"claimed": level, "manifest_supports": structurally,
            "missing_required_hooks": missing, "l3": "NOT_EXECUTED (needs corpus run receipts)"}));
    }
    let ok = errors.is_empty();
    (json!({"ok": ok, "errors": errors, "tools": verdicts}), ok)
}

/// Keys and start positions from one unit's facts-v1 (the site inventory).
pub struct Inventory {
    pub unit: String,
    pub compiler: String,
    /// key -> (line, col, class)
    pub keys: BTreeMap<String, (i64, i64, &'static str)>,
    pub errors: Vec<String>,
}

pub fn inventory(facts_jsonl: &str) -> Result<Inventory, String> {
    let mut lines = facts_jsonl.lines().filter(|l| !l.trim().is_empty());
    let header: Value = serde_json::from_str(lines.next().ok_or("empty facts")?).map_err(|e| e.to_string())?;
    if header["schema"] != "atto-index-facts-v1" { return Err("not atto-index-facts-v1".into()); }
    let mut inv = Inventory {
        unit: header["unit"].as_str().unwrap_or("").to_string(),
        compiler: header["compiler"].as_str().unwrap_or("").to_string(),
        keys: BTreeMap::new(),
        errors: Vec::new(),
    };
    for l in lines {
        let v: Value = serde_json::from_str(l).map_err(|e| e.to_string())?;
        let (key, class, valid): (Option<&str>, &'static str, fn(&str) -> bool) = match v["kind"].as_str() {
            Some("function") => (v["id"].as_str(), "function", is_function_key),
            Some("site") => (v["id"].as_str(), "statement", is_site_key),
            Some("guard") => (v["id"].as_str(), "guard", is_guard_key),
            _ => continue,
        };
        let Some(key) = key else { continue }; // legacy unkeyed site
        if !valid(key) { inv.errors.push(format!("malformed {class} key '{key}'")); continue; }
        let pos = (v["line"].as_i64().unwrap_or(0), v["col"].as_i64().unwrap_or(0), class);
        if inv.keys.insert(key.to_string(), pos).is_some() { inv.errors.push(format!("duplicate key '{key}'")); }
    }
    Ok(inv)
}

/// L2 identity check of a tool map against the same-compilation inventory.
pub fn check_map(map: &Value, inv: &Inventory) -> (Value, bool) {
    let mut errors = inv.errors.clone();
    for f in ["source_tree", "artifact_sha256", "compiler_sha256", "config_sha256"] {
        if map["build"][f].as_str().is_none_or(str::is_empty) { errors.push(format!("map build identity lacks '{f}'")); }
    }
    let prefix = format!("{}::", inv.unit);
    let (mut keyed, mut positional) = (0usize, 0usize);
    let mut by_kind: BTreeMap<String, (usize, usize)> = BTreeMap::new();
    for (i, s) in map["sites"].as_array().cloned().unwrap_or_default().iter().enumerate() {
        let id = s["semantic_id"].as_str().unwrap_or("");
        let kind = s["kind"].as_str().unwrap_or("?").to_string();
        let e = by_kind.entry(kind.clone()).or_default();
        let Some(local) = id.strip_prefix(&prefix) else { errors.push(format!("site {i}: '{id}' is not in unit {}", inv.unit)); continue };
        if (local.contains('@') && local.contains('#')) || is_synthetic_event_key(local) {
            positional += 1;
            e.1 += 1;
            continue; // a hook with no static entity: reported unmapped, never guessed
        }
        keyed += 1;
        e.0 += 1;
        match inv.keys.get(local) {
            None => errors.push(format!("site {i}: key '{local}' is not in the same-compilation inventory")),
            Some((line, col, _)) => {
                if s["line"].as_i64() != Some(*line) || s["column"].as_i64() != Some(*col) {
                    errors.push(format!("site {i}: '{local}' at {}:{} but inventory says {line}:{col}", s["line"], s["column"]));
                }
            }
        }
    }
    let ok = errors.is_empty();
    (json!({"ok": ok, "level": if ok { "L2" } else { "L1" }, "unit": inv.unit, "compiler": inv.compiler,
        "inventory_keys": inv.keys.len(), "keyed_sites": keyed, "positional_sites": positional,
        "by_kind": by_kind.iter().map(|(k, (a, b))| (k.clone(), json!({"keyed": a, "positional": b}))).collect::<serde_json::Map<_, _>>(),
        "errors": errors, "l3": "NOT_EXECUTED"}), ok)
}
