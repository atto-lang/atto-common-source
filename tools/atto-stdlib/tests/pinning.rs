//! Ported from tests/test_shared_stdlib{,_hardening,_variants}.py (retired),
//! plus coverage for domain units, in-place outputs and the share ratio.

use atto_stdlib::{
    audit, parse_source, process, profile, ratio, render_lock, sha256, valid_output, Mode, LOCK,
};
use serde_json::{json, Value};
use std::fs;
use std::path::{Path, PathBuf};
use std::process::Command;
use std::sync::atomic::{AtomicUsize, Ordering};

const SOURCE: &str = "stdlib/core/cmp.atto";
const OUTPUT: &str = "library/core/cmp.atto";
const EXTENSION: &str = "vendor/atto-stdlib/extensions/core/cmp.atto.inc";
const CANONICAL: &[u8] = b"define module cmp as\n  pub fnc compare(): int { return 0; }\nend\n";
const LOCAL: &[u8] = b"  pub fnc local_compare(): int { return 1; }\n";
const VARIANT: &[u8] = b"define module cmp as\n  pub fnc local_compare(): int { return 1; }\nend\n";

static NEXT: AtomicUsize = AtomicUsize::new(0);

struct Fixture {
    dir: PathBuf,
    upstream: PathBuf,
    compiler: PathBuf,
}

impl Drop for Fixture {
    fn drop(&mut self) {
        let _ = fs::remove_dir_all(&self.dir);
    }
}

fn write(path: &Path, data: &[u8]) {
    fs::create_dir_all(path.parent().unwrap()).unwrap();
    fs::write(path, data).unwrap();
}

impl Fixture {
    fn new() -> Self {
        let dir = std::env::temp_dir().join(format!(
            "atto-stdlib-test-{}-{}",
            std::process::id(),
            NEXT.fetch_add(1, Ordering::SeqCst)
        ));
        let _ = fs::remove_dir_all(&dir);
        let f = Fixture {
            upstream: dir.join("common"),
            compiler: dir.join("compiler"),
            dir,
        };
        fs::create_dir_all(&f.upstream).unwrap();
        fs::create_dir_all(&f.compiler).unwrap();
        f.git(&["init", "-q"]);
        write(&f.upstream.join(SOURCE), CANONICAL);
        f.commit();
        f
    }

    fn git(&self, args: &[&str]) {
        let ok = Command::new("git")
            .arg("-C")
            .arg(&self.upstream)
            .args(args)
            .output()
            .unwrap();
        assert!(
            ok.status.success(),
            "{}",
            String::from_utf8_lossy(&ok.stderr)
        );
    }

    fn commit(&self) {
        self.git(&["add", "-A"]);
        self.git(&[
            "-c",
            "user.name=Test",
            "-c",
            "user.email=test@example.invalid",
            "commit",
            "-qm",
            "update",
            "--allow-empty",
        ]);
    }

    fn lock(&self, units: Value) {
        write(
            &self.compiler.join(LOCK),
            json!({"version": 1, "upstream": null, "units": units})
                .to_string()
                .as_bytes(),
        );
    }

    fn sync(&self) -> Result<(), String> {
        self.sync_in(&self.compiler)
    }

    fn sync_in(&self, root: &Path) -> Result<(), String> {
        process(root, Some(&self.upstream), &Mode::Sync("HEAD".into()))
            .map(|_| ())
            .map_err(|e| e.0)
    }

    fn check(&self, upstream: bool) -> Result<(), String> {
        process(
            &self.compiler,
            upstream.then_some(self.upstream.as_path()),
            &Mode::Check,
        )
        .map(|_| ())
        .map_err(|e| e.0)
    }

    fn read(&self, rel: &str) -> Vec<u8> {
        fs::read(self.compiler.join(rel)).unwrap()
    }

    fn lock_json(&self) -> Value {
        serde_json::from_slice(&self.read(LOCK)).unwrap()
    }
}

// ------------------------------------------------ test_shared_stdlib.py

#[test]
fn whole_source_pins_git_bytes_instead_of_working_copy() {
    let f = Fixture::new();
    write(&f.upstream.join(SOURCE), b"dirty working copy\n");
    f.lock(json!([{"source": SOURCE, "output": OUTPUT}]));
    f.sync().unwrap();
    assert_eq!(f.read(OUTPUT), CANONICAL);
    f.check(false).unwrap();
    f.check(true).unwrap();
}

