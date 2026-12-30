"""Aggregate UTF-8 snapshot budget: reference-only, not compiler proof."""
import itertools
import json
import tempfile
import unittest
from pathlib import Path
from unittest.mock import patch

from experiments.incremental_query import QueryEngine
from experiments.incremental_snapshot import (
    _canonical_bounded, encode_snapshot, restore_snapshot, save_snapshot,
)

AUTH = dict(secret=b"k" * 32, context="aggregate-budget-test")


class AggregateBudgetTests(unittest.TestCase):
    def test_canonical_exact_limits(self):
        values = [None, True, False, 0, 12, -2, 1.5, "", "a", "é", "😀",
                  "\n", '"', "\\"]
        values += [list(a) for a in itertools.product(values, repeat=2)]
        values += [{"z": v, "a": [v]} for v in values[:14]]
        checks = 0
        for value in values:
            expected = json.dumps(value, sort_keys=True, ensure_ascii=False,
                                  separators=(',', ':'), allow_nan=False).encode('utf-8')
            for limit in range(len(expected) + 2):
                if limit < len(expected):
                    with self.assertRaisesRegex(ValueError, "snapshot byte limit"):
                        _canonical_bounded(value, limit)
                else:
                    self.assertEqual(_canonical_bounded(value, limit), expected)
                checks += 1
        self.assertEqual(len(values), 224)
        self.assertEqual(checks, 2706)

    def test_actual_snapshot_boundary_and_rollback(self):
        engine = QueryEngine()
        engine.set_input("registry", [])
        engine.set_input("toolchain:llvm", "é😀" * 32)
        before = engine.result("link", "llvm")
        data = encode_snapshot(engine, **AUTH)
        limit = len(data) - 32
        with patch("experiments.incremental_snapshot.LIMIT", limit):
            self.assertEqual(encode_snapshot(engine, **AUTH), data)
            warm = restore_snapshot(data, current_inputs=dict(engine._inputs), **AUTH)
            self.assertEqual(warm.result("link", "llvm"), before)
        with tempfile.TemporaryDirectory() as root:
            path = Path(root) / "graph"
            save_snapshot(path, engine, **AUTH)
            with patch("experiments.incremental_snapshot.LIMIT", limit - 1):
                with self.assertRaisesRegex(ValueError, "snapshot byte limit"):
                    save_snapshot(path, engine, **AUTH)
            self.assertEqual(path.read_bytes(), data)
            self.assertEqual(list(Path(root).iterdir()), [path])

    def test_finite_budget_model_and_omission_controls(self):
        # Abstract byte lengths; independent oracle is the full sum.
        cases = 0
        mutants = [0, 0, 0]
        for chunks in itertools.product(range(5), repeat=5):
            for cap in range(16):
                used = 0
                admitted = True
                for count in chunks:
                    if count > cap - used:
                        admitted = False
                        break
                    used += count
                self.assertEqual(admitted, sum(chunks) <= cap)
                if admitted:
                    self.assertEqual(used, sum(chunks))
                mutants[0] += (sum(chunks) < cap) != admitted
                mutants[1] += all(c <= cap for c in chunks) != admitted
                mutants[2] += (sum(chunks[:-1]) <= cap) != admitted
                cases += 1
        self.assertEqual(cases, 50000)
        self.assertEqual(mutants, [2999, 19966, 6166])
