"""Inventory revisions on the actual reference engine, not compiler parity.

Exhaust all three-name DAG inventories with one insertion/removal and unchanged
induced edges among surviving names. Calls and inlines deliberately track the
same graph, so the unaffected-object oracle is independent of cache internals.
"""
from itertools import combinations, permutations
import unittest

from experiments.incremental_query import QueryCycleError
import test_incremental_query_cyclic_refinement as ref
from test_incremental_query_atomic_two_edge import reachable_records

NAMES = ("a", "b", "c")
FIELDS = ("signature", "effects", "body", "calls", "inlines")


def inventories():
    for size in range(4):
        for subset in combinations(NAMES, size):
            edges = tuple(permutations(subset, 2))
            for mask in range(1 << len(edges)):
                graph = frozenset(edge for i, edge in enumerate(edges)
                                  if mask & (1 << i))
                if any(all(order.index(a) < order.index(b) for a, b in graph)
                       for order in permutations(subset)):
                    yield frozenset(subset), graph


def induced(graph, names):
    return frozenset((a, b) for a, b in graph if a in names and b in names)


def reaches(graph, source, edited):
    pending, seen = [source], set()
    while pending:
        v = pending.pop()
        if v in edited:
            return True
        if v not in seen:
            seen.add(v)
            pending.extend(b for a, b in graph if a == v)
    return False


def facts(names, graph):
    data = {"registry": sorted(names)}
    data.update({"toolchain:" + t: "v1" for t in ref.TARGETS})
    for name in sorted(names):
        dependencies = sorted(b for a, b in graph if a == name)
        data.update({"signature:" + name: "fn()->int",
                     "effects:" + name: [],
                     "body:" + name: "return 1",
                     "calls:" + name: dependencies,
                     "inlines:" + name: dependencies})
    return data


def delta(old, new):
    return ({k: v for k, v in new.items() if k not in old or old[k] != v},
            tuple(sorted(old.keys() - new.keys())))


def result(q):
    return tuple(q.result(*key) for key in ref.ROOTS)


class InventoryRevisions(unittest.TestCase):
    def test_exhaustive_one_name_changes(self):
        graphs = tuple(inventories())
        self.assertEqual(len(graphs), 38)
        transitions = unchanged = 0
        for old_names, old_graph in graphs:
            for new_names, new_graph in graphs:
                edited = old_names ^ new_names
                if len(edited) != 1:
                    continue
                common = old_names & new_names
                if induced(old_graph, common) != induced(new_graph, common):
                    continue
                transitions += 1
                with self.subTest(old=old_names, new=new_names,
                                  edges=(old_graph, new_graph)):
                    old, new = facts(old_names, old_graph), facts(new_names, new_graph)
                    q, cold = ref.engine(old), ref.engine(new)
                    result(q)
                    expected = result(cold)
                    before = q.computations.copy()
                    updates, removals = delta(old, new)
                    self.assertEqual(q.build_revision(updates, removals, ref.ROOTS),
                                     expected)
                    self.assertEqual(reachable_records(q), reachable_records(cold))
                    self.assertEqual(q._inputs, new)
                    for name in common:
                        if not reaches(old_graph, name, edited) and not reaches(
                                new_graph, name, edited):
                            for target in ref.TARGETS:
                                key = ("object", target + "\0" + name)
                                self.assertEqual(q.computations[key], before[key])
                                unchanged += 1
                    stable = ref.snapshot(q)
                    self.assertEqual(q.build_revision(updates, removals, ref.ROOTS),
                                     expected)
                    self.assertEqual(ref.snapshot(q), stable)
        self.assertEqual(transitions, 192)
        self.assertEqual(unchanged, 1944)

    def test_invalid_inventory_and_partial_root_rollback(self):
        old = facts({"a", "b"}, {("a", "b")})
        q = ref.engine(old)
        prior = result(q)
        before = ref.snapshot(q)
        # Removing b without updating a's declared dependencies is invalid.
        removed = ("signature:b", "effects:b", "body:b", "calls:b", "inlines:b")
        with self.assertRaises(ValueError):
            q.build_revision({"registry": ["a"]}, removed, ref.ROOTS)
        self.assertEqual(ref.snapshot(q), before)
        # A new c with an inline cycle cannot be published.
        cyclic = facts({"a", "b", "c"}, {("a", "c"), ("c", "a")})
        with self.assertRaises(QueryCycleError):
            q.build_revision(*delta(old, cyclic), ref.ROOTS)
        self.assertEqual(ref.snapshot(q), before)
        # First roots can succeed before the final target fails; none publish.
        with self.assertRaises(ValueError):
            q.build_revision({"body:a": "return 2"},
                             ("toolchain:" + ref.TARGETS[-1],), ref.ROOTS)
        self.assertEqual(ref.snapshot(q), before)
        self.assertEqual(result(q), prior)
        self.assertEqual(ref.snapshot(q), before)

    def test_remove_and_reinsert_changed_identity(self):
        old = facts({"a", "b"}, {("a", "b")})
        q = ref.engine(old)
        initial = result(q)
        without = facts({"a"}, set())
        self.assertEqual(q.build_revision(*delta(old, without), ref.ROOTS),
                         result(ref.engine(without)))
        replacement = facts({"a", "b"}, {("a", "b")})
        replacement["body:b"] = "return 99"
        replacement["signature:b"] = "fn()->i64"
        cold = ref.engine(replacement)
        self.assertEqual(q.build_revision(*delta(without, replacement), ref.ROOTS),
                         result(cold))
        self.assertEqual(reachable_records(q), reachable_records(cold))
        self.assertNotEqual(result(q), initial)


if __name__ == "__main__":
    unittest.main()
