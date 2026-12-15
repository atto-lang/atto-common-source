"""Bounded two-writer publication model; not a concurrent engine proof."""
from collections import deque
from itertools import product
import unittest

# State: generation, published edge mask, reverse index, writer snapshots.
# A writer snapshot is (observed generation, candidate edge mask), or None.
INITIAL = (0, 0, 0, (None, None))
ACTIONS = tuple(("begin", w, m) for w, m in product(range(2), range(4))) + tuple(
    (op, w, 0) for op, w in product(("commit", "abort"), range(2))
)
DEPTH = 8


def reverse(mask):
    # Two directed edges, A->B and B->A; reverse swaps their bit positions.
    return ((mask & 1) << 1) | ((mask & 2) >> 1)


def transition(state, action, mutant=None):
    gen, forward, back, writers = state
    op, w, mask = action
    slots = list(writers)
    if op == "begin":
        if slots[w] is None:
            slots[w] = (gen, mask)
    elif slots[w] is not None:
        observed, candidate = slots[w]
        slots[w] = None
        if op == "commit" and (observed == gen or mutant == "stale"):
            gen += 1
            forward = candidate
            if mutant != "torn":
                back = reverse(candidate)
        elif op == "abort" and mutant == "abort":
            forward = candidate
            back = reverse(candidate)
    return gen, forward, back, tuple(slots)


def oracle(state, action, result):
    gen, forward, back, slots = state
    g, f, b, next_slots = result
    op, w, mask = action
    active = slots[w]
    accepted = op == "commit" and active is not None and active[0] == gen
    # Independently express both the publication contract and slot ownership.
    if g != gen + int(accepted):
        return False
    if f != (active[1] if accepted else forward):
        return False
    expected_back = sum(1 << (1 - i) for i in range(2) if f & (1 << i))
    if b != expected_back or (not accepted and b != back):
        return False
    expected_slot = ((gen, mask) if active is None else active) if op == "begin" else None
    return next_slots[w] == expected_slot and next_slots[1 - w] == slots[1 - w]


def explore(mutant=None):
    queue = deque([(INITIAL, 0)])
    seen = {INITIAL}
    transitions = 0
    failures = 0
    while queue:
        state, depth = queue.popleft()
        if depth == DEPTH:
            continue
        for action in ACTIONS:
            result = transition(state, action, mutant)
            transitions += 1
            if not oracle(state, action, result):
                failures += 1
                # Never extend an invalid history: controls isolate first violations.
                continue
            if result not in seen:
                seen.add(result)
                queue.append((result, depth + 1))
    return len(seen), transitions, failures


class PublicationGenerationModel(unittest.TestCase):
    def test_bounded_interleavings(self):
        states, edges, failures = explore()
        self.assertEqual(failures, 0)
        self.assertGreater(states, 100)
        self.assertGreater(edges, 1000)
        print(f"generation-model depth={DEPTH} states={states} transitions={edges} failures={failures}")
        for mutant in ("stale", "torn", "abort"):
            _, _, counterexamples = explore(mutant)
            self.assertGreater(counterexamples, 0, mutant)
            print(f"generation-model mutant={mutant} first_violations={counterexamples}")


if __name__ == "__main__":
    unittest.main()
