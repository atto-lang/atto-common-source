"""Finite differential checks of the reference query engine, not nine compiler executions."""
import unittest
from itertools import combinations
from test_incremental_query_connected_migration import fresh, complete_state

TARGETS = ("java", "rs", "llvm", "net", "cranelift", "wasm", "js", "forge", "wasmtime")
ROOTS = tuple(("link", target) for target in TARGETS)
NAMES = ("a", "b", "c", "d")
EDGES = tuple(combinations(NAMES, 2))


def fixture(mask):
    graph = {name: [] for name in NAMES}
    for bit, (parent, child) in enumerate(EDGES):
        if mask & (1 << bit):
            graph[parent].append(child)
    facts = {"registry": list(NAMES)}
    facts.update({"toolchain:" + t: "v1" for t in TARGETS})
    for name in NAMES:
        facts.update({"signature:" + name: "fn()->int", "effects:" + name: [],
                      "body:" + name: "return 1", "calls:" + name: [],
                      "inlines:" + name: graph[name]})
    return facts, graph


def affected(graph, changed):
    # Independent least fixed point over the declared graph, not cache edges.
    cone = {changed}
    while True:
        next_cone = cone | {parent for parent, children in graph.items()
                            if any(child in cone for child in children)}
        if next_cone == cone:
            return cone
        cone = next_cone


def objects_recomputed(q, before):
    return {(target, name) for target in TARGETS for name in NAMES
            if q.computations[("object", target + "\0" + name)] >
            before[("object", target + "\0" + name)]}


