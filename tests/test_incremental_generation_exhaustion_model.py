"""Finite two-writer generation exhaustion model; not implementation refinement."""
from collections import deque
from itertools import product
import unittest

LIMIT = 3
INITIAL = (0, 0, (None, None))
ACTIONS = tuple(("begin", w, v) for w, v in product(range(2), range(2))) + tuple(
    (op, w, 0) for op, w in product(("commit", "abort"), range(2))
)


def step(state, action, mutant=None):
    generation, value, slots = state
    op, w, candidate = action
    next_slots = list(slots)
    ticket = slots[w]
    if op == "begin":
        if ticket is None and (generation < LIMIT or mutant == "wrap"):
            next_slots[w] = (generation, candidate)
    elif ticket is not None:
        next_slots[w] = None
        if op == "commit" and ticket[0] == generation:
            if generation < LIMIT:
                generation += 1
                value = ticket[1]
            elif mutant == "wrap":
                generation = 0
                value = ticket[1]
            elif mutant == "saturate":
                value = ticket[1]
    return generation, value, tuple(next_slots)


def valid(before, action, after):
    g, value, slots = before
    ng, nv, ns = after
    op, w, candidate = action
    ticket = slots[w]
    admitted = op == "commit" and ticket is not None and ticket[0] == g and g < LIMIT
    expected = (g + 1, ticket[1]) if admitted else (g, value)
    if (ng, nv) != expected or not 0 <= ng <= LIMIT:
        return False
    expected_slot = (g, candidate) if op == "begin" and ticket is None and g < LIMIT else ticket
    if op != "begin":
        expected_slot = None
    return ns[w] == expected_slot and ns[1 - w] == slots[1 - w]


def explore(mutant=None):
    queue = deque([INITIAL])
    seen = {INITIAL}
    transitions = failures = exhausted = 0
    while queue:
        state = queue.popleft()
        for action in ACTIONS:
            result = step(state, action, mutant)
            transitions += 1
            exhausted += state[0] == LIMIT
            if not valid(state, action, result):
                failures += 1
                continue
            if result not in seen:
                seen.add(result)
                queue.append(result)
    return len(seen), transitions, failures, exhausted


class GenerationExhaustionModel(unittest.TestCase):
    def test_complete_reachable_state_space(self):
        states, transitions, failures, exhausted = explore()
        self.assertEqual(failures, 0)
        self.assertGreater(exhausted, 0)
        self.assertEqual(transitions, states * len(ACTIONS))
        print(f"states={states} transitions={transitions} exhausted={exhausted} failures={failures}")
        self.assertGreater(explore("wrap")[2], 0)
        print(f"wrap mutant first violations={explore('wrap')[2]}")

    def test_saturation_reuses_authority(self):
        # Inject a boundary ticket deliberately (unreachable in the correct
        # model); saturation must not publish without a fresh generation.
        boundary = (LIMIT, 0, ((LIMIT, 1), None))
        action = ("commit", 0, 0)
        self.assertTrue(valid(boundary, action, step(boundary, action)))
        self.assertFalse(valid(boundary, action, step(boundary, action, "saturate")))
        self.assertFalse(valid(boundary, action, step(boundary, action, "wrap")))


if __name__ == "__main__":
    unittest.main()
