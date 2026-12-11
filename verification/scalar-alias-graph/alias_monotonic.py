from itertools import product

N = 5
INT, BOOL, UNKNOWN = -1, -2, -3
TARGETS = tuple(range(N)) + (INT, BOOL, UNKNOWN)


def resolve(graph, root):
    seen = set()
    while root >= 0:
        if root in seen:
            return UNKNOWN, seen
        seen.add(root)
        root = graph[root]
    return root, seen


def main():
    graphs = updates = checks = affected = controls = 0
    for graph in product(TARGETS, repeat=N):
        graphs += 1
        before = [resolve(graph, root) for root in range(N)]
        for slot, target in enumerate(graph):
            if target != UNKNOWN:
                continue
            for replacement in (INT, BOOL):
                updated = graph[:slot] + (replacement,) + graph[slot + 1:]
                updates += 1
                for root, (old, path) in enumerate(before):
                    actual, _ = resolve(updated, root)
                    expected = replacement if slot in path else old
                    assert actual == expected, (graph, slot, root, actual, expected)
                    if old != UNKNOWN:
                        assert actual == old
                    if slot in path:
                        assert old == UNKNOWN
                        affected += 1
                    # Mutant: resolve all unknown roots to the new type,
                    # including unrelated missing targets and cycles.
                    mutant = replacement if old == UNKNOWN else old
                    controls += mutant != actual
                    checks += 1
    assert graphs == 32768 and updates == 40960 and checks == 204800
    assert affected > 0 and controls > 0
    print(dict(graphs=graphs, updates=updates, root_checks=checks,
               affected_roots=affected, global_default_counterexamples=controls))


if __name__ == '__main__':
    main()
