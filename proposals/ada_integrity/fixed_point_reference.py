"""Proposed integer-only fixed-point reference semantics."""
import unittest

def round_even(n, d):
    if d <= 0:
        raise ValueError("denominator")
    q, r = divmod(abs(n), d)
    q += int(2*r > d or (2*r == d and q % 2 == 1))
    return -q if n < 0 else q

def rescale(raw, old_scale, new_scale, lo, hi):
    if min(old_scale, new_scale) <= 0 or lo > hi:
        raise ValueError("invalid representation")
    result = round_even(raw * new_scale, old_scale)
    if not lo <= result <= hi:
        raise OverflowError("fixed-point range")
    return result

class Tests(unittest.TestCase):
    def test_ties(self):
        for n, expected in [(1,0),(3,2),(5,2),(7,4),(-1,0),(-3,-2),(-5,-2),(-7,-4)]:
            self.assertEqual(round_even(n,2), expected)
    def test_error_bound_and_symmetry(self):
        for n in range(-100,101):
            for d in range(1,21):
                q = round_even(n,d)
                self.assertLessEqual(2*abs(n-q*d),d)
                self.assertEqual(q,-round_even(-n,d))
                if 2*abs(n-q*d)==d:
                    self.assertEqual(q%2,0)
    def test_rescale(self):
        self.assertEqual(rescale(125,100,10,-100,100),12)
        self.assertEqual(rescale(135,100,10,-100,100),14)
        with self.assertRaises(OverflowError):
            rescale(100,1,10,-100,100)
    def test_invalid(self):
        with self.assertRaises(ValueError):
            rescale(1,0,1,-1,1)
        with self.assertRaises(ValueError):
            rescale(1,1,1,1,-1)

if __name__ == "__main__":
    unittest.main()