#[test]
fn module_wrap_preserves_flat_source_bytes_and_pins_the_result() {
    let f = Fixture::new();
    let flat = b"pub fnc compare(): int { return 0; }\n";
    write(&f.upstream.join(SOURCE), flat);
    f.commit();
    f.lock(json!([{"source": SOURCE, "output": OUTPUT, "module_wrap": true}]));
    f.sync().unwrap();
    assert_eq!(
        f.read(OUTPUT),
        [b"define module cmp as\n".as_slice(), flat, b"end\n"].concat()
    );
    assert_eq!(f.lock_json()["units"][0]["module_wrap"], true);
    f.check(true).unwrap();
    assert_eq!(ratio(&f.compiler).unwrap().local_lines, 2);
    f.lock(json!([{"source": SOURCE, "output": OUTPUT, "module_wrap": true, "variant_reason": "local"}]));
    assert!(f.sync().unwrap_err().contains("module_wrap"));
    f.lock(json!([{"source": SOURCE, "output": OUTPUT, "module_wrap": false}]));
    assert!(f.sync().unwrap_err().contains("module_wrap"));
}

#[test]
fn audit_uses_committed_bytes_and_enforces_trusted_upstream_and_layer_floor() {
    let f = Fixture::new();
    let git = |args: &[&str]| {
        let result = Command::new("git")
            .arg("-C")
            .arg(&f.compiler)
            .args(args)
            .output()
            .unwrap();
        assert!(
            result.status.success(),
            "{}",
            String::from_utf8_lossy(&result.stderr)
        );
    };
    f.git(&["branch", "prior"]);
    write(
        &f.upstream.join(SOURCE),
        b"// next revision\ndefine module cmp as\nend\n",
    );
    f.commit();
    f.lock(json!([{"source": SOURCE, "output": OUTPUT}]));
    f.sync().unwrap();
    write(
        &f.compiler.join("stdlib/policy/alloc/local.atto"),
        b"local policy\n",
    );
    write(
        &f.compiler.join("stdlib/policy/alloc/legacy.ores"),
        b"legacy policy\n",
    );
    write(
        &f.compiler.join("stdlib/actor/policy.atto"),
        b"local actor policy\n",
    );
    write(
        &f.compiler.join("stdlib/actor/guest_smoke.atto"),
        b"ignored test program\n",
    );
    write(
        &f.compiler.join("stdlib/tests/fixture.atto"),
        b"ignored fixture\n",
    );
    git(&["init", "-q"]);
    git(&["add", "-A"]);
    git(&[
        "-c",
        "user.name=Test",
        "-c",
        "user.email=test@example.invalid",
        "commit",
        "-qm",
        "pin",
    ]);
    write(&f.compiler.join(OUTPUT), b"wrong working copy\n");
    let audit_at = |upstream_ref, minimum, baseline| {
        audit::run(
            &f.compiler,
            audit::Options {
                revision: "HEAD",
                baseline,
                upstream: Some(&f.upstream),
                upstream_ref: Some(upstream_ref),
                require_lock: true,
                minimum,
            },
        )
    };
    let report = audit_at("HEAD", None, None).unwrap();
    assert!(report.contains("core files=1 shared_files=1"));
    assert!(report
        .lines()
        .any(|line| line.starts_with("alloc files=2 shared_files=0")));
    assert!(report.contains("std files=0"));
    assert!(report.contains("actor files=1 shared_files=0"));
    assert!(report.contains("atto_only_alloc files=1 shared_files=0"));
    assert!(report.contains("atto_only_core files=1 shared_files=1"));
    assert!(audit_at("prior", None, None)
        .unwrap_err()
        .0
        .contains("outside trusted upstream"));
    let floor = audit_at("HEAD", Some(50), None).unwrap_err().0;
    assert!(floor.contains("50% in alloc"));
    assert!(!floor.lines().last().unwrap().contains("actor"));
    let unchanged = audit_at("HEAD", None, Some("HEAD")).unwrap();
    assert!(unchanged.contains("baseline_atto_only_core files=1 shared_files=1"));
    write(&f.compiler.join("core/added.atto"), b"local growth\n");
    git(&["add", "core/added.atto"]);
    git(&[
        "-c",
        "user.name=Test",
        "-c",
        "user.email=test@example.invalid",
        "commit",
        "-qm",
        "add local core source",
    ]);
    assert!(audit_at("HEAD", None, Some("HEAD^"))
        .unwrap_err()
        .0
        .contains("coverage regressed in core"));
    git(&["add", OUTPUT]);
    git(&[
        "-c",
        "user.name=Test",
        "-c",
        "user.email=test@example.invalid",
        "commit",
        "-qm",
        "drift",
    ]);
    assert!(audit_at("HEAD", None, None)
        .unwrap_err()
        .0
        .contains("out of date"));
}

