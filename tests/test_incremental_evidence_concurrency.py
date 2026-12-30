"""Actual local SQLite reader/writer isolation; evidence only, not cache authority."""
from concurrent.futures import ThreadPoolExecutor
from contextlib import closing
from pathlib import Path
import sqlite3
import tempfile
import threading
import unittest

from experiments.incremental_evidence_store import EvidenceStore, _Connection
from experiments.incremental_query import QueryEngine
from test_incremental_evidence_crash_boundary import manifest


def setup_store(path, mode):
    store = EvidenceStore(path, QueryEngine().schema_version)
    with closing(sqlite3.connect(path)) as db:
        actual, = db.execute('PRAGMA journal_mode=' + mode).fetchone()
        if actual != mode:
            raise AssertionError((actual, mode))
    return store


class PausedRead:
    def __init__(self, db, reached, release):
        self.db, self.reached, self.release = db, reached, release

    def execute(self, sql, *args):
        # Pause after _read fetched metadata, before fetching payload bytes.
        if sql == 'SELECT manifest FROM evidence WHERE slot=1':
            self.reached.set()
            if not self.release.wait(10):
                raise TimeoutError('reader was not released')
        return self.db.execute(sql, *args)


class PausedConnection(_Connection):
    def __init__(self, path, reached, release):
        super().__init__(path)
        self.reached, self.release = reached, release

    def __enter__(self):
        return PausedRead(super().__enter__(), self.reached, self.release)


class PausedStore(EvidenceStore):
    def __init__(self, path, schema, reached, release):
        self.reached, self.release = reached, release
        super().__init__(path, schema)

    def _connect(self):
        return PausedConnection(self.path, self.reached, self.release)


class EvidenceConcurrency(unittest.TestCase):
    def test_wal_writer_commits_between_reader_queries(self):
        values = [manifest(i) for i in range(9)]
        with tempfile.TemporaryDirectory() as tmp:
            path = Path(tmp) / 'evidence.sqlite'
            store = setup_store(path, 'wal')
            self.assertEqual(store.publish(0, values[0]), 1)
            with ThreadPoolExecutor(max_workers=1) as pool:
                for rev in range(1, 9):
                    reached, release = threading.Event(), threading.Event()
                    reader = PausedStore(path, store.schema, reached, release)
                    pending = pool.submit(reader.load)
                    try:
                        self.assertTrue(reached.wait(10))
                        self.assertEqual(store.publish(rev, values[rev]), rev + 1)
                        self.assertEqual(store.load(), (rev + 1, values[rev]))
                    finally:
                        release.set()
                    self.assertEqual(pending.result(timeout=10), (rev, values[rev - 1]))
            with closing(sqlite3.connect(path)) as db:
                self.assertEqual(db.execute('PRAGMA integrity_check').fetchall(), [('ok',)])
        print('WAL_SPLIT_READ_INTERLEAVINGS=8')

    def test_concurrent_readers_observe_monotone_complete_generations(self):
        values = [None] + [manifest(i) for i in range(1, 34)]
        for mode in ('delete', 'wal'):
            with self.subTest(mode=mode), tempfile.TemporaryDirectory() as tmp:
                path = Path(tmp) / 'evidence.sqlite'
                store = setup_store(path, mode)
                self.assertEqual(store.publish(0, values[1]), 1)
                start = threading.Barrier(4, timeout=10)

                def writer():
                    start.wait()
                    for rev in range(2, 34):
                        self.assertEqual(store.publish(rev - 1, values[rev]), rev)

                def reader():
                    start.wait()
                    previous = 1
                    for _ in range(64):
                        rev, data = store.load()
                        self.assertLessEqual(previous, rev)
                        self.assertLessEqual(rev, 33)
                        self.assertEqual(data, values[rev])
                        previous = rev

                with ThreadPoolExecutor(max_workers=4) as pool:
                    jobs = [pool.submit(writer)] + [pool.submit(reader) for _ in range(3)]
                    for job in jobs:
                        job.result(timeout=30)
                self.assertEqual(store.load(), (33, values[33]))
                with closing(sqlite3.connect(path)) as db:
                    self.assertEqual(db.execute('PRAGMA integrity_check').fetchall(), [('ok',)])
        print('CONCURRENT_WRITES=64 CONCURRENT_READS=384 JOURNAL_MODES=2')


if __name__ == '__main__':
    unittest.main()
