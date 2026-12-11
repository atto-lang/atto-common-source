"""Connected dependency edits against the existing QueryEngine, not a compiler proof."""
import unittest
from experiments.incremental_query import QueryEngine, QueryCycleError

ROOTS = (("link", "llvm"), ("link", "wasm"))

def fixture():
    names = ["leaf", "left", "right", "root", "unrelated"]
    facts = {"registry": names, "toolchain:llvm": "v1", "toolchain:wasm": "v1"}
    edges = {"leaf": [], "left": ["leaf"], "right": ["leaf"],
             "root": ["left", "right"], "unrelated": []}
    for name in names:
        facts.update({
            "signature:" + name: "fn()->int",
            "effects:" + name: [],
            "body:" + name: "return 1",
            "calls:" + name: edges[name],
            "inlines:" + name: edges[name],
        })
    return facts

def fresh(facts):
    q = QueryEngine()
    q.apply_inputs(facts)
    return q

def object_keys(target):
    return [(name, ("object", target + "\0" + name)) for name in fixture()["registry"]]

def complete_state(q):
    return (q._inputs.copy(), q._cache.copy(), q._verified.copy(),
            q._heights.copy(), {k: set(v) for k, v in q._reverse.items()},
            q.computations.copy(), q.validations.copy(), q.dependency_manifest())

class ConnectedMigrationReplay(unittest.TestCase):
    def test_diamond_body_edit_and_unrelated_cone(self):
        facts = fixture()
        q = fresh(facts)
        for key in ROOTS:
            q.result(*key)
        before = q.computations.copy()
        edit = {"body:leaf": "return 2"}
        facts.update(edit)
        actual = q.build_revision(edit, (), ROOTS)
        cold = fresh(facts)
        self.assertEqual(actual, tuple(cold.result(*key) for key in ROOTS))
        for target in ("llvm", "wasm"):
            changed = {name for name, key in object_keys(target)
                       if q.computations[key] > before[key]}
            self.assertEqual(changed, {"leaf", "left", "right", "root"})
        before = q.computations.copy()
        self.assertEqual(q.build_revision(edit, (), ROOTS), actual)
        self.assertEqual(before, q.computations)

    def test_invalid_cycle_and_missing_provider_do_not_publish(self):
        facts = fixture()
        q = fresh(facts)
        old = tuple(q.result(*key) for key in ROOTS)
        before = complete_state(q)
        for updates, removals, error in (
            ({"inlines:leaf": ["root"]}, (), QueryCycleError),
            ({}, ("signature:leaf",), ValueError),
        ):
            with self.assertRaises(error):
                q.build_revision(updates, removals, ROOTS)
            self.assertEqual(complete_state(q), before)
            self.assertEqual(tuple(q.result(*key) for key in ROOTS), old)
        edit = {"signature:leaf": "fn()->long"}
        facts.update(edit)
        cold = fresh(facts)
        self.assertEqual(q.build_revision(edit, (), ROOTS),
                         tuple(cold.result(*key) for key in ROOTS))

if __name__ == "__main__":
    unittest.main()