#[test]
fn extension_preserves_shared_body_and_detects_drift() {
    let f = Fixture::new();
    write(&f.compiler.join(EXTENSION), LOCAL);
    f.lock(json!([{"source": SOURCE, "output": OUTPUT, "extension": EXTENSION}]));
    f.sync().unwrap();
    let mut effective = CANONICAL[..CANONICAL.len() - 4].to_vec();
    effective.extend_from_slice(LOCAL);
    effective.extend_from_slice(b"end\n");
    assert_eq!(f.read(OUTPUT), effective);
    f.check(true).unwrap();
    for rel in [
        OUTPUT.to_string(),
        EXTENSION.to_string(),
        format!("vendor/atto-stdlib/upstream/{SOURCE}"),
    ] {
        let original = f.read(&rel);
        let mut drifted = original.clone();
        drifted.extend_from_slice(b"// drift\n");
        write(&f.compiler.join(&rel), &drifted);
        assert!(f.check(false).is_err(), "drift in {rel} not detected");
        write(&f.compiler.join(&rel), &original);
    }
    f.check(false).unwrap();
}

#[test]
fn check_against_upstream_rejects_misattributed_tree() {
    let f = Fixture::new();
    f.lock(json!([{"source": SOURCE, "output": OUTPUT}]));
    f.sync().unwrap();
    let mut lock = f.lock_json();
    lock["upstream"]["tree"] = json!("0".repeat(40));
    write(&f.compiler.join(LOCK), lock.to_string().as_bytes());
    let err = f.check(true).unwrap_err();
    assert!(err.contains("upstream tree differs"), "{err}");
}

#[test]
fn sync_retains_explicit_variant_and_checks_its_hash() {
    let f = Fixture::new();
    write(&f.compiler.join(OUTPUT), VARIANT);
    f.lock(
        json!([{"source": SOURCE, "output": OUTPUT, "variant_reason": "Target scalar primitive"}]),
    );
    f.sync().unwrap();
    assert_eq!(f.read(OUTPUT), VARIANT);
    f.check(true).unwrap();
    write(&f.compiler.join(OUTPUT), CANONICAL);
    assert!(f.check(false).is_err());
}

// ------------------------------------------------ test_shared_stdlib_hardening.py

fn hardening() -> Fixture {
    let f = Fixture::new();
    f.lock(json!([{"source": SOURCE, "output": SOURCE}]));
    f
}

#[test]
fn normal_sync_check_and_idempotence() {
    let f = hardening();
    f.sync().unwrap();
    let before = f.read(LOCK);
    f.sync().unwrap();
    assert_eq!(before, f.read(LOCK));
    f.check(false).unwrap();
    f.check(true).unwrap();
}

#[test]
fn duplicate_json_fields_rejected() {
    let f = hardening();
    write(
        &f.compiler.join(LOCK),
        br#"{"version":2,"version":1,"upstream":null,"units":[{"source":"stdlib/core/cmp.atto","output":"stdlib/core/cmp.atto"}]}"#,
    );
    let err = f.sync().unwrap_err();
    assert!(err.contains("duplicate lock field"), "{err}");
}

#[test]
fn boolean_and_float_versions_rejected() {
    let f = hardening();
    for version in [json!(true), json!(1.0), json!("1")] {
        write(
            &f.compiler.join(LOCK),
            json!({"version": version, "upstream": null, "units": [{"source": SOURCE, "output": SOURCE}]}).to_string().as_bytes(),
        );
        assert!(f.sync().is_err(), "version {version} accepted");
    }
}

