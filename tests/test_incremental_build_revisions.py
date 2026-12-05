"""Candidate build rollback and portable dependency evidence."""
import json
import unittest

from experiments.incremental_query import QueryEngine, QueryCycleError


def demo():
    q = QueryEngine()
    q.apply_inputs({
        "registry": ["f", "g"],
        "signature:f": "fn(int) -> int",
        "signature:g": "fn(int) -> int",
        "effects:f": [],
        "effects:g": [],
        "body:f": "return 1",
        "body:g": "return f(1)",
        "calls:f": [],
        "calls:g": ["f"],
        "inlines:f": [],
        "inlines:g": [],
        "toolchain:llvm": "llvm@pinned",
        "toolchain:wasm": "wasm@pinned",
    })
    return q


def state(q):
    return (q._inputs.copy(), q._cache.copy(), q._verified.copy(),
            {k: set(v) for k, v in q._reverse.items()},
            q.computations.copy(), q.validations.copy(), q.dependency_manifest())


class BuildRevisionTests(unittest.TestCase):
    def test_late_root_failure_rolls_back_earlier_success(self):
        q = demo()
        before_result = q.result("link", "llvm")
        before = state(q)
        with self.assertRaises(ValueError):
            q.build_revision({"body:f": "return 22"}, ("toolchain:wasm",),
                             (("link", "llvm"), ("link", "wasm")))
        self.assertEqual(before, state(q))
        self.assertEqual(q.result("link", "llvm"), before_result)

    def test_cycle_rollback_then_valid_revision(self):
        q = demo()
        q.result("link", "llvm")
        before = state(q)
        with self.assertRaises(QueryCycleError):
            q.build_revision({"inlines:f": ["g"], "inlines:g": ["f"]}, (),
                             (("link", "llvm"),))
        self.assertEqual(before, state(q))
        warm, = q.build_revision({"body:f": "return 23"}, (),
                                 (("link", "llvm"),))
        cold = demo()
        cold.set_input("body:f", "return 23")
        self.assertEqual(warm, cold.result("link", "llvm"))
        self.assertEqual(q.dependency_manifest(), cold.dependency_manifest())
        warm.value["artifacts"].clear()
        self.assertEqual(q.result("link", "llvm"), cold.result("link", "llvm"))

    def test_manifest_verified_records_only_and_reverse_reconstruction(self):
        q = demo()
        q.result("link", "llvm")
        q.result("link", "wasm")
        q.set_input("body:f", "return 24")
        doc = json.loads(q.dependency_manifest())
        records = {tuple(r["key"]): r for r in doc["records"]}
        self.assertNotIn(("link", "llvm"), records)
        self.assertNotIn(("object", "llvm\0f"), records)
        self.assertIn(("object", "llvm\0g"), records)
        for parent, record in records.items():
            for dep, fingerprint in record["dependencies"]:
                self.assertEqual(records[tuple(dep)]["fingerprint"], fingerprint)
                self.assertIn(parent, q._reverse[tuple(dep)])
        q.build_revision({}, (), (("link", "llvm"), ("link", "wasm")))
        cold = demo()
        cold.set_input("body:f", "return 24")
        cold.result("link", "wasm")
        cold.result("link", "llvm")
        self.assertEqual(q.dependency_manifest(), cold.dependency_manifest())

    def test_invalid_requests_and_inputs_leave_state_unchanged(self):
        q = demo()
        q.result("link", "llvm")
        before = state(q)
        for requests in [(), [], (("link",),), (("link", ""),)]:
            with self.assertRaises(ValueError):
                q.build_revision({"body:f": "return 9"}, (), requests)
            self.assertEqual(state(q), before)
        with self.assertRaises(TypeError):
            q.build_revision({"invalid": object()}, (), (("link", "llvm"),))
        self.assertEqual(state(q), before)


if __name__ == "__main__":
    unittest.main()
