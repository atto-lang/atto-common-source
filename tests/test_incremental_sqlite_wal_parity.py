"""SQLite WAL reference publication: process exit, snapshot isolation, stale writers."""
import os
import sqlite3
import subprocess
import sys
import tempfile
import unittest
from pathlib import Path


def connect(path):
    db = sqlite3.connect(path, isolation_level=None, timeout=5)
    if db.execute('PRAGMA journal_mode=WAL').fetchone() != ('wal',):
        raise RuntimeError('WAL unavailable')
    db.execute('PRAGMA synchronous=FULL')
    return db


def init(db):
    db.executescript('CREATE TABLE state(g INTEGER NOT NULL, f INTEGER NOT NULL, r INTEGER NOT NULL); INSERT INTO state VALUES(0,1,2);')


def reverse(mask):
    return ((mask & 1) << 1) | ((mask & 2) >> 1)


def read(db):
    return db.execute('SELECT g,f,r FROM state').fetchall()


def publish(db, expected, mask, cut=None):
    db.execute('BEGIN IMMEDIATE')
    if db.execute('SELECT g FROM state').fetchall() != [(expected,)]:
        db.execute('ROLLBACK')
        return False
    db.execute('UPDATE state SET f=?', (mask,))
    if cut == 0:
        os._exit(91)
    db.execute('UPDATE state SET r=?', (reverse(mask),))
    if cut == 1:
        os._exit(91)
    db.execute('UPDATE state SET g=g+1')
    if cut == 2:
        os._exit(91)
    db.execute('COMMIT')
    if cut == 3:
        os._exit(91)
    return True


class WalPublicationParity(unittest.TestCase):
    def test_paired_exit_cuts(self):
        count = 0
        with tempfile.TemporaryDirectory() as directory:
            for first in range(4):
                for second in range(4):
                    path = str(Path(directory) / f'{first}-{second}.db')
                    db = connect(path)
                    init(db)
                    db.close()
                    generation, mask = 0, 1
                    for cut, candidate in ((first, 2), (second, 3)):
                        run = subprocess.run([sys.executable, __file__, 'child', path, str(generation), str(candidate), str(cut)], capture_output=True, timeout=10)
                        self.assertEqual(run.returncode, 91, run.stderr)
                        if cut == 3:
                            generation, mask = generation + 1, candidate
                        db = connect(path)
                        try:
                            self.assertEqual(read(db), [(generation, mask, reverse(mask))])
                            self.assertEqual(db.execute('PRAGMA integrity_check').fetchall(), [('ok',)])
                        finally:
                            db.close()
                        count += 1
        self.assertEqual(count, 32)
        print(f'WAL recovery checks={count}')

    def test_reader_snapshot_and_stale_writer(self):
        count = 0
        with tempfile.TemporaryDirectory() as directory:
            for mask in range(4):
                path = str(Path(directory) / f'snapshot-{mask}.db')
                writer, reader, stale = (connect(path) for _ in range(3))
                try:
                    init(writer)
                    reader.execute('BEGIN')
                    before = read(reader)
                    ticket = read(stale)[0][0]
                    self.assertTrue(publish(writer, ticket, mask))
                    self.assertEqual(read(reader), before)
                    self.assertFalse(publish(stale, ticket, mask ^ 3))
                    self.assertEqual(read(writer), [(1, mask, reverse(mask))])
                    reader.execute('COMMIT')
                    self.assertEqual(read(reader), read(writer))
                    count += 1
                finally:
                    for db in (writer, reader, stale):
                        db.close()
        self.assertEqual(count, 4)
        print(f'WAL snapshot/stale-writer checks={count}')


if __name__ == '__main__':
    if len(sys.argv) == 6 and sys.argv[1] == 'child':
        publish(connect(sys.argv[2]), *(int(v) for v in sys.argv[3:]))
    unittest.main()
