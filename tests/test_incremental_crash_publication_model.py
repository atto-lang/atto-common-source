"""Bounded abstract durable-publication model; not a filesystem proof."""
from itertools import product
import unittest

# Durable slots store complete generation records or None. The durable
# selector is the sole commit point. Assume atomic durable record writes,
# atomic selector writes, and ordering after a successful persistence barrier.
def recover(slots, selector):
    record = slots[selector]
    if record is None:
        raise ValueError("selector references absent record")
    return record


def publish(slots, selector, candidate, cut, mutant=None):
    target = 1 - selector
    # The candidate contains the complete logical transaction, including
    # both the forward and reverse indexes (represented as two-bit masks).
    durable = list(slots)
    chosen = selector
    if mutant == "early_selector" and cut >= 1:
        chosen = target
    if cut >= 2:
        durable[target] = candidate if mutant != "torn_record" else (candidate[0], candidate[1], slots[selector][2])
    if cut >= 3 and mutant != "missing_selector":
        chosen = target
    return tuple(durable), chosen


def reverse(mask):
    return ((mask & 1) << 1) | ((mask & 2) >> 1)


def audit(mutant=None):
    checked = violations = 0
    for active, old_mask, next_mask, final_mask, cut1, cut2 in product(
        range(2), range(4), range(4), range(4), range(4), range(4)
    ):
        old = (1, old_mask, reverse(old_mask))
        slots = [None, None]
        slots[active] = old
        # The inactive slot may contain a previous committed generation.
        slots[1-active] = (0, 0, 0)
        expected = old
        try:
            for mask, cut in ((next_mask, cut1), (final_mask, cut2)):
                candidate = (expected[0] + 1, mask, reverse(mask))
                slots, active = publish(slots, active, candidate, cut, mutant)
                if cut == 3:
                    expected = candidate
                actual = recover(slots, active)
                if actual != expected or actual[2] != reverse(actual[1]):
                    raise AssertionError("wrong recovered generation or index")
        except (AssertionError, ValueError):
            violations += 1
        checked += 1
    return checked, violations


class CrashPublicationModel(unittest.TestCase):
    def test_all_two_attempt_crash_cuts(self):
        checked, violations = audit()
        self.assertEqual(checked, 2048)
        self.assertEqual(violations, 0)
        print(f"histories={checked} violations={violations}")

    def test_mutations_are_detected(self):
        for mutant in ("early_selector", "torn_record", "missing_selector"):
            checked, violations = audit(mutant)
            self.assertGreater(violations, 0, mutant)
            print(f"{mutant}: {violations}/{checked} histories violate recovery")


if __name__ == "__main__":
    unittest.main()
