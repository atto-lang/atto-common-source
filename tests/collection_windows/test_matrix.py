"""Host controls for the report. These tests do not execute guest code."""
import contextlib
import io
import sys
import tempfile
import unittest
from pathlib import Path
from unittest.mock import patch

from cases import cases
from matrix import BACKENDS, classify, main


class MatrixTests(unittest.TestCase):
    def setUp(self):
        folder = tempfile.TemporaryDirectory()
        self.addCleanup(folder.cleanup)
        self.root = Path(folder.name)
        self.programs = {case.name: case for case in cases()}
        self.assertEqual(self.invoke(), 0)

    def invoke(self, *args):
        with patch.object(sys, "argv", ["matrix.py", str(self.root), *args]):
            with contextlib.redirect_stdout(io.StringIO()):
                return main()

    def test_guest_integrity(self):
        self.assertEqual(len(self.programs), 275)
        (self.root / "control.atto").write_text("changed")
        with self.assertRaisesRegex(ValueError, "changed guest"):
            self.invoke("--report")

    def test_wrong_return_is_not_a_success(self):
        control = self.programs["control"]
        self.assertEqual(classify(control, "42", ""), "executed")
        for result in ("0", "reject", "bounds", "error"):
            self.assertEqual(classify(control, result, ""), "failed")

    def test_negative_requires_specific_evidence(self):
        self.assertEqual(classify(self.programs["resize-live"], "reject", "syntax error"), "unverified")
        self.assertEqual(classify(self.programs["bounds-empty"], "error", "compiler exception"), "failed")
        self.assertEqual(classify(self.programs["bounds-empty"], "reject", "unsupported"), "failed")

    def test_missing_duplicate_and_unsupported(self):
        rows = [name + "\treject\tE_UNSUPPORTED\n" for name in self.programs]
        for backend in BACKENDS:
            (self.root / (backend + ".revision")).write_text("test\n")
            (self.root / (backend + ".tsv")).write_text("".join(rows))
        self.assertEqual(self.invoke("--report"), 1)
        table = self.root / (BACKENDS[0] + ".tsv")
        table.write_text("".join(rows[:-1]))
        with self.assertRaisesRegex(ValueError, "missing"):
            self.invoke("--report")
        table.write_text("".join(rows + rows[:1]))
        with self.assertRaisesRegex(ValueError, "duplicate"):
            self.invoke("--report")


if __name__ == "__main__":
    unittest.main()
