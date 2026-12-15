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
CTX = "reference-install-v4/owner/unit"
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
q=load_snapshot(sys.argv[1], secret=b'k'*32, context='reference-install-v4/owner/unit', current_inputs=json.loads(sys.argv[2]))
r=q.result('link','llvm')
if q.validations or q.computations: raise RuntimeError('unexpected restart recomputation')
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
