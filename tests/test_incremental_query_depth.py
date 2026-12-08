"""Real reference engine: structural depth admission is cache independent."""
import unittest
from experiments.incremental_query import QueryCycleError, QueryEngine


def facts(count):
    names = [str(i) for i in range(count)]
    data = {"registry": names}
    for i, n in enumerate(names):
        data.update({"signature:" + n: "fn()->int", "effects:" + n: [],
                     "body:" + n: "return 1", "calls:" + n: [],
                     "inlines:" + n: names[i + 1:i + 2]})
    return data


def state(q):
    return (q._inputs.copy(), q._cache.copy(), q._verified.copy(),
            q._heights.copy(), {k: v.copy() for k, v in q._reverse.items()},
            q.validations.copy(), q.computations.copy(), q.dependency_manifest())


class QueryDepthTests(unittest.TestCase):
    def test_cold_warm_exact_boundary(self):
        for count in (58, 59, 60, 61, 64, 65):
            cold = QueryEngine()
            cold.apply_inputs(facts(count))
            warm = QueryEngine()
            warm.apply_inputs(facts(count))
            # Warm individual legal suffixes, not the over-limit root.
            for i in range(count - 1, max(0, count - 59) - 1, -1):
                warm.result("inline", str(i))
            if count <= 59:
                self.assertEqual(cold.result("inline", "0"), warm.result("inline", "0"))
                self.assertEqual(cold.dependency_manifest(), warm.dependency_manifest())
                self.assertEqual(warm._heights[("inline", "0")], count + 5)
            else:
                for q in (cold, warm):
                    with self.assertRaisesRegex(QueryCycleError, "depth"):
                        q.result("inline", "0")
                    self.assertFalse(q._active)
                    self.assertFalse(q._frames)

    def test_overdepth_revision_rolls_back_warm_state(self):
        q = QueryEngine()
        data = facts(60)
        data["inlines:0"] = []
        q.apply_inputs(data)
        for i in reversed(range(60)):
            q.result("inline", str(i))
        before = state(q)
        with self.assertRaisesRegex(QueryCycleError, "depth"):
            q.build_revision({"inlines:0": ["1"]}, (), (("inline", "0"),))
        self.assertEqual(state(q), before)
        # Shortening the requested path remains valid after rejection.
        actual = q.build_revision({"inlines:0": ["2"]}, (), (("inline", "0"),))
        data["inlines:0"] = ["2"]
        cold = QueryEngine()
        expected = cold.build_revision(data, (), (("inline", "0"),))
        self.assertEqual(actual, expected)
        self.assertEqual(q._heights[("inline", "0")], 64)

    def test_restored_suffix_preserves_height_admission(self):
        from experiments.incremental_snapshot import encode_snapshot, restore_snapshot
        auth = dict(secret=b"k" * 32, context="depth-regression")
        data = facts(60)
        q = QueryEngine()
        q.apply_inputs(data)
        expected = q.result("inline", "1")
        self.assertEqual(q._heights[("inline", "1")], 64)
        snapshot = encode_snapshot(q, **auth)
        restored = restore_snapshot(snapshot, current_inputs=data, **auth)
        self.assertEqual(restored._heights, q._heights)
        self.assertEqual(restored.result("inline", "1"), expected)
        self.assertFalse(restored.computations)
        self.assertFalse(restored.validations)
        with self.assertRaisesRegex(QueryCycleError, "depth"):
            restored.result("inline", "0")
        edited = dict(data, **{"inlines:0": ["2"]})
        recovered = restore_snapshot(snapshot, current_inputs=edited, **auth)
        fresh = QueryEngine()
        fresh.apply_inputs(edited)
        self.assertEqual(recovered.result("inline", "0"), fresh.result("inline", "0"))
        self.assertEqual(recovered._heights[("inline", "0")], 64)

    def test_green_revalidation_refreshes_height_without_value_change(self):
        class StableValueEngine(QueryEngine):
            def _compute(self, kind, identity):
                if kind == "probe":
                    child = self.use("input", identity)
                    if child:
                        self.use("probe", child)
                    return 7
                return super()._compute(kind, identity)
        q = StableValueEngine()
        q.apply_inputs({"a": "b", "b": "", "c": ""})
        original = q.result("probe", "a")
        self.assertEqual(q._heights[("probe", "a")], 3)
        q.set_input("b", "c")
        revised = q.result("probe", "a")
        self.assertEqual(original, revised)
        self.assertEqual(q._heights[("probe", "a")], 4)
        q.set_input("b", "")
        self.assertEqual(q.result("probe", "a"), original)
        self.assertEqual(q._heights[("probe", "a")], 3)


if __name__ == "__main__":
    unittest.main()
