//! Fixtures are real atto-source.rs output: `pay.*` from the coverage branch
//! head (branch probes keyed `fn/coverage/N`), `pay-guardkeys.*` from the
//! guard-keyed variant (`fn/g<n>`). Both are one compile each (map + facts).

use atto_hooks_conform::*;
use serde_json::Value;

fn fx(n: &str) -> String {
    std::fs::read_to_string(std::path::Path::new(env!("CARGO_MANIFEST_DIR")).join("tests/fixtures").join(n)).unwrap()
}
fn json(n: &str) -> Value { serde_json::from_str(&fx(n)).unwrap() }

#[test]
fn key_grammar() {
    assert!(is_function_key("process/1") && is_function_key("Counter.receive/1") && is_function_key("f/2~3"));
    assert!(is_function_key("$lambda_0/2") && is_site_key("$lambda_2_1/0/site/3") && !is_function_key("$/0") && !is_function_key("$$x/0"));
    assert!(!is_function_key("process") && !is_function_key("1x/1") && !is_function_key("f/2~03"));
    assert!(is_site_key("process/1/site/0") && is_site_key("f/2~1/site/12"));
    assert!(!is_site_key("process/1/site/01") && !is_site_key("process/1/coverage/3"));
    assert!(is_guard_key("charge/2/g0") && !is_guard_key("charge/2/g"));
}

#[test]
fn inventory_of_real_facts() {
    let inv = inventory(&fx("pay.facts.jsonl")).unwrap();
    assert!(inv.errors.is_empty(), "{:?}", inv.errors);
    assert_eq!(inv.unit, "src/pay.atto");
    assert!(inv.keys.contains_key("charge/2") && inv.keys.contains_key("charge/2/site/1") && inv.keys.contains_key("charge/2/g0"));
}

#[test]
fn guard_keyed_map_reaches_l2() {
    let (r, ok) = check_map(&json("pay-guardkeys.map.json"), &inventory(&fx("pay-guardkeys.facts.jsonl")).unwrap());
    assert!(ok, "{r:#}");
    assert_eq!(r["level"], "L2");
    assert_eq!(r["positional_sites"], 1, "only the implicit else has no static entity");
    assert_eq!(r["l3"], "NOT_EXECUTED");
}

#[test]
fn synthetic_event_keys_are_unmapped_not_errors() {
    // The older #897 map keyed *branch arms* as `fn/coverage/N`. That spelling is
    // valid only for hooks with no static entity, so arms lose their L2 join:
    // they count as unmapped. The adopted compiler keys arms by guard.
    let (r, ok) = check_map(&json("pay.map.json"), &inventory(&fx("pay.facts.jsonl")).unwrap());
    assert!(ok, "{r:#}");
    assert_eq!(r["by_kind"]["branch"]["positional"], 5, "all five arms unmapped: {r:#}");
    assert!(is_synthetic_event_key("sign/1/coverage/6") && !is_synthetic_event_key("sign/1/coverage/06"));
}

#[test]
fn adopted_compiler_keys_arms_by_guard() {
    // atto-source.rs adopt/tool-hooks-v1: arms `fn/g<n>`, implicit else synthetic.
    let (r, ok) = check_map(&json("sign-adopted.map.json"), &inventory(&fx("sign-adopted.facts.jsonl")).unwrap());
    assert!(ok, "{r:#}");
    assert_eq!(r["level"], "L2");
    assert_eq!(r["by_kind"]["branch"]["keyed"], 2);
    assert_eq!(r["by_kind"]["branch"]["positional"], 1);
}

#[test]
fn position_mismatch_and_foreign_unit_are_errors() {
    let mut m = json("pay-guardkeys.map.json");
    m["sites"][1]["line"] = Value::from(999);
    m["sites"][2]["semantic_id"] = Value::from("src/other.atto::main/0");
    let (r, ok) = check_map(&m, &inventory(&fx("pay-guardkeys.facts.jsonl")).unwrap());
    assert!(!ok);
    let s = r["errors"].to_string();
    assert!(s.contains("inventory says") && s.contains("not in unit"), "{s}");
}

