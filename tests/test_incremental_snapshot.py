import json
import subprocess
import sys
import tempfile
import unittest
from pathlib import Path
from unittest.mock import patch
from experiments.incremental_query import QueryEngine
from experiments.incremental_snapshot import (encode_snapshot, restore_snapshot,
    save_snapshot, load_snapshot, _canonical, _tag)
from test_incremental_query import demo

KEY = b"k" * 32
CTX = "reference-install-v3/owner/unit"
AUTH = dict(secret=KEY, context=CTX)


class SnapshotTests(unittest.TestCase):
    def test_restart_reuses_clean_graph_and_invalidates_edits(self):
        q = demo()
        q.set_input("inlines:g", ["f"])
        before = q.result("link", "llvm")
        q.result("link", "wasm")
        facts = dict(q._inputs)
        with tempfile.TemporaryDirectory() as root:
            path = Path(root) / "graph"
            save_snapshot(path, q, **AUTH)
            script = """
import json, sys
from experiments.incremental_snapshot import load_snapshot
q=load_snapshot(sys.argv[1], secret=b'k'*32, context='reference-install-v3/owner/unit', current_inputs=json.loads(sys.argv[2]))
r=q.result('link','llvm')
if q.validations or q.computations:
    raise RuntimeError('restart unexpectedly recomputed')
print(r.fingerprint)
"""
            child = subprocess.run([sys.executable, "-c", script, str(path), json.dumps(facts)],
                                   check=True, capture_output=True, text=True)
            self.assertEqual(child.stdout.strip(), before.fingerprint)
            facts["body:f"] = "return 88"
            warm = load_snapshot(path, current_inputs=facts, **AUTH)
            cold = QueryEngine()
            for k, v in facts.items():
                cold.set_input(k, v)
            for target in ("llvm", "wasm"):
                self.assertEqual(warm.result("link", target), cold.result("link", target))
            self.assertEqual(warm.computations[("typed", "g")], 0)

    def test_negative_facts_and_deletions(self):
        q = demo()
        q.set_input("calls:g", ["later"])
        self.assertFalse(q.result("typed", "g").value["valid"])
        data = encode_snapshot(q, **AUTH)
        facts = dict(q._inputs)
        facts["registry"] = ["f", "g", "later"]
        facts["signature:later"] = "fn() -> int"
        facts["effects:later"] = []
        warm = restore_snapshot(data, current_inputs=facts, **AUTH)
        self.assertTrue(warm.result("typed", "g").value["valid"])
        del facts["signature:later"]
        warm = restore_snapshot(encode_snapshot(warm, **AUTH), current_inputs=facts, **AUTH)
        self.assertFalse(warm.result("typed", "g").value["valid"])

    def test_corruption_context_and_authenticated_graph_shape(self):
        q = demo()
        q.result("link", "llvm")
        data = encode_snapshot(q, **AUTH)
        facts = dict(q._inputs)
        for bad in (data[:-1], bytes([data[0] ^ 1]) + data[1:]):
            with self.assertRaises(ValueError):
                restore_snapshot(bad, current_inputs=facts, **AUTH)
        with self.assertRaises(ValueError):
            restore_snapshot(data, secret=KEY, context="wrong", current_inputs=facts)
        for mutation in ("duplicate", "edge", "cycle", "fingerprint"):
            doc = json.loads(data[32:])
            nodes = doc["nodes"]
            if mutation == "duplicate":
                nodes.append(nodes[0])
            elif mutation == "edge":
                row = next(r for r in nodes if r[4])
                row[4][0][0] = ["input", "absent-edge"]
            elif mutation == "cycle":
                row = next(r for r in nodes if r[0][0] == "link")
                row[4].append([row[0], row[3]])
            else:
                nodes[0][3] = "0" * 64
            payload = _canonical(doc)
            with self.assertRaises(ValueError):
                restore_snapshot(_tag(KEY, payload) + payload, current_inputs=facts, **AUTH)

    def test_dirty_nodes_not_restored_and_pre_replace_failure_keeps_old(self):
        q = demo()
        before = q.result("link", "llvm")
        with tempfile.TemporaryDirectory() as root:
            path = Path(root) / "graph"
            save_snapshot(path, q, **AUTH)
            old = path.read_bytes()
            q.set_input("body:f", "return 55")
            data = encode_snapshot(q, **AUTH)
            warm = restore_snapshot(data, current_inputs=dict(q._inputs), **AUTH)
            self.assertNotEqual(warm.result("link", "llvm"), before)
            self.assertGreater(warm.computations[("link", "llvm")], 0)
            with patch("experiments.incremental_snapshot.os.replace", side_effect=OSError("fixture")):
                with self.assertRaises(OSError):
                    save_snapshot(path, q, **AUTH)
            self.assertEqual(path.read_bytes(), old)
            self.assertEqual(list(Path(root).iterdir()), [path])

    def test_process_interruption_at_publication_boundaries(self):
        # Actual process termination, not a filesystem power-loss simulator.
        # Before rename the old path survives; after rename readers see a
        # complete new generation. A killed writer may leave a staging file.
        q = demo()
        old_result = q.result("link", "llvm")
        old_facts = dict(q._inputs)
        q.set_input("body:f", "return 71")
        new_result = q.result("link", "llvm")
        new_facts = dict(q._inputs)
        self.assertNotEqual(old_result, new_result)
        script = """
import json, os, sys
from pathlib import Path
from unittest.mock import patch
from experiments.incremental_snapshot import save_snapshot, restore_snapshot
from experiments.incremental_query import QueryEngine
q = QueryEngine()
for name, value in json.loads(sys.argv[2]).items():
    q.set_input(name, value)
q.result('link','llvm')
stage = sys.argv[3]
sync, replace = os.fsync, os.replace
count = 0
def interrupted_sync(fd):
    global count
    count += 1
    if stage == 'before-file-sync' and count == 1:
        os._exit(73)
    sync(fd)
    if stage == 'after-file-sync' and count == 1:
        os._exit(73)
    if stage == 'before-dir-sync' and count == 2:
        os._exit(73)
    if stage == 'after-dir-sync' and count == 2:
        os._exit(73)
with patch('experiments.incremental_snapshot.os.fsync', side_effect=interrupted_sync):
    save_snapshot(Path(sys.argv[1]), q, secret=b'k'*32, context='reference-install-v3/owner/unit')
raise RuntimeError('interruption boundary was not reached')
"""
        for stage, expected, facts in (
            ("before-file-sync", old_result, old_facts),
            ("after-file-sync", old_result, old_facts),
            ("before-dir-sync", new_result, new_facts),
            ("after-dir-sync", new_result, new_facts),
        ):
            with self.subTest(stage=stage), tempfile.TemporaryDirectory() as root:
                target = Path(root) / "graph"
                old = QueryEngine()
                for name, value in old_facts.items():
                    old.set_input(name, value)
                old.result("link", "llvm")
                save_snapshot(target, old, **AUTH)
                before = target.read_bytes()
                child = subprocess.run([sys.executable, "-c", script, str(target),
                                        json.dumps(new_facts), stage],
                                       capture_output=True, text=True, timeout=30)
                self.assertEqual(child.returncode, 73, child.stderr)
                if stage in ("before-file-sync", "after-file-sync"):
                    self.assertEqual(target.read_bytes(), before)
                else:
                    self.assertNotEqual(target.read_bytes(), before)
                restored = load_snapshot(target, current_inputs=facts, **AUTH)
                self.assertEqual(restored.result("link", "llvm"), expected)
                self.assertFalse(restored.computations)
                # Even the old generation cannot suppress current input edits.
                refreshed = load_snapshot(target, current_inputs=new_facts, **AUTH)
                self.assertEqual(refreshed.result("link", "llvm"), new_result)

    def test_publication_and_restore_share_graph_depth_admission(self):
        # Build a legitimate long inline chain bottom-up so the in-memory
        # engine can reuse already-computed children without deep recursion.
        q = QueryEngine()
        names = ["f" + str(i) for i in range(70)]
        q.set_input("registry", names)
        for i, name in enumerate(names):
            for kind, value in (("signature", "fn() -> int"), ("effects", []),
                                ("body", "return 1"), ("calls", []),
                                ("inlines", [] if i == 0 else [names[i-1]])):
                q.set_input(kind + ":" + name, value)
            q.result("inline", name)
        with tempfile.TemporaryDirectory() as root:
            path = Path(root) / "graph"
            old = demo()
            old.result("link", "llvm")
            save_snapshot(path, old, **AUTH)
            before = path.read_bytes()
            with self.assertRaisesRegex(ValueError, "snapshot graph depth limit"):
                save_snapshot(path, q, **AUTH)
            self.assertEqual(path.read_bytes(), before)
            self.assertEqual(list(Path(root).iterdir()), [path])

    def test_bounded_encoding_preserves_canonical_format(self):
        q = demo()
        q.result("link", "llvm")
        data = encode_snapshot(q, **AUTH)
        self.assertEqual(data[32:], _canonical(json.loads(data[32:])))
        with patch("experiments.incremental_snapshot.LIMIT", len(data)-32):
            self.assertEqual(encode_snapshot(q, **AUTH), data)
        with patch("experiments.incremental_snapshot.LIMIT", len(data)-33):
            with self.assertRaisesRegex(ValueError, "snapshot byte limit"):
                encode_snapshot(q, **AUTH)
