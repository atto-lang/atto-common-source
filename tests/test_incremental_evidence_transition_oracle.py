"""Differential checks of the actual SQLite store, not a SQLite refinement proof."""
from contextlib import closing
from hashlib import sha256
from itertools import product
from pathlib import Path
import sqlite3
import tempfile
import unittest

from experiments.incremental_evidence_store import EvidenceStore, RevisionConflict
from experiments.incremental_query import QueryEngine
from test_incremental_evidence_crash_boundary import manifest

LIMIT = 9223372036854775807


def oracle(state, expected, candidate, valid_payload):
    revision, old = state
    if type(expected) is not int or expected < 0 or expected > LIMIT or not valid_payload:
        return ValueError, state
    if expected != revision:
        return RevisionConflict, state
    if candidate == old:
        return revision, state
    if revision == LIMIT:
        return OverflowError, state
    return revision + 1, (revision + 1, candidate)


def seed(path, schema, state):
    # Trusted test setup, only to reach otherwise inaccessible boundary states.
    revision, payload = state
    with closing(sqlite3.connect(path)) as db, db:
        db.execute('DELETE FROM evidence')
        if revision:
            db.execute('INSERT INTO evidence VALUES(1,?,?,?,?)',
                       (revision, schema, sha256(payload).hexdigest(), payload))


class EvidenceTransitionOracle(unittest.TestCase):
    def check_step(self, store, state, expected, candidate, valid):
        outcome, after = oracle(state, expected, candidate, valid)
        if isinstance(outcome, type):
            with self.assertRaises(outcome) as err:
                store.publish(expected, candidate)
            self.assertIs(type(err.exception), outcome)
        else:
            self.assertEqual(store.publish(expected, candidate), outcome)
        self.assertEqual(store.load(), after)
        return after

    def test_boundary_states_and_failure_precedence(self):
        a, b = manifest(1), manifest(2)
        schema = QueryEngine().schema_version
        states = [(0, None)] + [(r, p) for r in (1, LIMIT - 1, LIMIT) for p in (a, b)]
        expected_values = (0, 1, LIMIT - 1, LIMIT, -1, LIMIT + 1, True, '1', None)
        candidates = ((a, True), (b, True), (b'{}', False))
        count = 0
        for mode in ('delete', 'wal'):
            with tempfile.TemporaryDirectory() as root:
                path = Path(root) / 'evidence.sqlite'
                store = EvidenceStore(path, schema)
                with closing(sqlite3.connect(path)) as db:
                    self.assertEqual(db.execute('PRAGMA journal_mode=' + mode).fetchone()[0], mode)
                for state, expected, (candidate, valid) in product(states, expected_values, candidates):
                    seed(path, schema, state)
                    self.assertEqual(store.load(), state)
                    self.check_step(store, state, expected, candidate, valid)
                    count += 1
                with closing(sqlite3.connect(path)) as db:
                    self.assertEqual(db.execute('PRAGMA integrity_check').fetchall(), [('ok',)])
        self.assertEqual(count, 378)
        print('BOUNDARY_TRANSITIONS=378')

    def test_short_histories_with_reopen_and_stale_retries(self):
        a, b = manifest(1), manifest(2)
        schema = QueryEngine().schema_version
        # current publish A/B, stale retry A/B, malformed current publication
        actions = ((0, a, True), (0, b, True), (-1, a, True),
                   (-1, b, True), (0, b'{}', False))
        count = histories = 0
        with tempfile.TemporaryDirectory() as root:
            path = Path(root) / 'evidence.sqlite'
            store = EvidenceStore(path, schema)
            with closing(sqlite3.connect(path)) as db:
                self.assertEqual(db.execute('PRAGMA journal_mode=wal').fetchone()[0], 'wal')
            for history in product(actions, repeat=3):
                state = (1, a)
                seed(path, schema, state)
                for delta, candidate, valid in history:
                    store = EvidenceStore(path, schema)
                    self.assertEqual(store.load(), state)
                    state = self.check_step(store, state, state[0] + delta, candidate, valid)
                    count += 1
                histories += 1
            with closing(sqlite3.connect(path)) as db:
                self.assertEqual(db.execute('PRAGMA integrity_check').fetchall(), [('ok',)])
        self.assertEqual((histories, count), (125, 375))
        print('REOPEN_HISTORIES=125 HISTORY_TRANSITIONS=375')


if __name__ == '__main__':
    unittest.main()