#[test]
fn capability_manifest_rules() {
    let (r, ok) = check_capabilities(&json("rs-capabilities.json"));
    assert!(ok, "{r:#}");
    assert_eq!(r["tools"]["coverage"]["manifest_supports"], "L2");
    assert_eq!(r["tools"]["profiler"]["manifest_supports"], "L0");
    // Claiming profiler L2 without its required hooks is refused.
    let mut m = json("rs-capabilities.json");
    m["tools"]["profiler"] = serde_json::json!({"modes": ["aot_dormant"], "level": "L2"});
    let (r, ok) = check_capabilities(&m);
    assert!(!ok);
    assert!(r["errors"].to_string().contains("fn.exit.normal"), "{r:#}");
    // Unknown hooks, bad modes and L0-with-modes are refused.
    let mut m = json("rs-capabilities.json");
    m["hooks"]["fn.teleport"] = Value::from("supported");
    m["tools"]["debugger"] = serde_json::json!({"modes": ["warp"], "level": "L0"});
    let (r, ok) = check_capabilities(&m);
    assert!(!ok);
    let s = r["errors"].to_string();
    assert!(s.contains("unknown hook") && s.contains("invalid mode") && s.contains("L0 exactly"), "{s}");
}

#[test]
fn derived_ids_are_deterministic_and_distinct() {
    let f = function_id("src/pay.atto", "charge/2");
    assert_eq!(f.len(), 32);
    assert_eq!(f, function_id("src/pay.atto", "charge/2"));
    assert_ne!(f, function_id("src/other.atto", "charge/2"));
    let p1 = probe_id(&f, "stmt", "charge/2/site/1");
    assert_ne!(p1, probe_id(&f, "stmt", "charge/2/site/2"));
    assert_ne!(p1, probe_id(&f, "fn.enter", "charge/2/site/1"));
}

#[test]
fn every_catalogue_hook_is_consumed_and_well_formed() {
    let c = contract();
    let tools: Vec<&str> = c["tools"].as_array().unwrap().iter().filter_map(Value::as_str).collect();
    for (h, d) in c["hooks"].as_object().unwrap() {
        let req = d["required_for"].as_array().unwrap();
        assert!(!req.is_empty(), "{h} has no consumer");
        assert!(req.iter().all(|t| tools.contains(&t.as_str().unwrap())), "{h}");
        assert!(matches!(d["site"].as_str(), Some("function" | "statement" | "guard" | "positional")), "{h}");
    }
}

#[test]
fn per_tool_hook_status() {
    let mut m = json("rs-capabilities.json");
    // A hook supported for index only keeps index at L2 but blocks coverage L2.
    m["hooks"]["error.throw"] = serde_json::json!({"index": "supported", "coverage": "unsupported", "*": "unsupported"});
    m["tools"]["coverage"] = serde_json::json!({"modes": ["aot"], "level": "L1"});
    let (r, ok) = check_capabilities(&m);
    assert!(ok, "{r:#}");
    assert_eq!(r["tools"]["coverage"]["manifest_supports"], "L1");
    assert!(r["tools"]["coverage"]["missing_required_hooks"].to_string().contains("error.throw"), "{r:#}");
    // Claiming coverage L2 with it is refused.
    m["tools"]["coverage"]["level"] = Value::from("L2");
    let (_, ok) = check_capabilities(&m);
    assert!(!ok);
    // "*" is the fallback; unknown tools and bad statuses in the map are refused.
    m["tools"]["coverage"]["level"] = Value::from("L1");
    m["hooks"]["error.throw"] = serde_json::json!({"*": "supported"});
    m["hooks"]["stmt"] = serde_json::json!({"warp": "supported", "index": "maybe"});
    let (r, ok) = check_capabilities(&m);
    assert!(!ok);
    let s = r["errors"].to_string();
    assert!(s.contains("unknown tool 'warp'") && s.contains("stmt'.index"), "{s}");
    assert!(!r["tools"]["index"]["missing_required_hooks"].to_string().contains("error.throw"), "{r:#}");
}

#[test]
fn rs_manifest_covers_error_hooks_but_has_no_actor_event_probe() {
    // Real `attoc --instrument-capabilities` output: coverage counts every
    // required hook. Receive bodies count as functions and statements, but there
    // is no probe specific to spawn, send or receive.
    let (r, ok) = check_capabilities(&json("rs-capabilities-honest.json"));
    assert!(ok, "{r:#}");
    assert_eq!(r["tools"]["index"]["manifest_supports"], "L2");
    assert_eq!(r["tools"]["coverage"]["manifest_supports"], "L2");
    let m = json("rs-capabilities-honest.json");
    let hooks = m["hooks"].as_object().unwrap();
    assert_eq!(hook_status(hooks, "error.catch", "coverage"), Some("supported"));
    assert_eq!(hook_status(hooks, "error.catch", "index"), Some("unsupported"));
    assert_eq!(hook_status(hooks, "actor.receive", "coverage"), Some("unsupported"));
}

