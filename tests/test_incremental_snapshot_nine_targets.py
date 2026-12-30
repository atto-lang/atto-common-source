"""Bounded authenticated restart differential of the reference query engine."""
import unittest
from collections import Counter
from experiments.incremental_snapshot import encode_snapshot, restore_snapshot
from test_incremental_query_nine_target_migration import (
    TARGETS, ROOTS, NAMES, fixture, fresh, affected, objects_recomputed,
)

AUTH = dict(secret=b'fixture-only-key-not-production!' * 2,
            context='reference/nine-targets/owner')


class SnapshotNineTargets(unittest.TestCase):
    def test_all_dags_restart_and_body_edits(self):
        for mask in range(64):
            facts, graph = fixture(mask)
            q = fresh(facts)
            old = tuple(q.result(*key) for key in ROOTS)
            data = encode_snapshot(q, **AUTH)
            warm = restore_snapshot(data, current_inputs=facts, **AUTH)
            self.assertEqual(tuple(warm.result(*key) for key in ROOTS), old)
            self.assertFalse(warm.computations)
            self.assertFalse(warm.validations)
            self.assertEqual(warm.dependency_manifest(), q.dependency_manifest())
            self.assertEqual(warm._heights, q._heights)
            for changed in NAMES:
                edited = dict(facts, **{'body:' + changed: 'return 2'})
                warm = restore_snapshot(data, current_inputs=edited, **AUTH)
                cold = fresh(edited)
                self.assertEqual(tuple(warm.result(*key) for key in ROOTS),
                                 tuple(cold.result(*key) for key in ROOTS))
                self.assertEqual(warm.dependency_manifest(), cold.dependency_manifest())
                self.assertEqual(objects_recomputed(warm, Counter()),
                                 {(t, n) for t in TARGETS for n in affected(graph, changed)})
                self.assertEqual(warm._heights, cold._heights)
        print('UNCHANGED_RESTARTS=64 EDITED_RESTARTS=256 TARGET_RESULTS=2880 OBJECT_DECISIONS=9216')

    def test_toolchain_and_deleted_provider_restart(self):
        facts, _ = fixture(63)
        q = fresh(facts)
        for key in ROOTS:
            q.result(*key)
        data = encode_snapshot(q, **AUTH)
        for target in TARGETS:
            edited = dict(facts, **{'toolchain:' + target: 'v2'})
            warm = restore_snapshot(data, current_inputs=edited, **AUTH)
            cold = fresh(edited)
            self.assertEqual(tuple(warm.result(*key) for key in ROOTS),
                             tuple(cold.result(*key) for key in ROOTS))
            self.assertEqual(objects_recomputed(warm, Counter()),
                             {(target, n) for n in NAMES})
            self.assertEqual(warm.dependency_manifest(), cold.dependency_manifest())
            deleted = dict(facts)
            del deleted['toolchain:' + target]
            warm = restore_snapshot(data, current_inputs=deleted, **AUTH)
            cold = fresh(deleted)
            for engine in (warm, cold):
                with self.assertRaisesRegex(ValueError, 'Missing toolchain contract'):
                    engine.result('link', target)
            for key in ROOTS:
                if key[1] != target:
                    self.assertEqual(warm.result(*key), cold.result(*key))
            self.assertEqual(warm._active, set())
            self.assertEqual(warm._frames, [])
        print('TOOLCHAIN_RESTARTS=9 DELETED_PROVIDER_RESTARTS=9 TARGET_RESULTS=153')


if __name__ == '__main__':
    unittest.main()
