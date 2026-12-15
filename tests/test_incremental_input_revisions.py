"""Reference-engine transaction and finite-state checks; not a compiler proof."""
import itertools
import unittest
from experiments.incremental_query import QueryEngine
def demo():
    q = QueryEngine()
    q.set_input("registry", ["f", "g"])
    for name, calls in (("f", []), ("g", ["f"])):
        q.set_input("signature:" + name, "fn(int) -> int")
        q.set_input("effects:" + name, ["pure"])
        q.set_input("body:" + name, "return 1" if name == "f" else "return f(1)")
        q.set_input("calls:" + name, calls)
        q.set_input("inlines:" + name, [])
    q.set_input("toolchain:llvm", "llvm@pinned")
    q.set_input("toolchain:wasm", "wasm@pinned")
    return q


class InputRevisionTests(unittest.TestCase):
    def test_rejected_batch_preserves_all_state(self):
        q = demo()
        initial = q.result("link", "llvm")
        before = (q._inputs.copy(), q._cache.copy(), q._verified.copy(),
                  {k: set(v) for k, v in q._reverse.items()},
                  q.computations.copy(), q.validations.copy())
        for updates, removals in [
            ({"body:f": "return 20", "invalid": object()}, ()),
            ({"body:f": "return 20"}, ("body:f",)),
            ({}, ("body:f", "body:f")),
            ({"body:f": "return 20"}, ("",)),
        ]:
            with self.assertRaises((ValueError, TypeError)):
                q.apply_inputs(updates, removals)
            self.assertEqual(before, (q._inputs, q._cache, q._verified,
                q._reverse, q.computations, q.validations))
        self.assertEqual(q.result("link", "llvm"), initial)

    def test_union_and_noop_and_defensive_snapshot(self):
        q = demo()
        q.result("link", "llvm")
        q.result("link", "wasm")
        effects = ["suspends"]
        updates = {"body:f": "return 20", "effects:f": effects,
                   "body:g": "return f(2)"}
        self.assertEqual(q.apply_inputs(updates), ("body:f", "body:g", "effects:f"))
        effects.append("mutation")
        self.assertEqual(q.result("input", "effects:f").value, ["suspends"])
        cold = demo()
        cold.set_input("body:f", "return 20")
        cold.set_input("effects:f", ["suspends"])
        cold.set_input("body:g", "return f(2)")
        for target in ("llvm", "wasm"):
            self.assertEqual(q.result("link", target), cold.result("link", target))
        counts = q.validations.copy()
        self.assertEqual(q.apply_inputs({"body:f": "return 20"}, ("absent",)), ())
        q.result("link", "llvm")
        self.assertEqual(q.validations, counts)

    def test_delete_and_restore_in_one_revision_each(self):
        q = demo()
        before = q.result("link", "llvm")
        self.assertEqual(q.apply_inputs({}, ("body:f", "signature:f")),
                         ("body:f", "signature:f"))
        with self.assertRaises(ValueError):
            q.result("link", "llvm")
        q.apply_inputs({"body:f": "return 1", "signature:f": "fn(int) -> int"})
        self.assertEqual(q.result("link", "llvm"), before)

    def test_exhaustive_three_vertex_reverse_reachability(self):
        # Every directed graph (including self-loops) and every changed-root
        # subset. Independent fixed-point oracle, plus union distributivity.
        vertices = [("input", str(i)) for i in range(3)]
        edges = list(itertools.product(vertices, repeat=2))
        q = QueryEngine()
        cases = 0
        for graph in range(1 << len(edges)):
            q._reverse = {}
            for bit, (a, b) in enumerate(edges):
                if graph & (1 << bit):
                    q._reverse.setdefault(a, set()).add(b)
            for mask in range(1 << len(vertices)):
                roots = {v for i, v in enumerate(vertices) if mask & (1 << i)}
                oracle = set(roots)
                for _ in vertices:
                    oracle |= {b for a in oracle for b in q._reverse.get(a, ())}
                separate = set().union(*(q._affected({v}) for v in roots))
                self.assertEqual(q._affected(roots), oracle)
                self.assertEqual(q._affected(roots), separate)
                cases += 1
        self.assertEqual(cases, 4096)


if __name__ == "__main__":
    unittest.main()