#[test]
fn same_module_alias_cannot_be_selected_twice() {
    let f = Fixture::new();
    f.lock(json!([{"source": SOURCE, "output": SOURCE}, {"source": SOURCE, "output": OUTPUT}]));
    assert!(f.sync().is_err());
    assert!(!f.compiler.join(SOURCE).exists());
}

#[test]
fn unknown_field_rejected_before_writing() {
    let f = Fixture::new();
    f.lock(json!([{"source": SOURCE, "output": SOURCE, "unexpected": true}]));
    assert!(f.sync().is_err());
    assert!(!f.compiler.join(SOURCE).exists());
}

#[cfg(unix)]
#[test]
fn upstream_symlink_rejected() {
    let f = hardening();
    let p = f.upstream.join(SOURCE);
    fs::remove_file(&p).unwrap();
    std::os::unix::fs::symlink("relative-target\n", &p).unwrap();
    f.commit();
    assert!(f.sync().is_err());
}

#[cfg(unix)]
#[test]
fn upstream_executable_rejected() {
    use std::os::unix::fs::PermissionsExt;
    let f = hardening();
    fs::set_permissions(f.upstream.join(SOURCE), fs::Permissions::from_mode(0o755)).unwrap();
    f.commit();
    assert!(f.sync().is_err());
}

#[cfg(unix)]
#[test]
fn compiler_side_symlink_rejected() {
    let f = hardening();
    let elsewhere = f.dir.join("elsewhere");
    fs::create_dir_all(&elsewhere).unwrap();
    std::os::unix::fs::symlink(&elsewhere, f.compiler.join("stdlib")).unwrap();
    let err = f.sync().unwrap_err();
    assert!(err.contains("without symlinks"), "{err}");
    assert!(fs::read_dir(&elsewhere).unwrap().next().is_none());
}

#[test]
fn bounded_selection_invariant() {
    // Each of three modules: absent, stdlib, library, both. A duplicate
    // canonical source must fail before any source outputs are written.
    let f = Fixture::new();
    let names = ["cmp", "fmt", "convert"];
    for name in &names[1..] {
        write(
            &f.upstream.join(format!("stdlib/core/{name}.atto")),
            b"define module x as\nend\n",
        );
    }
    f.commit();
    let (mut accepted, mut rejected) = (0, 0);
    for i in 0..64usize {
        let choices = [i % 4, (i / 4) % 4, i / 16];
        let root = f.dir.join(format!("case-{i}"));
        fs::create_dir_all(&root).unwrap();
        let mut units = Vec::new();
        for (name, choice) in names.iter().zip(choices) {
            for (bit, prefix) in [(1, "stdlib"), (2, "library")] {
                if choice & bit != 0 {
                    units.push(json!({"source": format!("stdlib/core/{name}.atto"), "output": format!("{prefix}/core/{name}.atto")}));
                }
            }
        }
        let valid = !units.is_empty() && !choices.contains(&3);
        write(
            &root.join(LOCK),
            json!({"version": 1, "upstream": null, "units": units})
                .to_string()
                .as_bytes(),
        );
        if valid {
            f.sync_in(&root).unwrap();
            process(&root, Some(&f.upstream), &Mode::Check).unwrap();
            accepted += 1;
        } else {
            assert!(f.sync_in(&root).is_err());
            assert!(!root.join("stdlib").exists() && !root.join("library").exists());
            rejected += 1;
        }
    }
    assert_eq!((accepted, rejected), (26, 38));
}

// ------------------------------------------------ test_shared_stdlib_variants.py

fn variants() -> Fixture {
    let f = Fixture::new();
    write(&f.compiler.join(OUTPUT), VARIANT);
    f.lock(json!([{"source": SOURCE, "output": OUTPUT, "variant_reason": "target adapter"}]));
    f
}

#[test]
fn variant_pins_both_sources_and_detects_drift() {
    let f = variants();
    f.sync().unwrap();
    let unit = &f.lock_json()["units"][0];
    assert_eq!(unit["source_sha256"], json!(sha256(CANONICAL)));
    assert_eq!(unit["output_sha256"], json!(sha256(VARIANT)));
    assert_eq!(unit["variant_reason"], json!("target adapter"));
    f.check(true).unwrap();
    write(&f.compiler.join(OUTPUT), b"define module cmp as\nend\n");
    assert!(f.check(false).is_err());
}

