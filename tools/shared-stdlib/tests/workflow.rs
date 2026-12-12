use std::fs;
use std::path::{Path, PathBuf};
use std::process::{Command, Output};

use serde_json::{json, Value};

const SOURCE: &str = "stdlib/core/cmp.atto";
const OUTPUT: &str = "library/core/cmp.atto";
const EXTENSION: &str = "vendor/atto-stdlib/extensions/core/cmp.atto.inc";
const COPY: &str = "vendor/atto-stdlib/upstream/stdlib/core/cmp.atto";
const LOCK: &str = "vendor/atto-stdlib/lock.json";
const CANONICAL: &str = "define module cmp as\nend\n";
const LOCAL: &str = "  // backend implementation\n";

struct Fixture {
    _root: tempfile::TempDir,
    upstream: PathBuf,
    compiler: PathBuf,
}

fn write(root: &Path, path: &str, contents: impl AsRef<[u8]>) {
    let path = root.join(path);
    fs::create_dir_all(path.parent().unwrap()).unwrap();
    fs::write(path, contents).unwrap();
}

fn git(root: &Path, args: &[&str]) {
    let output = Command::new("git")
        .arg("-C")
        .arg(root)
        .args(args)
        .output()
        .unwrap();
    assert!(
        output.status.success(),
        "{}",
        String::from_utf8_lossy(&output.stderr)
    );
}

fn commit(root: &Path) {
    git(root, &["add", "."]);
    git(
        root,
        &[
            "-c",
            "user.name=Test",
            "-c",
            "user.email=test@example.invalid",
            "commit",
            "-qm",
            "fixture",
        ],
    );
}

impl Fixture {
    fn new() -> Self {
        let root = tempfile::tempdir().unwrap();
        let upstream = root.path().join("upstream");
        let compiler = root.path().join("compiler");
        for path in [&upstream, &compiler] {
            fs::create_dir(path).unwrap();
            git(path, &["init", "-q"]);
        }
        write(&upstream, SOURCE, CANONICAL);
        commit(&upstream);
        let fixture = Self {
            _root: root,
            upstream,
            compiler,
        };
        fixture.select(json!([{"source": SOURCE, "output": OUTPUT}]));
        return fixture;
    }

    fn select(&self, units: Value) {
        write(
            &self.compiler,
            LOCK,
            json!({"version": 1, "upstream": null, "units": units}).to_string(),
        );
    }

    fn run(&self, args: &[&str], upstream: bool, success: bool) -> Output {
        let mut command = Command::new(env!("CARGO_BIN_EXE_atto-shared-stdlib"));
        command.arg("--compiler").arg(&self.compiler).args(args);
        if upstream {
            command.arg("--upstream").arg(&self.upstream);
        }
        let result = command.output().unwrap();
        assert_eq!(
            result.status.success(),
            success,
            "{:?}\nstdout={}\nstderr={}",
            args,
            String::from_utf8_lossy(&result.stdout),
            String::from_utf8_lossy(&result.stderr)
        );
        return result;
    }

    fn sync(&self, success: bool) {
        self.run(&["sync", "--revision", "HEAD"], true, success);
    }

    fn read(&self, path: &str) -> String {
        return fs::read_to_string(self.compiler.join(path)).unwrap();
    }
}

#[test]
fn pin_uses_committed_bytes_and_sync_is_idempotent() {
    let fixture = Fixture::new();
    write(&fixture.upstream, SOURCE, "dirty working copy\n");
    fixture.sync(true);
    assert_eq!(fixture.read(OUTPUT), CANONICAL);
    assert_eq!(fixture.read(COPY), CANONICAL);
    let original = fixture.read(LOCK);
    fixture.sync(true);
    assert_eq!(fixture.read(LOCK), original);
    fixture.run(&["check"], false, true);
    fixture.run(&["check"], true, true);

    let mut lock: Value = serde_json::from_str(&original).unwrap();
    lock["upstream"]["tree"] = json!("0".repeat(40));
    write(&fixture.compiler, LOCK, lock.to_string());
    fixture.run(&["check"], true, false);
}