#[test]
fn java_manifest_declares_partial_index_and_coverage_without_error_hooks() {
    // Real `--instrument-capabilities` output of atto-source.java (#3937, #3956, #4115).
    let m = json("java-capabilities.json");
    let (r, ok) = check_capabilities(&m);
    assert!(ok, "{r:#}");
    // The direct compiler and the evaluator are separate coverage profiles.
    assert_eq!(m["tools"]["coverage"]["modes"], serde_json::json!(["aot", "jit"]));
    assert_eq!(r["tools"]["index"]["manifest_supports"], "L1");
    assert_eq!(r["tools"]["coverage"]["manifest_supports"], "L1");
    for t in ["profiler", "debugger", "tracer"] {
        assert_eq!(r["tools"][t]["manifest_supports"], "L0", "{t}");
    }
}

#[test]
fn cranelift_manifest_declares_aot_coverage_and_call_counts() {
    // Real `--instrument-capabilities` output of atto-source.cranelift (#1206, #1239, #1248, #1258, #1264, #1273, #1300, #1303, #1304, #1538).
    let m = json("cranelift-capabilities.json");
    let (r, ok) = check_capabilities(&m);
    assert!(ok, "{r:#}");
    assert_eq!(m["tools"]["coverage"]["modes"], serde_json::json!(["aot"]));
    assert_eq!(r["tools"]["index"]["manifest_supports"], "L1");
    assert_eq!(r["tools"]["coverage"]["manifest_supports"], "L1");
    assert_eq!(m["tools"]["profiler"]["modes"], serde_json::json!(["aot"]));
    assert_eq!(r["tools"]["profiler"]["manifest_supports"], "L1");
    assert_eq!(m["tools"]["debugger"]["modes"], serde_json::json!(["aot_dormant"]));
    assert_eq!(r["tools"]["debugger"]["manifest_supports"], "L1");
    assert_eq!(r["tools"]["tracer"]["manifest_supports"], "L0");
}

#[test]
fn atto_llvm_manifest_declares_what_cranelift_has() {
    // Real `atto-llvm --instrument-capabilities` output of atto-source.llvm (#2843, #3110, #3116).
    let m = json("atto-llvm-capabilities.json");
    let (r, ok) = check_capabilities(&m);
    assert!(ok, "{r:#}");
    assert_eq!(m["tools"]["debugger"]["modes"], serde_json::json!(["aot_dormant"]));
    assert_eq!(r["tools"]["debugger"]["manifest_supports"], "L1");
    for t in ["index", "coverage", "profiler"] {
        assert_eq!(m["tools"][t]["modes"], serde_json::json!(["aot"]), "{t}");
        assert_eq!(r["tools"][t]["manifest_supports"], "L1", "{t}");
    }
    assert_eq!(r["tools"]["tracer"]["manifest_supports"], "L0");
    // It has the front end of Cranelift, so its hooks are the same.
    assert_eq!(m["hooks"], json("cranelift-capabilities.json")["hooks"]);
}

#[test]
fn llvm_manifest_declares_aot_coverage_without_error_hooks() {
    // Real `--instrument-capabilities` output of atto-source.llvm (#2507, #2682).
    let m = json("llvm-capabilities.json");
    let (r, ok) = check_capabilities(&m);
    assert!(ok, "{r:#}");
    assert_eq!(m["tools"]["coverage"]["modes"], serde_json::json!(["aot"]));
    assert_eq!(r["tools"]["index"]["manifest_supports"], "L1");
    assert_eq!(r["tools"]["coverage"]["manifest_supports"], "L1");
    for t in ["profiler", "debugger", "tracer"] {
        assert_eq!(r["tools"][t]["manifest_supports"], "L0", "{t}");
    }
}

#[test]
fn net_manifest_declares_aot_coverage_and_call_counts() {
    // Real `--instrument-capabilities` output of atto-source.net (#1616, #1634, #1635, #1643).
    let m = json("net-capabilities.json");
    let (r, ok) = check_capabilities(&m);
    assert!(ok, "{r:#}");
    assert_eq!(r["tools"]["index"]["manifest_supports"], "L1");
    assert_eq!(m["hooks"]["stmt"], serde_json::json!({"*": "unsupported", "index": "partial", "coverage": "supported"}));
    assert_eq!(m["tools"]["coverage"]["modes"], serde_json::json!(["aot"]));
    assert_eq!(r["tools"]["coverage"]["manifest_supports"], "L1");
    assert_eq!(m["tools"]["profiler"]["modes"], serde_json::json!(["aot"]));
    assert_eq!(r["tools"]["profiler"]["manifest_supports"], "L1");
    for t in ["debugger", "tracer"] {
        assert_eq!(r["tools"][t]["manifest_supports"], "L0", "{t}");
    }
}
