"""SQLite reference checks; not a production index or compiler proof."""
from concurrent.futures import ThreadPoolExecutor
from pathlib import Path
import sqlite3
import tempfile
from threading import Barrier
import unittest


def connect(path):
    db = sqlite3.connect(path, isolation_level=None, timeout=5)
    db.execute('PRAGMA synchronous=FULL')
    db.execute('PRAGMA wal_autocheckpoint=0')
    return db


def reverse(mask):
    return ((mask & 1) << 1) | ((mask & 2) >> 1)


def read(db):
    return db.execute('SELECT generation, forward, backward FROM state').fetchall()


def compete(path, barrier, ticket, mask):
    db = connect(path)
    try:
        barrier.wait(timeout=5)
        db.execute('BEGIN IMMEDIATE')
        changed = db.execute(
            'UPDATE state SET generation=generation+1, forward=?, backward=? '
            'WHERE generation=?', (mask, reverse(mask), ticket)
        ).rowcount
        db.execute('COMMIT' if changed == 1 else 'ROLLBACK')
        return changed, mask
    finally:
        db.close()


class WriterCheckpointParity(unittest.TestCase):
    def test_two_writers_pinned_reader_and_checkpoint(self):
        with tempfile.TemporaryDirectory() as directory:
            for a in range(4):
                for b in range(4):
                    path = str(Path(directory) / f'{a}-{b}.db')
                    owner = connect(path)
                    reader = None
                    try:
                        self.assertEqual(owner.execute('PRAGMA journal_mode=WAL').fetchone(), ('wal',))
                        owner.execute('CREATE TABLE state(generation INTEGER, forward INTEGER, backward INTEGER)')
                        owner.execute('INSERT INTO state VALUES(0,1,2)')
                        self.assertEqual(owner.execute('PRAGMA wal_checkpoint(TRUNCATE)').fetchone()[0], 0)
                        reader = connect(path)
                        reader.execute('BEGIN')
                        self.assertEqual(read(reader), [(0, 1, 2)])
                        barrier = Barrier(2)
                        with ThreadPoolExecutor(max_workers=2) as pool:
                            first = pool.submit(compete, path, barrier, 0, a)
                            second = pool.submit(compete, path, barrier, 0, b)
                            outcomes = [first.result(timeout=10), second.result(timeout=10)]
                        self.assertEqual(sorted(n for n, _ in outcomes), [0, 1])
                        winner = next(mask for n, mask in outcomes if n == 1)
                        self.assertEqual(read(owner), [(1, winner, reverse(winner))])
                        self.assertEqual(read(reader), [(0, 1, 2)])
                        owner.execute('PRAGMA busy_timeout=0')
                        self.assertEqual(owner.execute('PRAGMA wal_checkpoint(TRUNCATE)').fetchone()[0], 1)
                        reader.execute('COMMIT')
                        self.assertEqual(read(reader), read(owner))
                        self.assertEqual(owner.execute('PRAGMA wal_checkpoint(TRUNCATE)').fetchone(), (0, 0, 0))
                        self.assertEqual(owner.execute('PRAGMA integrity_check').fetchall(), [('ok',)])
                    finally:
                        if reader is not None:
                            reader.close()
                        owner.close()
        print('16 writer races, 32 writer attempts, 16 pinned checkpoints, 16 released checkpoints')


if __name__ == '__main__':
    unittest.main()