#[test]
fn extension_keeps_canonical_bytes_and_drift_is_rejected() {
    let fixture = Fixture::new();
    fixture.select(json!([{"source": SOURCE, "output": OUTPUT, "extension": EXTENSION}]));
    write(&fixture.compiler, EXTENSION, LOCAL);
    fixture.sync(true);
    assert_eq!(
        fixture.read(OUTPUT),
        format!("define module cmp as\n{LOCAL}end\n")
    );
    for path in [OUTPUT, COPY, EXTENSION] {
        let original = fixture.read(path);
        write(&fixture.compiler, path, format!("{original}// drift\n"));
        fixture.run(&["check"], false, false);
        fixture.run(&["check"], true, false);
        write(&fixture.compiler, path, original);
    }
    fixture.run(&["check"], true, true);
}

#[test]
fn variant_is_local_on_update_and_in_coverage() {
    let fixture = Fixture::new();
    fixture.select(json!([{"source": SOURCE, "output": OUTPUT, "variant_reason": "target ABI"}]));
    fixture.sync(false);
    assert!(!fixture.compiler.join(OUTPUT).exists());
    write(&fixture.compiler, OUTPUT, LOCAL);
    fixture.sync(true);
    let first_lock = fixture.read(LOCK);
    write(
        &fixture.upstream,
        SOURCE,
        format!("{CANONICAL}// upstream update\n"),
    );
    commit(&fixture.upstream);
    fixture.sync(true);
    assert_eq!(fixture.read(OUTPUT), LOCAL);
    assert_ne!(fixture.read(LOCK), first_lock);
    commit(&fixture.compiler);
    let audit = fixture.run(&["audit", "--require-lock"], true, true);
    assert!(String::from_utf8_lossy(&audit.stdout).contains("core files=1 shared_files=0"));
    fixture.run(&["audit", "--minimum", "50"], true, false);
    write(&fixture.compiler, OUTPUT, "// drift\n");
    fixture.run(&["check"], false, false);
}

#[test]
fn rejects_invalid_lock_before_writing() {
    let fixture = Fixture::new();
    let original = fixture.read(LOCK);
    for corrupt in [
        original.replace("\"version\":1", "\"version\":2,\"version\":1"),
        original.replace("\"version\":1", "\"version\":true"),
        original.replace("\"upstream\":null,", ""),
    ] {
        write(&fixture.compiler, LOCK, corrupt);
        fixture.sync(false);
        assert!(!fixture.compiler.join(OUTPUT).exists());
    }
    for invalid in [
        json!([{"source": SOURCE, "output": OUTPUT, "unexpected": 1}]),
        json!([{"source": SOURCE, "output": OUTPUT, "extension": null}]),
        json!([{"source": SOURCE, "output": OUTPUT, "variant_reason": "   "}]),
        json!([{"source": SOURCE, "output": OUTPUT, "variant_reason": null}]),
        json!([{"source": SOURCE, "output": OUTPUT, "variant_reason": false}]),
        json!([{"source": SOURCE, "output": OUTPUT, "variant_reason": 3}]),
        json!([{"source": SOURCE, "output": OUTPUT, "variant_reason": "A", "extension": EXTENSION}]),
        json!([{"source": SOURCE, "output": "stdlib/core/other.atto"}]),
        json!([{"source": format!("stdlib/core/{}.atto", "a".repeat(65)), "output": OUTPUT}]),
    ] {
        fixture.select(invalid);
        fixture.sync(false);
        assert!(!fixture.compiler.join(OUTPUT).exists());
    }
}

