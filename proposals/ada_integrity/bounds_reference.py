"""Reference model only; not an Atto compiler or proof certificate."""
import unittest

def narrow(value, lo, hi):
    if lo > hi:
        raise ValueError("invalid range")
    if not lo <= value <= hi:
        raise OverflowError("range")
    return value

def modular(value, modulus):
    if modulus <= 0:
        raise ValueError("invalid modulus")
    return value % modulus

class ReferenceTests(unittest.TestCase):
    def test_ranges_exhaustive_small_domain(self):
        for lo in range(-4, 5):
            for hi in range(lo, 5):
                for x in range(-8, 9):
                    if lo <= x <= hi:
                        self.assertEqual(narrow(x, lo, hi), x)
                    else:
                        with self.assertRaises(OverflowError):
                            narrow(x, lo, hi)
    def test_invalid_range(self):
        with self.assertRaises(ValueError):
            narrow(0, 1, 0)
    def test_modular(self):
        for m in range(1, 17):
            for x in range(-64, 65):
                r = modular(x, m)
                self.assertTrue(0 <= r < m)
                self.assertEqual((x-r) % m, 0)
    def test_invalid_modulus(self):
        for m in (0, -1):
            with self.assertRaises(ValueError):
                modular(1, m)

if __name__ == "__main__":
    unittest.main()
