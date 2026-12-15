"""Writer and reader share the reference snapshot admission domain."""
import tempfile
import unittest
from pathlib import Path

from experiments.incremental_query import QueryEngine
from experiments.incremental_snapshot import encode_snapshot, restore_snapshot, save_snapshot

AUTH = dict(secret=b"k" * 32, context="writer-reader-domain")


class SnapshotWriterReaderDomain(unittest.TestCase):
    def test_exact_identity_boundary_and_rejected_oversize(self):
        for size in (1, 4096):
            q = QueryEngine()
            name = "é" * size
            q.set_input(name, 42)
            expected = q.result("input", name)
            data = encode_snapshot(q, **AUTH)
            restored = restore_snapshot(data, current_inputs={name: 42}, **AUTH)
            self.assertEqual(restored.result("input", name), expected)
            self.assertFalse(restored.validations)
        for present in (False, True):
            q = QueryEngine()
            name = "x" * 4097
            if present:
                q.set_input(name, 42)
            q.result("input", name)
            with self.assertRaisesRegex(ValueError, "invalid query identity"):
                encode_snapshot(q, **AUTH)

    def test_composite_result_budget_and_save_rollback(self):
        q = QueryEngine()
        q.apply_inputs({"registry": ["f"], "signature:f": "small",
                        "effects:f": [], "body:f": "return 42", "calls:f": []})
        q.result("typed", "f")
        with tempfile.TemporaryDirectory() as directory:
            path = Path(directory) / "snapshot"
            save_snapshot(path, q, **AUTH)
            original = path.read_bytes()
            # Each input is independently within 1 MiB. The typed result
            # embeds both fields and exceeds the reader's node value budget.
            q.apply_inputs({"signature:f": "s" * 600000,
                            "body:f": "b" * 600000})
            q.result("typed", "f")
            with self.assertRaisesRegex(ValueError, "1 MiB"):
                save_snapshot(path, q, **AUTH)
            self.assertEqual(path.read_bytes(), original)
            self.assertEqual(list(Path(directory).iterdir()), [path])
            q.apply_inputs({"signature:f": "small", "body:f": "return 43"})
            expected = q.result("typed", "f")
            save_snapshot(path, q, **AUTH)
            restored = restore_snapshot(path.read_bytes(),
                                        current_inputs=dict(q._inputs), **AUTH)
            self.assertEqual(restored.result("typed", "f"), expected)
            self.assertFalse(restored.validations)

    def test_missing_input_roundtrip_at_identity_boundary(self):
        q = QueryEngine()
        name = "x" * 4096
        missing = q.result("input", name)
        data = encode_snapshot(q, **AUTH)
        restored = restore_snapshot(data, current_inputs={}, **AUTH)
        self.assertEqual(restored.result("input", name), missing)
        self.assertFalse(restored.validations)
        restored.set_input(name, 43)
        self.assertEqual(restored.result("input", name).value, 43)
