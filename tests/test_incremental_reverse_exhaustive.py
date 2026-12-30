"""Bounded closure check of the reference engine, not compiler correctness."""
import unittest

from experiments.incremental_query import QueryEngine


class ReverseClosureExhaustiveTests(unittest.TestCase):
    def test_all_four_node_graphs_and_edit_sets(self):
        nodes = tuple(("input", str(i)) for i in range(4))
        edges = [(parent, dep) for parent in nodes for dep in nodes
                 if parent != dep]
        engine = QueryEngine()
        checks = mutant_rejections = 0
        for mask in range(1 << len(edges)):
            forward = {node: set() for node in nodes}
            reverse = {}
            for i, (parent, dep) in enumerate(edges):
                if mask & (1 << i):
                    forward[parent].add(dep)
                    reverse.setdefault(dep, set()).add(parent)
            # Exercise the actual closure routine, including synthetic cycles.
            # This does not admit cyclic query computations or cache records.
            engine._reverse = reverse
            for edits in range(1 << len(nodes)):
                roots = {node for i, node in enumerate(nodes) if edits & (1 << i)}
                expected = roots.copy()
                while True:
                    expanded = expected | {p for p in nodes if forward[p] & expected}
                    if expanded == expected:
                        break
                    expected = expanded
                self.assertEqual(engine._affected(roots), expected, (mask, edits))
                self.assertEqual(roots, {n for i, n in enumerate(nodes) if edits & (1 << i)})
                # Negative control: forgetting transitive consumers must fail.
                direct = roots | {p for p in nodes if forward[p] & roots}
                mutant_rejections += direct != expected
                checks += 1
        self.assertEqual(checks, 65_536)
        self.assertEqual(mutant_rejections, 13_824)
        print("REVERSE_CLOSURE cases=65536 direct_only_mutant_rejected=13824")


if __name__ == "__main__":
    unittest.main()
