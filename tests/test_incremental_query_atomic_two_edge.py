"""Bounded differential tests of atomic multi-edge revisions in the reference engine.

Nine target labels are not nine compiler executions.
"""
import unittest
from itertools import combinations, permutations

import test_incremental_query_cyclic_refinement as ref
from experiments.incremental_query import QueryCycleError


def acyclic_by_order(graph):
    # Independent of the parent's DFS and reachability algorithms.
    for order in permutations(range(3)):
        rank = {node: i for i, node in enumerate(order)}
        if all(rank[a] < rank[b] for a, b in graph):
            return True
    return False


def reachable_records(q):
    # Warm caches may retain verified but unreachable historical records.
    # Compare only records needed by the requested roots.
    records = {}
    pending = list(ref.ROOTS)
    while pending:
        key = pending.pop()
        if key in records:
            continue
        if key not in q._verified:
            raise AssertionError("reachable query is not verified")
        record = q._cache[key]
        records[key] = (record.fingerprint, record.dependencies)
        pending.extend(dep for dep, _ in record.dependencies)
    return records


class AtomicTwoEdgeRevisions(unittest.TestCase):
    def test_every_two_edge_edit_in_both_update_orders(self):
        counts = [0] * 5
        for mask in range(1 << len(ref.EDGES)):
            old = {e for j, e in enumerate(ref.EDGES) if mask >> j & 1}
            if not acyclic_by_order(old):
                continue
            for first, second in combinations(ref.EDGES, 2):
                final = old ^ {first, second}
                valid = acyclic_by_order(final)
                singles = (acyclic_by_order(old ^ {first}),
                           acyclic_by_order(old ^ {second}))
                counts[0] += 1
                counts[1] += valid
                counts[2] += not valid
                counts[3] += valid and not all(singles)
                counts[4] += not valid and all(singles)
                facts = ref.make_facts(final)
                names = sorted({"inlines:" + ref.NAMES[e[0]]
                                for e in (first, second)})
                for order in (names, list(reversed(names))):
                    with self.subTest(mask=mask, first=first, second=second,
                                      order=order):
                        q = ref.engine(ref.make_facts(old))
                        prior = tuple(q.result(*key) for key in ref.ROOTS)
                        before = ref.snapshot(q)
                        updates = {name: facts[name] for name in order}
                        if valid:
                            cold = ref.engine(facts)
                            expected = tuple(cold.result(*key) for key in ref.ROOTS)
                            self.assertEqual(q.build_revision(updates, (), ref.ROOTS),
                                             expected)
                            self.assertEqual(reachable_records(q), reachable_records(cold))
                            stable = ref.snapshot(q)
                            self.assertEqual(q.build_revision(updates, (), ref.ROOTS),
                                             expected)
                            self.assertEqual(ref.snapshot(q), stable)
                        else:
                            with self.assertRaises(QueryCycleError):
                                q.build_revision(updates, (), ref.ROOTS)
                            self.assertEqual(ref.snapshot(q), before)
                            self.assertEqual(tuple(q.result(*key) for key in ref.ROOTS),
                                             prior)
                            self.assertEqual(ref.snapshot(q), before)
                            # A rejected transaction must not poison a valid recovery.
                            recovery = {"body:a": "return 2"}
                            recovered = ref.make_facts(old)
                            recovered.update(recovery)
                            cold = ref.engine(recovered)
                            self.assertEqual(q.build_revision(recovery, (), ref.ROOTS),
                                             tuple(cold.result(*key) for key in ref.ROOTS))
        self.assertEqual(counts, [375, 174, 201, 54, 27])


if __name__ == "__main__":
    unittest.main()
