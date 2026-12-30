import unittest
from dataclasses import replace
from experiments.incremental_decl_id import DeclId
from experiments.incremental_qualified_facts import fact_inventory, query_identity
from experiments.incremental_query import QueryEngine
from experiments.incremental_snapshot import encode_snapshot, restore_snapshot
from experiments.incremental_evidence_store import EvidenceStore
from tempfile import TemporaryDirectory
from pathlib import Path

AUTH = dict(secret=b"fixture-key-only-not-a-real-secret!" * 2,
            context="reference-v4/installation-a/target-profile/owner-a")

def row(d, body, calls=()):
    return (d, "fn()->int", [], body, calls, ())

class QualifiedSnapshotTests(unittest.TestCase):
    def setUp(self):
        self.a = DeclId("workspace:shop", "file", "src/a.atto", (), "function", "f")
        self.b = replace(self.a, scope="src/b.atto")
        self.c = replace(self.a, package_instance="pin:other")
        self.g = replace(self.a, name="g")
        self.targets = {"llvm": "pinned-llvm", "wasm": "pinned-wasm"}
        self.roots = (("link", "llvm"), ("link", "wasm"))

    def facts(self, value="return 1"):
        return fact_inventory([row(self.a, value), row(self.b, "return 2"),
            row(self.c, "return 3"), row(self.g, "call f", (self.a,))], self.targets)

    def test_qualified_restart_and_isolated_edit(self):
        q = QueryEngine()
        facts = self.facts()
        expected = q.build_revision(facts, (), self.roots)
        snap = encode_snapshot(q, **AUTH)
        warm = restore_snapshot(snap, current_inputs=facts, **AUTH)
        self.assertEqual(tuple(warm.result(*key) for key in self.roots), expected)
        self.assertFalse(warm.validations)
        self.assertFalse(warm.computations)
        self.assertEqual(q.dependency_manifest(), warm.dependency_manifest())
        edited = self.facts("return 9")
        warm = restore_snapshot(snap, current_inputs=edited, **AUTH)
        cold = QueryEngine()
        expected = cold.build_revision(edited, (), self.roots)
        self.assertEqual(tuple(warm.result(*key) for key in self.roots), expected)
        for d in (self.b, self.c, self.g):
            self.assertEqual(warm.computations[("typed", query_identity(d))], 0)
        self.assertEqual(warm.computations[("typed", query_identity(self.a))], 1)
        with TemporaryDirectory() as root:
            store = EvidenceStore(Path(root)/"evidence.sqlite", q.schema_version)
            self.assertEqual(store.publish(0, q.dependency_manifest()), 1)
            self.assertEqual(store.publish(1, warm.dependency_manifest()), 2)
            self.assertEqual(store.load(), (2, cold.dependency_manifest()))

    def test_negative_lookup_recovery_and_distinct_files(self):
        q = QueryEngine()
        missing = fact_inventory([row(self.b, "return 2"),
                                  row(self.g, "call f", (self.a,))], self.targets)
        q.apply_inputs(missing)
        key = query_identity(self.g)
        self.assertFalse(q.result("typed", key).value["valid"])
        warm = restore_snapshot(encode_snapshot(q, **AUTH),
                                current_inputs=self.facts(), **AUTH)
        self.assertTrue(warm.result("typed", key).value["valid"])
        self.assertNotEqual(query_identity(self.a), query_identity(self.b))
        self.assertNotEqual(query_identity(self.a), query_identity(self.c))

    def test_duplicate_and_identity_bound(self):
        with self.assertRaises(ValueError):
            fact_inventory([row(self.a, "1"), row(self.a, "2")], self.targets)
        with self.assertRaises(ValueError):
            query_identity(replace(self.a, enclosing=("x"*2000,)))
        with self.assertRaises(ValueError):
            fact_inventory([], {"bad\0target": "v"})

if __name__ == "__main__":
    unittest.main()