#[test]
fn upstream_update_preserves_local_variant() {
    let f = variants();
    f.sync().unwrap();
    let updated = b"define module cmp as\n  pub fnc compare(): int { return 2; }\nend\n";
    write(&f.upstream.join(SOURCE), updated);
    f.commit();
    f.sync().unwrap();
    assert_eq!(f.read(OUTPUT), VARIANT);
    assert_eq!(
        f.lock_json()["units"][0]["source_sha256"],
        json!(sha256(updated))
    );
}

#[test]
fn invalid_reasons_rejected() {
    let f = variants();
    for reason in [
        Value::Null,
        json!(false),
        json!(3),
        json!(""),
        json!(" \t\n"),
    ] {
        f.lock(json!([{"source": SOURCE, "output": OUTPUT, "variant_reason": reason}]));
        let before = f.read(LOCK);
        assert!(f.sync().is_err(), "reason {reason} accepted");
        assert_eq!(f.read(LOCK), before);
        assert_eq!(f.read(OUTPUT), VARIANT);
    }
}

#[test]
fn extension_and_variant_mutually_exclusive() {
    let f = variants();
    for ext in [Value::Null, json!(EXTENSION)] {
        f.lock(json!([{"source": SOURCE, "output": OUTPUT, "variant_reason": "target adapter", "extension": ext}]));
        assert!(f.sync().is_err());
        assert_eq!(f.read(OUTPUT), VARIANT);
    }
}

#[test]
fn missing_variant_not_replaced() {
    let f = variants();
    fs::remove_file(f.compiler.join(OUTPUT)).unwrap();
    assert!(f.sync().is_err());
    assert!(!f.compiler.join(OUTPUT).exists());
}

#[test]
fn null_extension_rejected() {
    let f = Fixture::new();
    f.lock(json!([{"source": SOURCE, "output": OUTPUT, "extension": null}]));
    assert!(f.sync().is_err());
}

#[test]
fn unit_name_length_matches_spec() {
    assert!(parse_source(&format!("stdlib/core/{}.atto", "a".repeat(64))).is_some());
    assert!(parse_source(&format!("stdlib/core/{}.atto", "a".repeat(65))).is_none());
}

// ------------------------------------------------ new in the Rust port

#[test]
fn source_paths_allow_one_domain_level_only() {
    for ok in [
        "stdlib/core/mem.atto",
        "stdlib/core/policy/mem.atto",
        "stdlib/core/net/udp.atto",
        "stdlib/alloc/string.atto",
        "stdlib/actor/policy.atto",
    ] {
        assert!(parse_source(ok).is_some(), "{ok}");
    }
    for bad in [
        "stdlib/actors/policy.atto",
        "stdlib/std/net/x/udp.atto",
        "stdlib/core/Mem.atto",
        "stdlib/core/../std/io.atto",
        "library/core/mem.atto",
        "stdlib/core/mem.ores",
        "stdlib/net/udp.atto",
    ] {
        assert!(parse_source(bad).is_none(), "{bad}");
    }
}

#[test]
fn outputs_stay_in_compiler_library_trees_and_keep_the_file_name() {
    let s = "stdlib/core/policy/mem.atto";
    for ok in [
        "stdlib/core/policy/mem.atto",
        "stdlib/policy/core/mem.atto",
        "library/atto.core/mem.atto",
        "stdlib/mem.atto",
        "core/mem.atto",
    ] {
        assert!(valid_output(s, ok), "{ok}");
    }
    for bad in [
        "stdlib/core/policy/mem2.atto",
        "vendor/atto-stdlib/mem.atto",
        "src/mem.atto",
        "stdlib/../src/mem.atto",
        "stdlib//mem.atto",
        "/stdlib/mem.atto",
        "mem.atto",
        "alloc/mem.atto",
    ] {
        assert!(!valid_output(s, bad), "{bad}");
    }
}

