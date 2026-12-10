"""Differential tests for the experimental QueryEngine, not production compilers."""
import runpy
import unittest
from pathlib import Path
from experiments.incremental_query import QueryEngine, QueryCycleError

MODEL = runpy.run_path(str(Path(__file__).resolve().parents[1] /
                           "tools" / "incremental_cyclic_reference_check.py"))
TARGETS = ("java", "rs", "llvm", "net", "cranelift", "wasm", "js", "forge", "wasmtime")
ROOTS = tuple(("link", t) for t in TARGETS)
NAMES = ("a", "b", "c")
EDGES = tuple((a, b) for a in range(3) for b in range(3) if a != b)

def make_facts(g):
    facts = {"registry": list(NAMES)}
    facts.update({"toolchain:" + t: "v1" for t in TARGETS})
    for i, name in enumerate(NAMES):
        facts.update({"signature:" + name: "fn()->int", "effects:" + name: [],
                      "body:" + name: "return 1", "calls:" + name: [],
                      "inlines:" + name: [NAMES[b] for a, b in sorted(g) if a == i]})
    return facts

def engine(facts):
    q = QueryEngine()
    q.apply_inputs(facts)
    return q

def snapshot(q):
    return (q._inputs.copy(), q._cache.copy(), q._verified.copy(),
            q._heights.copy(), {k: set(v) for k, v in q._reverse.items()},
            q.computations.copy(), q.validations.copy(), q.dependency_manifest(),
            set(q._active), list(q._frames))

class CyclicRefinement(unittest.TestCase):
    def test_reverse_walk_matches_all_four_node_graphs(self):
        # Synthetic reverse tables exercise the actual traversal helper, not
        # admission of cyclic query graphs into the real cache.
        keys = tuple(("synthetic", str(i)) for i in range(4))
        q = QueryEngine()
        cases = 0
        for mask in range(1 << len(MODEL["EDGES"])):
            g = frozenset(e for j, e in enumerate(MODEL["EDGES"]) if mask >> j & 1)
            q._reverse = {}
            for a, b in g:
                q._reverse.setdefault(keys[b], set()).add(keys[a])
            m = MODEL["closure"](g)
            for bits in range(16):
                roots = {i for i in range(4) if bits >> i & 1}
                expected = {keys[i] for i in range(4)
                            if i in roots or any(m[i][j] for j in roots)}
                self.assertEqual(q._affected({keys[i] for i in roots}), expected,
                                 (mask, bits))
                cases += 1
        self.assertEqual(cases, 65536)

    def test_arbitrary_three_node_rewires_all_target_labels(self):
        # All DAGs, not just a fixed topological ordering. Every accepted
        # revision is compared with a fresh engine and every rejected revision
        # must preserve all recorded state and the prior results.
        admitted = rejected = 0
        for mask in range(1 << len(EDGES)):
            g = frozenset(e for j, e in enumerate(EDGES) if mask >> j & 1)
            if not MODEL["acyclic_dfs"](g):
                continue
            for edge in EDGES:
                with self.subTest(graph=mask, edge=edge):
                    q = engine(make_facts(g))
                    prior = tuple(q.result(*key) for key in ROOTS)
                    before = snapshot(q)
                    proposed = g ^ {edge}
                    facts = make_facts(proposed)
                    name = "inlines:" + NAMES[edge[0]]
                    edit = {name: facts[name]}
                    if MODEL["acyclic_dfs"](proposed):
                        cold = engine(facts)
                        self.assertEqual(q.build_revision(edit, (), ROOTS),
                                         tuple(cold.result(*key) for key in ROOTS))
                        admitted += 1
                    else:
                        with self.assertRaises(QueryCycleError):
                            q.build_revision(edit, (), ROOTS)
                        self.assertEqual(snapshot(q), before)
                        self.assertEqual(tuple(q.result(*key) for key in ROOTS), prior)
                        self.assertEqual(snapshot(q), before)
                        rejected += 1
        self.assertEqual(admitted + rejected, 150)
        self.assertGreater(admitted, 0)
        self.assertGreater(rejected, 0)

if __name__ == "__main__":
    unittest.main()