class NineTargetMigration(unittest.TestCase):
    def test_all_forward_dags_and_body_edits(self):
        cases = 0
        for mask in range(1 << len(EDGES)):
            for changed in NAMES:
                facts, graph = fixture(mask)
                q = fresh(facts)
                for key in ROOTS:
                    q.result(*key)
                before = q.computations.copy()
                edit = {"body:" + changed: "return 2"}
                facts.update(edit)
                actual = q.build_revision(edit, (), ROOTS)
                cold = fresh(facts)
                self.assertEqual(actual, tuple(cold.result(*key) for key in ROOTS))
                expected = {(target, name) for target in TARGETS
                            for name in affected(graph, changed)}
                self.assertEqual(objects_recomputed(q, before), expected)
                before = q.computations.copy()
                self.assertEqual(q.build_revision(edit, (), ROOTS), actual)
                self.assertEqual(q.computations, before)
                cases += 1
        self.assertEqual(cases, 256)
        print("DAG_BODY_EDIT_CASES=256 TARGET_RESULTS=2304 OBJECT_DECISIONS=9216")

    def assert_reverse_consistent(self, q):
        reverse = {}
        for key, record in q._cache.items():
            for dep, _ in record.dependencies:
                reverse.setdefault(dep, set()).add(key)
        self.assertEqual(q._reverse, reverse)
        self.assertEqual(q._active, set())
        self.assertEqual(q._frames, [])
        for key in q._verified:
            record = q._cache[key]
            self.assertTrue(all(dep in q._verified and
                                q._cache[dep].fingerprint == fingerprint
                                for dep, fingerprint in record.dependencies))

    def test_all_single_edge_rewirings_then_body_edits(self):
        cases = 0
        for mask in range(1 << len(EDGES)):
            for bit, (parent, child) in enumerate(EDGES):
                facts, graph = fixture(mask)
                q = fresh(facts)
                for key in ROOTS:
                    q.result(*key)
                next_facts, next_graph = fixture(mask ^ (1 << bit))
                edit = {"inlines:" + parent: next_graph[parent]}
                before = q.computations.copy()
                actual = q.build_revision(edit, (), ROOTS)
                cold = fresh(next_facts)
                self.assertEqual(actual, tuple(cold.result(*key) for key in ROOTS))
                self.assertEqual(objects_recomputed(q, before),
                                 {(t, n) for t in TARGETS for n in affected(next_graph, parent)})
                self.assert_reverse_consistent(q)
                # The next body edit must follow the new graph, never the old one.
                before = q.computations.copy()
                edit = {"body:" + child: "return 2"}
                next_facts.update(edit)
                actual = q.build_revision(edit, (), ROOTS)
                cold = fresh(next_facts)
                self.assertEqual(actual, tuple(cold.result(*key) for key in ROOTS))
                self.assertEqual(objects_recomputed(q, before),
                                 {(t, n) for t in TARGETS for n in affected(next_graph, child)})
                self.assert_reverse_consistent(q)
                cases += 1
        self.assertEqual(cases, 384)
        print("EDGE_REWIRES=384 FOLLOWUP_EDITS=384 TARGET_RESULTS=6912 OBJECT_DECISIONS=27648")

    def test_backward_and_self_edge_admission_and_rollback(self):
        # For every ordered forward DAG, consider each absent reverse edge
        # and self-edge. A new parent->child closes a cycle exactly when
        # child already reaches parent (including the reflexive case).
        from experiments.incremental_query import QueryCycleError
        admitted = rejected = 0
        for mask in range(1 << len(EDGES)):
            for parent, child in tuple((b, a) for a, b in EDGES) + tuple((n, n) for n in NAMES):
                facts, graph = fixture(mask)
                q = fresh(facts)
                old = tuple(q.result(*key) for key in ROOTS)
                before = complete_state(q)
                edit = {"inlines:" + parent: graph[parent] + [child]}
                next_facts = dict(facts, **edit)
                cold = fresh(next_facts)
                if child in affected(graph, parent):
                    with self.assertRaises(QueryCycleError):
                        q.build_revision(edit, (), ROOTS)
                    with self.assertRaises(QueryCycleError):
                        cold.result(*ROOTS[0])
                    self.assertEqual(complete_state(q), before)
                    self.assertEqual(tuple(q.result(*key) for key in ROOTS), old)
                    self.assertEqual(complete_state(q), before)
                    recovery = {"body:" + parent: "return 2"}
                    facts.update(recovery)
                    cold = fresh(facts)
                    self.assertEqual(q.build_revision(recovery, (), ROOTS),
                                     tuple(cold.result(*key) for key in ROOTS))
                    rejected += 1
                else:
                    counts = q.computations.copy()
                    self.assertEqual(q.build_revision(edit, (), ROOTS),
                                     tuple(cold.result(*key) for key in ROOTS))
                    self.assertEqual(objects_recomputed(q, counts),
                                     {(t, n) for t in TARGETS for n in affected(graph, parent)})
                    admitted += 1
                self.assert_reverse_consistent(q)
        self.assertEqual(admitted + rejected, 640)
        self.assertGreater(admitted, 0)
        self.assertGreater(rejected, 0)
        print(f"BACK_EDGE_CASES=640 ADMITTED={admitted} REJECTED={rejected} TARGET_RESULTS=5760")

    def test_toolchain_change_isolated_to_one_target(self):
        for target in TARGETS:
            facts, _ = fixture(63)
            q = fresh(facts)
            for key in ROOTS:
                q.result(*key)
            before = q.computations.copy()
            edit = {"toolchain:" + target: "v2"}
            facts.update(edit)
            actual = q.build_revision(edit, (), ROOTS)
            cold = fresh(facts)
            self.assertEqual(actual, tuple(cold.result(*key) for key in ROOTS))
            self.assertEqual(objects_recomputed(q, before), {(target, n) for n in NAMES})
            for key in before:
                if key[0] in ("typed", "mir", "inline", "interface", "lookup"):
                    self.assertEqual(q.computations[key], before[key])
        print("TOOLCHAIN_EDITS=9 TARGET_RESULTS=81 OBJECT_DECISIONS=324")

    def test_late_target_failure_rolls_back_entire_candidate(self):
        for target in TARGETS:
            facts, _ = fixture(63)
            q = fresh(facts)
            roots = tuple(key for key in ROOTS if key[1] != target) + (("link", target),)
            old = tuple(q.result(*key) for key in roots)
            before = complete_state(q)
            with self.assertRaisesRegex(ValueError, "Missing toolchain contract"):
                q.build_revision({"body:d": "return 2"}, ("toolchain:" + target,), roots)
            self.assertEqual(complete_state(q), before)
            self.assertEqual(tuple(q.result(*key) for key in roots), old)
            edit = {"body:d": "return 2", "toolchain:" + target: "v2"}
            facts.update(edit)
            cold = fresh(facts)
            self.assertEqual(q.build_revision(edit, (), roots),
                             tuple(cold.result(*key) for key in roots))
        print("LATE_TARGET_ROLLBACKS=9 RECOVERY_TARGET_RESULTS=81")

    def test_removed_inline_edge_no_longer_invalidates_parent(self):
        facts, _ = fixture(63)
        q = fresh(facts)
        for key in ROOTS:
            q.result(*key)
        # Remove every direct inline dependency of a. Calls are empty.
        edit = {"inlines:a": []}
        facts.update(edit)
        q.build_revision(edit, (), ROOTS)
        before = q.computations.copy()
        edit = {"body:d": "return 2"}
        facts.update(edit)
        actual = q.build_revision(edit, (), ROOTS)
        cold = fresh(facts)
        self.assertEqual(actual, tuple(cold.result(*key) for key in ROOTS))
        self.assertEqual(objects_recomputed(q, before),
                         {(target, name) for target in TARGETS for name in ("b", "c", "d")})
        self.assertEqual(q._active, set())
        self.assertEqual(q._frames, [])


if __name__ == "__main__":
    unittest.main()
