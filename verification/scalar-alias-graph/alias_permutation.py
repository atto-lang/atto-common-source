from itertools import permutations, product

N = 4
INT, BOOL, UNKNOWN = -1, -2, -3
TARGETS = tuple(range(N)) + (INT, BOOL, UNKNOWN)


def resolve(graph, root):
    seen = set()
    while root >= 0:
        if root in seen:
            return UNKNOWN
        seen.add(root)
        root = graph[root]
    return root


def relabel(graph, permutation, broken=False):
    out = [UNKNOWN] * N
    for old, target in enumerate(graph):
        out[permutation[old]] = (permutation[target]
                                 if target >= 0 and not broken else target)
    return out


def main():
    graphs = checks = controls = 0
    for graph in product(TARGETS, repeat=N):
        graphs += 1
        expected = [resolve(graph, root) for root in range(N)]
        for permutation in permutations(range(N)):
            renamed = relabel(graph, permutation)
            defective = relabel(graph, permutation, broken=True)
            for root, value in enumerate(expected):
                assert resolve(renamed, permutation[root]) == value
                checks += 1
                controls += resolve(defective, permutation[root]) != value
    assert graphs == 2401 and checks == 230496 and controls > 0
    print(dict(graphs=graphs, permutation_root_checks=checks,
               omitted_target_rename_counterexamples=controls))


if __name__ == '__main__':
    main()