#[test]
fn native_root_unit_syncs_at_its_existing_path() {
    let f = Fixture::new();
    let output = "core/cmp.atto";
    f.lock(json!([{"source": SOURCE, "output": output}]));
    f.sync().unwrap();
    assert_eq!(fs::read(f.compiler.join(output)).unwrap(), CANONICAL);

    write(&f.compiler.join("alloc/local.atto"), b"local policy\n");
    let measured = ratio(&f.compiler).unwrap();
    assert_eq!(measured.shared_units, 1);
    assert_eq!(measured.shared_lines, 3);
    assert_eq!(measured.local_files, vec![("alloc/local.atto".into(), 1)]);
}

#[test]
fn domain_unit_syncs_in_place_with_domain_extension() {
    let f = Fixture::new();
    let source = "stdlib/core/policy/mem.atto";
    write(&f.upstream.join(source), CANONICAL);
    f.commit();
    let ext = "vendor/atto-stdlib/extensions/core/policy/mem.atto.inc";
    write(&f.compiler.join(ext), LOCAL);
    f.lock(json!([{"source": source, "output": "stdlib/policy/core/mem.atto", "extension": ext}]));
    f.sync().unwrap();
    f.check(true).unwrap();
    f.lock(json!([{"source": source, "output": "stdlib/policy/core/mem.atto", "extension": "vendor/atto-stdlib/extensions/core/mem.atto.inc"}]));
    assert!(f.sync().unwrap_err().contains("invalid extension path"));
}

#[test]
fn lock_rendering_matches_python_json_dumps() {
    let value = json!({"version": 1, "upstream": {"commit": "a", "tree": "b"}, "units": [{"variant_reason": "Größe 😀"}]});
    let expected = "{\n  \"version\": 1,\n  \"upstream\": {\n    \"commit\": \"a\",\n    \"tree\": \"b\"\n  },\n  \"units\": [\n    {\n      \"variant_reason\": \"Gr\\u00f6\\u00dfe \\ud83d\\ude00\"\n    }\n  ]\n}\n";
    assert_eq!(render_lock(&value), expected);
}

#[test]
fn ratio_counts_shared_extension_variant_and_local_lines() {
    let f = Fixture::new();
    let mem = "stdlib/core/mem.atto";
    write(
        &f.upstream.join(mem),
        b"// header\ndefine module mem as\n\n  pub fnc a(): int { return 1; }\nend\n",
    );
    f.commit();
    write(&f.compiler.join(EXTENSION), LOCAL);
    write(&f.compiler.join("library/core/mem.atto"), VARIANT);
    write(
        &f.compiler.join("stdlib/local_only.atto"),
        b"pub fnc x(): int {\n  return 1;\n}\n",
    );
    write(&f.compiler.join("stdlib/legacy.ores"), b"fn y() {}\n");
    // Test programs are counted apart from the library.
    for path in ["stdlib/actor/guest_smoke.atto", "core/tests/smoke.atto"] {
        write(
            &f.compiler.join(path),
            b"pub fnc main(): int { return 42; }\n",
        );
    }
    // Only the file name decides, not a folder or a later part of the name.
    write(
        &f.compiler.join("stdlib/guest_api/list_guest_ids.atto"),
        b"pub fnc z(): int;\n",
    );
    f.lock(json!([
        {"source": SOURCE, "output": OUTPUT, "extension": EXTENSION},
        {"source": mem, "output": "library/core/mem.atto", "variant_reason": "target adapter"}
    ]));
    f.sync().unwrap();
    let r = ratio(&f.compiler).unwrap();
    // shared: cmp canonical 3 lines; local: extension 1 + variant 3 + local_only 3 + legacy 1
    // + list_guest_ids 1
    assert_eq!(
        (
            r.shared_lines,
            r.local_lines,
            r.shared_units,
            r.variant_units
        ),
        (3, 9, 1, 1)
    );
    assert_eq!(r.test_programs, 2);
    assert!((r.ratio() - 3.0 / 12.0).abs() < 1e-9);
    assert_eq!(r.shared_by_layer.get("core"), Some(&3));
    // A stale checkout has no ratio.
    write(&f.compiler.join(OUTPUT), CANONICAL);
    assert!(ratio(&f.compiler).is_err());
}

