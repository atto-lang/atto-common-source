"""Bounded model only: atomic reverse-edge publication, not compiler evidence."""
import unittest

N = 4
EDGES = tuple((a, b) for a in range(N) for b in range(N) if a != b)


def reverse(edges):
    return tuple(frozenset(a for a, b in edges if b == node) for node in range(N))


def publish(old, index, source, deps, success):
    if not success:
        return old, index
    updated = frozenset((a, b) for a, b in old if a != source) | frozenset((source, b) for b in deps)
    result = tuple((users - {source}) | ({source} if b in deps else set())
                   for b, users in enumerate(index))
    return updated, result


def affected(index, seed):
    seen = {seed}
    work = [seed]
    while work:
        for user in index[work.pop()] - seen:
            seen.add(user)
            work.append(user)
    return frozenset(seen)


def oracle(edges, seed):
    # Independent forward reachability from every possible dependent.
    answer = set()
    for start in range(N):
        seen = {start}
        for _ in range(N):
            seen |= {b for a, b in edges if a in seen}
        if seed in seen:
            answer.add(start)
    return frozenset(answer)


class EdgePublicationModel(unittest.TestCase):
    def test_exhaustive_replacement_and_abort(self):
        cases = stale_mutants = drop_mutants = 0
        for bits in range(1 << len(EDGES)):
            old = frozenset(e for i, e in enumerate(EDGES) if bits & (1 << i))
            index = reverse(old)
            for source in range(N):
                others = tuple(b for b in range(N) if b != source)
                for mask in range(1 << len(others)):
                    deps = frozenset(b for i, b in enumerate(others) if mask & (1 << i))
                    aborted = publish(old, index, source, deps, False)
                    self.assertEqual(aborted, (old, index))
                    self.assertIs(aborted[0], old)
                    self.assertIs(aborted[1], index)
                    new, idx = publish(old, index, source, deps, True)
                    self.assertEqual(idx, reverse(new))
                    self.assertEqual(frozenset(b for a, b in new if a == source), deps)
                    self.assertEqual({e for e in new if e[0] != source}, {e for e in old if e[0] != source})
                    for seed in range(N):
                        self.assertEqual(affected(idx, seed), oracle(new, seed))
                    stale_mutants += index != idx
                    drop_mutants += tuple(users - {source} for users in index) != idx
                    cases += 1
        self.assertEqual(cases, 131072)
        self.assertGreater(stale_mutants, 0)
        self.assertGreater(drop_mutants, 0)
        print(f"transactions={cases}, reachability={cases*N}, stale_index={stale_mutants}, dropped_additions={drop_mutants}")


if __name__ == '__main__':
    unittest.main()
