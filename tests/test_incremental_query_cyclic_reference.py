"""Discovery adapter for the standalone model; not compiler refinement."""
import runpy
import unittest
from pathlib import Path

MODEL = Path(__file__).resolve().parents[1] / "tools" / "incremental_cyclic_reference_check.py"


class CyclicReferenceTests(unittest.TestCase):
    def test_exhaustive_census(self):
        model = runpy.run_path(str(MODEL))
        self.assertEqual(model["run"](), model["EXPECTED"])

    def test_check_cannot_be_optimized_away(self):
        model = runpy.run_path(str(MODEL))
        with self.assertRaises(AssertionError):
            model["check"](False, "negative control")


if __name__ == "__main__":
    unittest.main()
