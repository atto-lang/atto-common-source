"""Process-crash tests of the trusted local evidence store, not cache admission."""
import sqlite3
import subprocess
import sys
import tempfile
import unittest
from pathlib import Path

from experiments.incremental_evidence_store import (
    EvidenceStore, MAX_GENERATION, RevisionConflict,
)
from experiments.incremental_query import QueryEngine


CHILD = r'''
import os, sys
from experiments.incremental_evidence_store import EvidenceStore, _Connection

class CrashConnection(_Connection):
    def __exit__(self, typ, value, traceback):
        if typ is None and self.db.in_transaction:
            if sys.argv[4] == "before":
                os._exit(31)
            self.db.commit()
            os._exit(32)
        return super().__exit__(typ, value, traceback)

class CrashStore(EvidenceStore):
    def _connect(self):
        return CrashConnection(self.path)

store = CrashStore(sys.argv[1], sys.argv[2])
store.publish(int(sys.argv[3]), sys.stdin.buffer.read())
raise AssertionError("publication did not reach crash boundary")
'''


def manifest(value):
    q = QueryEngine()
    q.apply_inputs({"registry": ["f"], "signature:f": "fn()->int",
                    "effects:f": [], "body:f": f"return {value}",
                    "calls:f": [], "inlines:f": [], "toolchain:llvm": "v1"})
    q.result("link", "llvm")
    return q.dependency_manifest()


class EvidenceCrashBoundary(unittest.TestCase):
    def test_actual_publish_process_exit_before_and_after_commit(self):
        schema = QueryEngine().schema_version
        first, second, third = (manifest(n) for n in (1, 2, 3))
        for mode in ("delete", "wal"):
            for boundary, code in (("before", 31), ("after", 32)):
                for attempt in range(4):
                    with self.subTest(mode=mode, boundary=boundary, attempt=attempt):
                        with tempfile.TemporaryDirectory() as tmp:
                            path = Path(tmp) / "evidence.sqlite"
                            store = EvidenceStore(path, schema)
                            with sqlite3.connect(path) as db:
                                actual, = db.execute("PRAGMA journal_mode=" + mode).fetchone()
                                self.assertEqual(actual, mode)
                            self.assertEqual(store.publish(0, first), 1)
                            child = subprocess.run(
                                [sys.executable, "-c", CHILD, str(path), schema, "1", boundary],
                                input=second, capture_output=True, timeout=15, check=False)
                            self.assertEqual(child.returncode, code, child.stderr)
                            reopened = EvidenceStore(path, schema)
                            expected = (1, first) if boundary == "before" else (2, second)
                            self.assertEqual(reopened.load(), expected)
                            if boundary == "after":
                                # The caller never observed success. A stale retry
                                # cannot overwrite or silently claim the generation.
                                with self.assertRaises(RevisionConflict):
                                    reopened.publish(1, second)
                            self.assertEqual(reopened.publish(expected[0], expected[1]), expected[0])
                            self.assertEqual(reopened.publish(expected[0], third), expected[0] + 1)
                            self.assertEqual(reopened.load(), (expected[0] + 1, third))
                            with sqlite3.connect(path) as db:
                                self.assertEqual(db.execute("PRAGMA integrity_check").fetchall(), [("ok",)])
        print("ACTUAL_PUBLISH_CRASHES=16 PRECOMMIT=8 POSTCOMMIT=8 RECOVERY=16")

    def test_generation_exhaustion_and_idempotence(self):
        schema = QueryEngine().schema_version
        first, second = manifest(1), manifest(2)
        with tempfile.TemporaryDirectory() as tmp:
            path = Path(tmp) / "evidence.sqlite"
            store = EvidenceStore(path, schema)
            self.assertEqual(store.publish(0, first), 1)
            # Trusted test setup to reach the real signed SQLite integer limit.
            with sqlite3.connect(path) as db:
                db.execute("UPDATE evidence SET revision=? WHERE slot=1", (MAX_GENERATION - 1,))
            self.assertEqual(store.publish(MAX_GENERATION - 1, second), MAX_GENERATION)
            self.assertEqual(store.publish(MAX_GENERATION, second), MAX_GENERATION)
            with self.assertRaises(OverflowError):
                store.publish(MAX_GENERATION, first)
            with self.assertRaises(RevisionConflict):
                store.publish(MAX_GENERATION - 1, second)
            self.assertEqual(store.load(), (MAX_GENERATION, second))


if __name__ == "__main__":
    unittest.main()