#[test]
fn cli_reports_and_enforces_floor() {
    let f = Fixture::new();
    f.lock(json!([{"source": SOURCE, "output": OUTPUT}]));
    f.sync().unwrap();
    write(&f.compiler.join("stdlib/local_only.atto"), b"a\nb\nc\nd\n");
    let bin = env!("CARGO_BIN_EXE_atto-stdlib");
    let run = |args: &[&str]| {
        Command::new(bin)
            .arg("--compiler")
            .arg(&f.compiler)
            .args(args)
            .output()
            .unwrap()
    };
    let ok = run(&["ratio", "--min", "0.4", "--list", "5"]);
    assert!(
        ok.status.success(),
        "{}",
        String::from_utf8_lossy(&ok.stderr)
    );
    let out = String::from_utf8_lossy(&ok.stdout);
    assert!(
        out.contains("ratio=0.4286 shared_lines=3 local_lines=4"),
        "{out}"
    );
    assert!(out.contains("local      4 stdlib/local_only.atto"), "{out}");
    let low = run(&["ratio", "--min", "0.5"]);
    assert!(!low.status.success());
    assert!(String::from_utf8_lossy(&low.stderr).contains("below the floor"));
    let check = run(&["check", "--upstream", f.upstream.to_str().unwrap()]);
    assert!(
        check.status.success(),
        "{}",
        String::from_utf8_lossy(&check.stderr)
    );
}

fn profile_fixture() -> Fixture {
    let f = Fixture::new();
    write(
        &f.upstream.join("stdlib/core/deploy_route.atto"),
        b"pub fnc route(): int { return 0; }\n",
    );
    write(
        &f.upstream.join("contracts/stdlib-profiles-v1/modules.tsv"),
        b"path\tlayer\trequires\tdomains\nstdlib/core/cmp.atto\tcore\t-\tgeneral\nstdlib/core/deploy_route.atto\tcore\t-\thot_deployment\n",
    );
    write(
        &f.upstream.join("contracts/stdlib-profiles-v1/backends.tsv"),
        b"backend\tlibrary_mode\tconcurrency\texcludes\toutcome\nmini\thosted-std\ttasks_await\tactor_runtime,hot_code_loading\tNOT_EXECUTED\nllvm\thosted-std\tactors\t-\tNOT_EXECUTED\n",
    );
    write(
        &f.upstream.join("contracts/library-layers-v1.json"),
        json!({"schema": "atto.library.layers.v1", "sources": [
            {"path": SOURCE, "layer": "core", "imports": []},
            {"path": "stdlib/core/deploy_route.atto", "layer": "core", "imports": []}
        ]})
        .to_string()
        .as_bytes(),
    );
    f.commit();
    f.lock(json!([{"source": SOURCE, "output": OUTPUT}]));
    f.sync().unwrap();
    f
}

/// The actor layer follows the concurrency column: every actor backend may
/// adopt it, no actor-free backend may, whatever the unit's tags say.
#[test]
fn actor_layer_is_admitted_only_with_an_actor_runtime() {
    let f = profile_fixture();
    let unit = "stdlib/actor/policy.atto";
    write(&f.upstream.join(unit), b"pub fnc p(): int { return 0; }\n");
    write(
        &f.upstream.join("contracts/stdlib-profiles-v1/modules.tsv"),
        b"path\tlayer\trequires\tdomains\nstdlib/actor/policy.atto\tactor\t-\tgeneral\nstdlib/core/cmp.atto\tcore\t-\tgeneral\nstdlib/core/deploy_route.atto\tcore\t-\thot_deployment\n",
    );
    write(
        &f.upstream.join("contracts/stdlib-profiles-v1/backends.tsv"),
        b"backend\tlibrary_mode\tconcurrency\texcludes\toutcome\nmini\thosted-std\ttasks_await\tactor_runtime,hot_code_loading\tNOT_EXECUTED\nllvm\thosted-std\tactors\t-\tNOT_EXECUTED\nbare\tfreestanding-alloc\tactors\t-\tNOT_EXECUTED\ncoreonly\tfreestanding-core\tactors\t-\tNOT_EXECUTED\nfabric\tfreestanding-core\tnone\tactor_runtime,hot_code_loading\tNOT_EXECUTED\n",
    );
    write(
        &f.upstream.join("contracts/library-layers-v1.json"),
        json!({"schema": "atto.library.layers.v1", "sources": [
            {"path": unit, "layer": "actor", "imports": [SOURCE]},
            {"path": SOURCE, "layer": "core", "imports": []},
            {"path": "stdlib/core/deploy_route.atto", "layer": "core", "imports": []}
        ]})
        .to_string()
        .as_bytes(),
    );
    f.commit();
    let ships = |backend: &str| {
        profile::manifest(&f.upstream, "HEAD", backend).unwrap()["sources"]
            .as_array()
            .unwrap()
            .contains(&json!(unit))
    };
    assert!(ships("llvm"));
    assert!(ships("bare"));
    let route = |backend: &str| {
        profile::manifest(&f.upstream, "HEAD", backend).unwrap()["sources"]
            .as_array()
            .unwrap()
            .contains(&json!("stdlib/core/deploy_route.atto"))
    };
    // A core unit that only serves hot deployment follows the actors too.
    assert!(route("llvm"));
    assert!(!route("fabric"));
    assert!(!ships("mini"));
    assert!(!ships("coreonly"));
}

