"""Host controls for the report. These tests do not execute guest code."""
import contextlib
import io
import json
import sys
import tempfile
import unittest
from pathlib import Path
from unittest.mock import patch

from cases import cases
from widths import caught_cases, width_cases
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

    def test_caught_overflow(self):
        self.root = self.root / "caught"
        self.assertEqual(self.invoke("--caught"), 0)
        programs = list(caught_cases())
        self.assertEqual(len(programs), 54)
        for case in programs:
            self.assertIn('err.message == "integer overflow"', case.source)
            self.assertEqual(classify(case, "bounds", ""), "failed")
            self.assertEqual(classify(case, "3", ""), "failed")
            self.assertEqual(classify(case, "42", ""), "executed")

    def test_width_controls(self):
        self.root = self.root / "widths"
        self.assertEqual(self.invoke("--widths"), 0)
        programs = {case.name: case for case in width_cases()}
        self.assertEqual(len(programs), 162)
        self.assertIn("18446744073709551615", programs["width-uint-max"].source)
        self.assertIn("-2147483649", programs["width-int32-below"].source)
        rows = {key: "42" for key in programs}
        rows["width-i32-max"] = "reject"
        for name in ("int32", "i32"):
            rows[f"width-{name}-overflow"] = "error\tOverflowException"
            rows[f"width-{name}-above"] = "reject\tE_I32_RANGE: outside"
        for backend in BACKENDS:
            (self.root / (backend + ".revision")).write_text("test\n")
            (self.root / (backend + ".tsv")).write_text(
                "".join(f"{key}\t{value}\n" for key, value in rows.items()))
        self.assertEqual(self.invoke("--widths", "--report"), 1)
        results = json.loads((self.root / "report.json").read_text())["cases"]
        for suffix, status in (("overflow", "checked"), ("above", "rejected")):
            self.assertEqual(results["width-int32-" + suffix]["runs"]["net"]["status"], status)
            self.assertEqual(results["width-i32-" + suffix]["runs"]["net"]["status"], "unverified")

    def test_width_failures_require_specific_diagnostics(self):
        programs = {case.name: case for case in width_cases()}
        overflow = programs["width-int32-overflow"]
        for result in ("bounds", "reject", "error"):
            self.assertEqual(classify(overflow, result, "unknown"), "unverified")
        self.assertEqual(classify(overflow, "1", ""), "failed")
        self.assertEqual(classify(overflow, "error", "1", "rs"), "checked")
        self.assertEqual(classify(overflow, "error", "1", "llvm"), "unverified")
        self.assertEqual(classify(overflow, "error", "GuestOrdinaryThrow: ORES_I64_OVERFLOW", "java"), "unverified")
        self.assertEqual(classify(overflow, "error",
            "dev.oreslang.runtime.GuestOrdinaryThrow: ORES_I64_OVERFLOW", "java"), "checked")
        self.assertEqual(classify(overflow, "error",
            "dev.oreslang.runtime.GuestOrdinaryThrow: ORES_I64_DIVISION_BY_ZERO", "java"), "unverified")
        self.assertEqual(classify(programs["width-int32-above"], "reject", "unsupported"), "unverified")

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
