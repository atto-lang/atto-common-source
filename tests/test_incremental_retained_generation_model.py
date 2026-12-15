"""Finite cache-generation refinement model; not a backend implementation."""
from itertools import product
import unittest

# Key identity is a tuple of source, target and configuration.  Different
# source/target/config tuples deliberately share some payload costs.
REQUESTS = tuple(product(range(2), range(2), range(2), (False, True), (False, True)))
CAPS = (0, 1, 2, 3)
DEPTH = 4

def payload(key):
    return (key[0] + 1,) * (1 + key[0] + key[1])

def step(previous, request, cap, mutant=None):
    source, target, config, valid, cold = request
    key = (source, target, config)
    if not valid and mutant != "failed_publish":
        return previous, None, False
    value = payload(key)
    hit = previous is not None and (not cold or mutant == "ignore_cold") and (
        previous[0] == key or (mutant == "ignore_target" and previous[0][0] == source
                               and previous[0][2] == config))
    if hit:
        value = previous[1]
    next_generation = (key, value) if len(value) <= cap else (
        previous if mutant == "retain_old_on_excess" else None)
    return next_generation, value, hit

def oracle(history, request, cap, actual):
    # Derive expected state from the last successful request, without
    # consulting the transition implementation or its hit calculation.
    successful = [r for r in history if r[3]]
    last = successful[-1] if successful else None
    prior = None
    if last is not None:
        old = tuple(last[:3])
        expected = tuple([old[0] + 1] * (1 + old[0] + old[1]))
        if len(expected) <= cap:
            prior = old, expected
    key = tuple(request[:3])
    if not request[3]:
        return actual == (prior, None, False)
    clean = tuple([key[0] + 1] * (1 + key[0] + key[1]))
    expected_next = (key, clean) if len(clean) <= cap else None
    return actual == (expected_next, clean, prior == (key, clean) and not request[4])

def census(mutant=None):
    # Quotient reachable states by the last valid request: it completely
    # determines the oracle's prior generation for this closed model.
    checks = violations = 0
    for cap in CAPS:
        states = {(None, None): ()}
        for _ in range(DEPTH):
            next_states = {}
            for (prior, last), history in states.items():
                for request in REQUESTS:
                    result = step(prior, request, cap, mutant)
                    checks += 1
                    if not oracle(history, request, cap, result):
                        violations += 1
                        continue
                    new_last = request if request[3] else last
                    next_states[(result[0], new_last)] = history + (request,)
            states = next_states
    return checks, violations

class RetainedGenerationRefinement(unittest.TestCase):
    def test_history_refinement(self):
        checks, violations = census()
        self.assertGreater(checks, 1000)
        self.assertEqual(violations, 0)
        print(f"RETAINED_GENERATION_MODEL checks={checks} violations={violations}")
    def test_omission_controls(self):
        for mutant in ("ignore_target", "ignore_cold", "failed_publish", "retain_old_on_excess"):
            checks, violations = census(mutant)
            self.assertGreater(violations, 0, mutant)
            print(f"RETAINED_GENERATION_MUTANT {mutant} violations={violations}")