#[test]
fn mini_profile_rejects_lock_selected_historical_policy() {
    let f = profile_fixture();
    assert_eq!(profile::check(&f.compiler, &f.upstream, "mini").unwrap(), 1);
    f.commit();
    let error = profile::check(&f.compiler, &f.upstream, "mini").unwrap_err();
    assert!(error.0.contains("independently pinned upstream HEAD"));
    // Full backends retain their existing staged revision behavior.
    assert_eq!(profile::check(&f.compiler, &f.upstream, "llvm").unwrap(), 1);
}

#[test]
fn mini_profile_inventory_and_alias_controls_are_persistent() {
    let f = profile_fixture();
    assert_eq!(profile::check(&f.compiler, &f.upstream, "mini").unwrap(), 1);
    for path in ["library/core/extra.atto", "library/core/extra.ores"] {
        write(&f.compiler.join(path), b"extra\n");
        assert!(profile::check(&f.compiler, &f.upstream, "mini").is_err());
        fs::remove_file(f.compiler.join(path)).unwrap();
    }
    fs::remove_file(f.compiler.join(OUTPUT)).unwrap();
    f.lock(json!([{"source": SOURCE, "output": "library/std/cmp.atto"}]));
    f.sync().unwrap();
    let error = profile::check(&f.compiler, &f.upstream, "mini").unwrap_err();
    assert!(error.0.contains("noncanonical Mini output"));
}

#[cfg(unix)]
#[test]
fn mini_profile_rejects_backslash_path_and_symlink() {
    let f = profile_fixture();
    let alias = f.compiler.join("library/core\\cmp.atto");
    write(&alias, CANONICAL);
    assert!(profile::check(&f.compiler, &f.upstream, "mini").is_err());
    fs::remove_file(alias).unwrap();
    std::os::unix::fs::symlink("cmp.atto", f.compiler.join("library/core/alias.atto")).unwrap();
    assert!(profile::check(&f.compiler, &f.upstream, "mini").is_err());
}

#[test]
fn mini_profile_rejects_specialized_unit_but_full_backend_accepts_it() {
    let f = profile_fixture();
    fs::remove_file(f.compiler.join(OUTPUT)).unwrap();
    f.lock(json!([{
        "source": "stdlib/core/deploy_route.atto",
        "output": "library/core/deploy_route.atto"
    }]));
    f.sync().unwrap();
    assert!(profile::check(&f.compiler, &f.upstream, "mini").is_err());
    assert_eq!(profile::check(&f.compiler, &f.upstream, "llvm").unwrap(), 1);
}

#[test]
fn mini_profile_rejects_standalone_std_shadow_and_non_directory_root() {
    let f = profile_fixture();
    let shadow = f.compiler.join("std/hidden.atto");
    write(&shadow, CANONICAL);
    assert!(profile::check(&f.compiler, &f.upstream, "mini").is_err());
    fs::remove_file(&shadow).unwrap();
    fs::remove_dir(f.compiler.join("std")).unwrap();
    write(&f.compiler.join("std"), b"not a directory");
    assert!(profile::check(&f.compiler, &f.upstream, "mini").is_err());
}

#[cfg(unix)]
#[test]
fn mini_profile_rejects_dangling_standalone_root() {
    let f = profile_fixture();
    std::os::unix::fs::symlink("missing", f.compiler.join("std")).unwrap();
    assert!(profile::check(&f.compiler, &f.upstream, "mini").is_err());
}
