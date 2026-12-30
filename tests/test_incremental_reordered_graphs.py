"""Finite differential tests of the actual reference query engine.

No compiler, runtime, cryptographic, or unbounded proof is implied.
"""
import itertools
import unittest

from experiments.incremental_query import QueryCycleError, QueryEngine

NAMES = ("a", "b", "c")
TARGETS = ("llvm", "wasm")
ROOTS = tuple(("inline", n) for n in NAMES) + tuple(("link", t) for t in TARGETS)


def graphs():
    edges = [(a, b) for a in NAMES for b in NAMES if a != b]
    orders = list(itertools.permutations(NAMES))
    for mask in range(1 << len(edges)):
        chosen = [edge for i, edge in enumerate(edges) if mask & (1 << i)]
        # An independent enumeration of all valid dependency-first orders.
        valid = [order for order in orders
                 if all(order.index(dep) < order.index(parent)
                        for parent, dep in chosen)]
        if valid:
            yield {n: tuple(dep for parent, dep in chosen if parent == n)
                   for n in NAMES}, valid[0]


def facts(graph, edited=None):
    result = {"registry": list(NAMES)}
    for target in TARGETS:
        result["toolchain:" + target] = target + "@pinned"
    for n in NAMES:
        result.update({
            "signature:" + n: "fn()->int",
            "effects:" + n: [],
            "body:" + n: "edited" if n == edited else "body:" + n,
            "calls:" + n: [],
            "inlines:" + n: list(graph[n]),
        })
    return result


def engine(inputs, roots=ROOTS):
    q = QueryEngine()
    q.build_revision(inputs, (), roots)
    return q


def changed_cone(old, new, edited):
    # Changed direct-edge owners and body edits are seeds. Iterate the NEW
    # graph to a fixed point; do not rely on cached reverse edges or order.
    changed = {n for n in NAMES if old[n] != new[n] or n == edited}
    while True:
        next_changed = changed | {
            n for n in NAMES if any(dep in changed for dep in new[n])
        }
        if next_changed == changed:
            return changed
        changed = next_changed


def state(q):
    return (q._inputs.copy(), q._cache.copy(), q._verified.copy(),
            {key: parents.copy() for key, parents in q._reverse.items()},
            q.validations.copy(), q.computations.copy(),
            q.dependency_manifest())


class ReorderedGraphTests(unittest.TestCase):
    def test_every_labelled_dag_transition(self):
        cases = list(graphs())
        self.assertEqual(len(cases), 25)
        graph_pairs = reordered = revisions = links = objects = 0
        for old, old_order in cases:
            for new, new_order in cases:
                graph_pairs += 1
                reordered += old_order != new_order
                for edited in NAMES:
                    before = facts(old)
                    after = facts(new, edited)
                    q = engine(before)
                    prior = {t: dict(q.result("link", t).value["artifacts"])
                             for t in TARGETS}
                    updates = {k: v for k, v in after.items() if before[k] != v}
                    q.build_revision(updates, (), ROOTS)
                    # Request in reverse order on the clean side, too.
                    cold = engine(after, tuple(reversed(ROOTS)))
                    expected = changed_cone(old, new, edited)
                    for t in TARGETS:
                        warm_result = q.result("link", t)
                        self.assertEqual(warm_result, cold.result("link", t))
                        actual = dict(warm_result.value["artifacts"])
                        self.assertEqual(set(actual), set(NAMES))
                        self.assertEqual({n for n in NAMES if actual[n] != prior[t][n]},
                                         expected)
                        links += 1
                        for n in NAMES:
                            key = t + "\0" + n
                            self.assertEqual(q.result("object", key),
                                             cold.result("object", key))
                            objects += 1
                    self.assertEqual(q.dependency_manifest(), cold.dependency_manifest())
                    reverse = {}
                    for parent, record in q._cache.items():
                        for dep, _ in record.dependencies:
                            reverse.setdefault(dep, set()).add(parent)
                    self.assertEqual(q._reverse, reverse)
                    revisions += 1
        self.assertEqual((graph_pairs, reordered, revisions, links, objects),
                         (625, 500, 1875, 3750, 11250))
        print("REORDERED_QUERY_ENGINE pairs=625 reordered=500 revisions=1875 "
              "links=3750 objects=11250 manifests=1875 reverse=1875")

    def test_cycle_rejection_does_not_publish(self):
        count = 0
        for graph, _ in graphs():
            for n in NAMES:
                q = engine(facts(graph))
                before = state(q)
                with self.assertRaises(QueryCycleError):
                    q.build_revision({"inlines:" + n: [*graph[n], n],
                                      "body:" + n: "rejected"}, (), ROOTS)
                self.assertEqual(state(q), before)
                warm = q.build_revision({"body:" + n: "edited"}, (), ROOTS)
                cold = engine(facts(graph, n))
                self.assertEqual(warm, tuple(cold.result(*key) for key in ROOTS))
                count += 1
        self.assertEqual(count, 75)
        print("REORDERED_QUERY_ROLLBACK rejected=75 recovered=75")


if __name__ == "__main__":
    unittest.main()
