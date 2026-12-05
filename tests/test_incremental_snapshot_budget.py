"""Actual reference query engine: bounded snapshot construction, not production compiler."""
import json
import unittest
from experiments.incremental_query import QueryEngine

LIMIT = 1_048_576

def encoded(value):
    return json.dumps(value, sort_keys=True, ensure_ascii=False,
                      separators=(",", ":"), allow_nan=False).encode("utf-8")

class SnapshotBudgetTests(unittest.TestCase):
    def test_exact_encoded_boundary(self):
        for value in (
            "x" * (LIMIT - 2),
            "é" * ((LIMIT - 2) // 2),
            ["x" * (LIMIT - 4)],
            {"x" * (LIMIT - 8): 0},
        ):
            size = len(encoded(value))
            self.assertLessEqual(size, LIMIT)
            self.assertEqual(QueryEngine._snapshot(value), value)
        for value in ("x" * (LIMIT - 1), "é" * (LIMIT // 2),
                      ["x" * (LIMIT - 3)], {"x" * LIMIT: 0},
                      "\\n" * (LIMIT // 2)):
            self.assertGreater(len(encoded(value)), LIMIT)
            with self.assertRaises(ValueError): QueryEngine._snapshot(value)

    def test_shared_graph_expansion_and_transaction_rollback(self):
        q = QueryEngine()
        q.set_input("kept", {"x": 7})
        prior = q.result("input", "kept")
        before = (q._inputs.copy(), q._cache.copy(), q._verified.copy(),
                  {k: v.copy() for k, v in q._reverse.items()},
                  q.validations.copy(), q.computations.copy(), q.dependency_manifest())
        # This tiny Python DAG would expand to over 2^30 list occurrences.
        value = "x" * 1024
        for _ in range(30): value = [value, value]
        with self.assertRaisesRegex(ValueError, "1 MiB"):
            q.apply_inputs({"kept": {"x": 8}, "oversized": value})
        after = (q._inputs.copy(), q._cache.copy(), q._verified.copy(),
                 {k: v.copy() for k, v in q._reverse.items()},
                 q.validations.copy(), q.computations.copy(), q.dependency_manifest())
        self.assertEqual(before, after)
        self.assertEqual(q.result("input", "kept"), prior)
        # Accepted alias input is copied per occurrence; caller mutation cannot leak.
        child = ["é", 1, False]
        copied = QueryEngine._snapshot([child, child])
        self.assertIsNot(copied[0], copied[1])
        child.append("mutated")
        self.assertEqual(copied, [["é", 1, False], ["é", 1, False]])

    def test_escaped_structure_and_mixed_values(self):
        for v in ([], {}, [None, False, 0, 1.25, "a\n\t\u0000", "😀"],
                  {"z": [1,2], "a": {"\n": "é", "": True}}):
            self.assertEqual(encoded(QueryEngine._snapshot(v)), encoded(v))
        cycle = []
        cycle.append(cycle)
        with self.assertRaises(ValueError): QueryEngine._snapshot(cycle)

if __name__ == "__main__":
    unittest.main()