#[test]
fn rejects_duplicate_aliases_for_all_bounded_selections() {
    let fixture = Fixture::new();
    let names = ["cmp".to_string(), "fmt".to_string(), "a".repeat(64)];
    for name in &names[1..] {
        write(
            &fixture.upstream,
            &format!("stdlib/core/{name}.atto"),
            CANONICAL,
        );
    }
    commit(&fixture.upstream);
    let mut accepted = 0;
    for selection in 0..64 {
        let mut units = Vec::new();
        let mut valid = selection != 0;
        for (index, name) in names.iter().enumerate() {
            let choice = (selection >> (index * 2)) & 3;
            valid &= choice != 3;
            for (bit, folder) in [(1, "stdlib"), (2, "library")] {
                if choice & bit != 0 {
                    units.push(json!({
                        "source": format!("stdlib/core/{name}.atto"),
                        "output": format!("{folder}/core/{name}.atto")
                    }));
                }
            }
        }
        fixture.select(json!(units));
        fixture.sync(valid);
        if valid {
            fixture.run(&["check"], false, true);
            accepted += 1;
            for folder in ["stdlib", "library"] {
                let root = fixture.compiler.join(folder);
                if root.exists() {
                    fs::remove_dir_all(root).unwrap();
                }
            }
        } else {
            assert!(!fixture.compiler.join("stdlib").exists());
            assert!(!fixture.compiler.join("library").exists());
        }
    }
    assert_eq!(accepted, 26);
}

#[cfg(unix)]
#[test]
fn rejects_executable_upstream_blobs_and_symlink_components() {
    use std::os::unix::fs::{symlink, PermissionsExt};

    let fixture = Fixture::new();
    let source = fixture.upstream.join(SOURCE);
    fs::set_permissions(&source, fs::Permissions::from_mode(0o755)).unwrap();
    git(&fixture.upstream, &["update-index", "--chmod=+x", SOURCE]);
    commit(&fixture.upstream);
    fixture.sync(false);
    fs::remove_file(&source).unwrap();
    symlink("missing\n", source).unwrap();
    commit(&fixture.upstream);
    fixture.sync(false);

    let fixture = Fixture::new();
    symlink(&fixture.upstream, fixture.compiler.join("library")).unwrap();
    fixture.sync(false);
    assert!(!fixture.compiler.join(COPY).exists());
}

#[test]
fn audit_credits_only_committed_shared_bytes_and_checks_each_layer() {
    let fixture = Fixture::new();
    fixture.select(json!([{"source": SOURCE, "output": OUTPUT, "extension": EXTENSION}]));
    write(&fixture.compiler, EXTENSION, "x\n");
    fixture.sync(true);
    write(&fixture.compiler, "core/tests/example.atto", LOCAL);
    write(&fixture.compiler, "stdlib/std/io.ores", "local\n");
    commit(&fixture.compiler);
    write(&fixture.compiler, OUTPUT, "dirty working copy\n");
    let result = fixture.run(
        &["audit", "--upstream-ref", "HEAD", "--require-lock"],
        true,
        true,
    );
    let stdout = String::from_utf8_lossy(&result.stdout);
    assert!(stdout.contains("core files=1 shared_files=1 bytes=27 shared_bytes=25"));
    assert!(stdout.contains("std files=1 shared_files=0 bytes=6 shared_bytes=0"));
    let below = fixture.run(&["audit", "--minimum", "50"], true, false);
    assert!(String::from_utf8_lossy(&below.stderr).contains("below 50% in std"));
    fixture.run(&["audit", "--upstream-ref", "does-not-exist"], true, false);
}

#[test]
fn unlocked_source_inventory_never_credits_equal_or_untracked_bytes() {
    let fixture = Fixture::new();
    fs::remove_file(fixture.compiler.join(LOCK)).unwrap();
    write(&fixture.compiler, OUTPUT, CANONICAL);
    commit(&fixture.compiler);
    write(&fixture.compiler, "stdcall.atto", CANONICAL);
    let audit = fixture.run(&["audit"], true, true);
    assert!(String::from_utf8_lossy(&audit.stdout).contains("core files=1 shared_files=0"));
    fixture.run(&["audit", "--require-lock"], true, false);
}
