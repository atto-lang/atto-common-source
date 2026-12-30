import json
from pathlib import Path
import sqlite3
import subprocess
import sys
import tempfile
import unittest

from experiments.incremental_evidence_store import EvidenceStore, RevisionConflict, validate_manifest
from experiments.incremental_query import QueryEngine


def fixture(value):
    q = QueryEngine()
    q.apply_inputs({"registry": ["f"], "signature:f": "fn()->int",
                    "effects:f": [], "body:f": f"return {value}",
                    "calls:f": [], "inlines:f": [], "toolchain:llvm": "v1"})
    q.result("link", "llvm")
    return q.dependency_manifest()


def canonical(doc):
    return json.dumps(doc, sort_keys=True, ensure_ascii=True,
                      separators=(",", ":")).encode("ascii")


class EvidenceStoreTests(unittest.TestCase):
    def setUp(self):
        self.tmp = tempfile.TemporaryDirectory()
        self.addCleanup(self.tmp.cleanup)
        self.path = Path(self.tmp.name) / "evidence.sqlite"
        self.schema = QueryEngine().schema_version
        self.store = EvidenceStore(self.path, self.schema)
        self.a, self.b = fixture(1), fixture(2)

    def test_reopen_cas_and_idempotence(self):
        self.assertEqual(self.store.load(), (0, None))
        self.assertEqual(self.store.publish(0, self.a), 1)
        other = EvidenceStore(self.path, self.schema)
        self.assertEqual(other.load(), (1, self.a))
        self.assertEqual(other.publish(1, self.a), 1)
        self.assertEqual(other.publish(1, self.b), 2)
        with self.assertRaises(RevisionConflict):
            self.store.publish(1, self.a)
        self.assertEqual(self.store.load(), (2, self.b))

    def test_structural_negatives_leave_generation_unchanged(self):
        self.store.publish(0, self.a)
        mutations = [self.a + b" ", b'{"format":1,"format":2}']
        doc = json.loads(self.a)
        duplicate = json.loads(self.a)
        duplicate["records"].insert(0, duplicate["records"][0])
        mutations.append(canonical(duplicate))
        missing = json.loads(self.a)
        missing["records"] = [r for r in missing["records"] if r["key"] != ["input", "registry"]]
        mutations.append(canonical(missing))
        wrong = json.loads(self.a)
        record = next(r for r in wrong["records"] if r["dependencies"])
        record["dependencies"][0][1] = "0" * 64
        mutations.append(canonical(wrong))
        cycle = json.loads(self.a)
        record = cycle["records"][0]
        record["dependencies"] = [[record["key"], record["fingerprint"]]]
        mutations.append(canonical(cycle))
        doc["schema"] = "other"
        mutations.append(canonical(doc))
        for data in mutations:
            with self.assertRaises(ValueError):
                self.store.publish(1, data)
            self.assertEqual(self.store.load(), (1, self.a))

    def test_crash_mid_transaction_preserves_prior_commit(self):
        self.store.publish(0, self.a)
        code = """
import os, sqlite3, sys
db = sqlite3.connect(sys.argv[1], isolation_level=None)
db.execute('BEGIN IMMEDIATE')
db.execute("UPDATE evidence SET revision=2, manifest=X'00' WHERE slot=1")
os._exit(23)
"""
        p = subprocess.run([sys.executable, "-c", code, str(self.path)],
                           timeout=15, check=False)
        self.assertEqual(p.returncode, 23)
        reopened = EvidenceStore(self.path, self.schema)
        self.assertEqual(reopened.load(), (1, self.a))
        self.assertEqual(reopened.publish(1, self.b), 2)

    def test_corruption_and_schema_denied(self):
        self.store.publish(0, self.a)
        other = EvidenceStore(self.path, "other")
        with self.assertRaises(ValueError):
            other.load()
        with sqlite3.connect(self.path) as db:
            db.execute("UPDATE evidence SET digest=? WHERE slot=1", ("0" * 64,))
        with self.assertRaises(ValueError):
            self.store.load()
        with self.assertRaises(ValueError):
            self.store.publish(1, self.b)

    def test_concurrent_writers_only_one_wins(self):
        self.store.publish(0, self.a)
        code = """
import sys
from experiments.incremental_evidence_store import EvidenceStore, RevisionConflict
s = EvidenceStore(sys.argv[1], sys.argv[2])
try:
    s.publish(1, bytes.fromhex(sys.argv[3]))
except RevisionConflict:
    sys.exit(7)
"""
        args = [sys.executable, "-c", code, str(self.path), self.schema]
        first = subprocess.Popen(args + [self.b.hex()])
        second = subprocess.Popen(args + [fixture(3).hex()])
        try:
            outcomes = sorted([first.wait(timeout=15), second.wait(timeout=15)])
            self.assertEqual(outcomes, [0, 7])
        finally:
            for p in (first, second):
                if p.poll() is None:
                    p.kill()
                    p.wait()
        revision, data = self.store.load()
        self.assertEqual(revision, 2)
        self.assertIn(data, (self.b, fixture(3)))


if __name__ == "__main__":
    unittest.main()
