"""Nine target labels in the reference engine, not nine production compilers."""
import unittest
from experiments.incremental_query import QueryEngine, QueryCycleError

TARGETS = ('rs', 'java', 'llvm', 'net', 'cranelift', 'wasm', 'js', 'forge', 'wasmtime')
NAMES = ('leaf', 'left', 'right', 'root', 'other')
ROOTS = tuple(('link', target) for target in TARGETS)


def fixture():
    facts = {'registry': list(NAMES)}
    edges = {'leaf': [], 'left': ['leaf'], 'right': ['leaf'],
             'root': ['left', 'right'], 'other': []}
    for name in NAMES:
        facts.update({'signature:' + name: 'fn()->int', 'effects:' + name: [],
                      'body:' + name: 'return 1', 'calls:' + name: edges[name],
                      'inlines:' + name: edges[name]})
    facts.update({'toolchain:' + target: 'v1' for target in TARGETS})
    return facts


def fresh(facts):
    engine = QueryEngine()
    engine.apply_inputs(facts)
    return engine


def state(engine):
    return (engine._inputs.copy(), engine._cache.copy(), engine._verified.copy(),
            engine._heights.copy(), {key: set(parents) for key, parents in engine._reverse.items()},
            engine.computations.copy(), engine.validations.copy(), engine.dependency_manifest())


class EdgeReplacementMigration(unittest.TestCase):
    def compare_revision(self, engine, facts, updates, expected):
        before = engine.computations.copy()
        facts.update(updates)
        actual = engine.build_revision(updates, (), ROOTS)
        cold = fresh(facts)
        self.assertEqual(actual, tuple(cold.result(*key) for key in ROOTS))
        self.assertEqual(engine.dependency_manifest(), cold.dependency_manifest())
        for target in TARGETS:
            changed = {name for name in NAMES if
                       engine.computations['object', target + '\0' + name] >
                       before['object', target + '\0' + name]}
            self.assertEqual(changed, expected, target)
        return actual

    def test_inline_replacement_retires_old_body_dependency(self):
        facts = fixture()
        engine = fresh(facts)
        engine.build_revision({}, (), ROOTS)
        self.compare_revision(engine, facts, {'inlines:left': ['other'], 'calls:left': ['leaf', 'other']}, {'left', 'root'})
        # The old ABI dependency on leaf remains, but its body is no longer embedded in left.
        self.assertNotIn(('inline', 'left'), engine._reverse.get(('inline', 'leaf'), set()))
        self.assertIn(('inline', 'left'), engine._reverse['inline', 'other'])
        self.compare_revision(engine, facts, {'body:leaf': 'return 2'}, {'leaf', 'right', 'root'})
        self.compare_revision(engine, facts, {'body:other': 'return 3'}, {'other', 'left', 'root'})
        self.compare_revision(engine, facts, {'signature:leaf': 'fn()->long'}, {'leaf', 'left', 'right', 'root'})
        self.compare_revision(engine, facts, {'body:leaf': 'return 2'}, set())

    def test_failed_late_target_cannot_publish_earlier_roots(self):
        for failing in TARGETS:
            with self.subTest(target=failing):
                facts = fixture()
                engine = fresh(facts)
                before_results = engine.build_revision({}, (), ROOTS)
                before = state(engine)
                ordered = tuple(key for key in ROOTS if key[1] != failing) + (('link', failing),)
                with self.assertRaisesRegex(ValueError, 'Missing toolchain contract'):
                    engine.build_revision({'body:leaf': 'return 7'}, ('toolchain:' + failing,), ordered)
                self.assertEqual(state(engine), before)
                self.assertEqual(tuple(engine.result(*key) for key in ROOTS), before_results)
                self.compare_revision(engine, facts, {'body:leaf': 'return 7'}, {'leaf', 'left', 'right', 'root'})

    def test_failed_cycle_replacement_preserves_reverse_edges(self):
        facts = fixture()
        engine = fresh(facts)
        engine.build_revision({}, (), ROOTS)
        before = state(engine)
        with self.assertRaises(QueryCycleError):
            engine.build_revision({'inlines:leaf': ['root']}, (), ROOTS)
        self.assertEqual(state(engine), before)
        self.compare_revision(engine, facts, {'inlines:left': ['other'], 'calls:left': ['leaf', 'other']}, {'left', 'root'})
        self.compare_revision(engine, facts, {'body:leaf': 'return 4'}, {'leaf', 'right', 'root'})


if __name__ == '__main__':
    unittest.main()
