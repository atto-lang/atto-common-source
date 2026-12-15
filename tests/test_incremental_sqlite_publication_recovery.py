"""SQLite reference transaction crash test, not a production compiler test."""
import os
import sqlite3
import subprocess
import sys
import tempfile
import unittest
from pathlib import Path


def connect(path):
    db = sqlite3.connect(path, isolation_level=None)
    db.execute("PRAGMA journal_mode=DELETE")
    db.execute("PRAGMA synchronous=FULL")
    return db


def initialize(path):
    with connect(path) as db:
        db.executescript("""
            CREATE TABLE publication(generation INTEGER NOT NULL);
            CREATE TABLE forward_edge(src INTEGER, dst INTEGER);
            CREATE TABLE reverse_edge(src INTEGER, dst INTEGER);
            BEGIN;
            INSERT INTO publication VALUES (1);
            INSERT INTO forward_edge VALUES (0, 1);
            INSERT INTO reverse_edge VALUES (1, 0);
            COMMIT;
        """)
    db.close()


def writer(path, cut, generation, mask):
    db = connect(path)
    edges = [(i, 1-i) for i in range(2) if mask & (1 << i)]
    db.execute("BEGIN IMMEDIATE")
    db.execute("DELETE FROM forward_edge")
    db.executemany("INSERT INTO forward_edge VALUES (?, ?)", edges)
    if cut == 0:
        os._exit(91)
    db.execute("DELETE FROM reverse_edge")
    db.executemany("INSERT INTO reverse_edge VALUES (?, ?)", [(b, a) for a, b in edges])
    if cut == 1:
        os._exit(91)
    db.execute("UPDATE publication SET generation=?", (generation,))
    if cut == 2:
        os._exit(91)
    db.execute("COMMIT")
    os._exit(91)


def read(path):
    db = connect(path)
    try:
        assert db.execute("PRAGMA integrity_check").fetchone() == ("ok",)
        db.execute("BEGIN")
        generations = db.execute("SELECT generation FROM publication").fetchall()
        forward = db.execute("SELECT src,dst FROM forward_edge ORDER BY src,dst").fetchall()
        reverse = db.execute("SELECT src,dst FROM reverse_edge ORDER BY src,dst").fetchall()
        db.execute("COMMIT")
        return generations, forward, reverse
    finally:
        db.close()


def expected(generation, mask):
    edges = [(i, 1-i) for i in range(2) if mask & (1 << i)]
    return [(generation,)], edges, sorted((b, a) for a, b in edges)


class SQLitePublicationRecovery(unittest.TestCase):
    def test_process_exit_at_transaction_boundaries(self):
        cases = 0
        with tempfile.TemporaryDirectory() as directory:
            for first in range(4):
                for second in range(4):
                    path = str(Path(directory) / f"{first}-{second}.sqlite")
                    initialize(path)
                    gen, mask = 1, 1
                    for cut, next_mask in ((first, 2), (second, 3)):
                        child = subprocess.run([sys.executable, __file__, "writer", path,
                                                str(cut), str(gen + 1), str(next_mask)],
                                               capture_output=True, timeout=10)
                        self.assertEqual(child.returncode, 91, child.stderr)
                        if cut == 3:
                            gen, mask = gen + 1, next_mask
                        self.assertEqual(read(path), expected(gen, mask))
                        cases += 1
        self.assertEqual(cases, 32)
        print(f"sqlite process-exit recovery checks={cases}")


if __name__ == "__main__":
    if len(sys.argv) == 6 and sys.argv[1] == "writer":
        writer(sys.argv[2], *(int(v) for v in sys.argv[3:]))
    unittest.main()
