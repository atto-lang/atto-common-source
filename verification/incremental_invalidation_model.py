"""Bounded abstract invalidation model; not production compiler refinement.
Edges point from a query to each dependency. A source edit changes its own
revision and optionally its dependency inventory. Cold evaluation uses exact
nested tuples rather than a hash, so collisions cannot hide stale results.
"""
from itertools import product

N = 4
ALL = (1 << N) - 1

def closure(graph):
    rows = list(graph)
    for k in range(N):
        for i in range(N):
            if rows[i] & (1 << k):
                rows[i] |= rows[k]
    return rows

def invalidate(graph, edits):
    reverse = [0] * N
    for i, deps in enumerate(graph):
        for j in range(N):
            if deps & (1 << j):
                reverse[j] |= 1 << i
    affected = pending = edits
    while pending:
        bit = pending & -pending
        pending ^= bit
        new = reverse[bit.bit_length()-1] & ~affected
        affected |= new
        pending |= new
    return affected

def cold(graph, revisions):
    values = {}
    def visit(i):
        if i not in values:
            values[i] = (i, revisions[i], tuple(visit(j) for j in range(N)
                         if graph[i] & (1 << j)))
        return values[i]
    return tuple(visit(i) for i in range(N))

def main():
    graphs = masks = dags = edits = reused = changed = 0
    mutants = dict(direct_only=0, forward_only=0, forget_earlier_edit=0)
    for graph in product(range(1 << N), repeat=N):
        graphs += 1
        reach = closure(graph)
        for mask in range(1 << N):
            expected = mask | sum(1 << i for i in range(N)
                                  if not mask & (1 << i) and reach[i] & mask)
            got = invalidate(graph, mask)
            assert got == expected, (graph, mask, got, expected)
            direct = mask | sum(1 << i for i in range(N)
                                if not mask & (1 << i) and graph[i] & mask)
            forward = mask
            for i in range(N):
                if mask & (1 << i): forward |= reach[i]
            mutants['direct_only'] += direct != expected
            mutants['forward_only'] += forward != expected
            masks += 1
        if any(reach[i] & (1 << i) for i in range(N)):
            continue
        dags += 1
        old = cold(graph, [0]*N)
        # Every single declaration edit, including dependency replacement.
        for node in range(N):
            dirty = invalidate(graph, 1 << node)
            for deps in range(1 << N):
                new = list(graph); new[node] = deps
                trans = closure(new)
                if any(trans[i] & (1 << i) for i in range(N)): continue
                rev = [0]*N; rev[node] = 1
                fresh = cold(new, rev)
                for i in range(N):
                    if dirty & (1 << i):
                        assert old[i] != fresh[i]
                        changed += 1
                    else:
                        assert old[i] == fresh[i]
                        reused += 1
                edits += 1
        # Two unobserved edits must accumulate, not replace, dirty obligations.
        for a,b in product(range(N), repeat=2):
            dirty = invalidate(graph, (1 << a) | (1 << b))
            assert dirty == (invalidate(graph, 1 << a) | invalidate(graph, 1 << b))
            rev = [0]*N; rev[a] += 1; rev[b] += 1
            fresh = cold(graph, rev)
            assert all((old[i] != fresh[i]) == bool(dirty & (1 << i)) for i in range(N))
            mutants['forget_earlier_edit'] += invalidate(graph, 1 << b) != dirty
    assert graphs == 65536 and masks == 1048576 and dags == 543
    assert all(mutants.values())
    print(dict(graphs=graphs, graph_edit_masks=masks, acyclic_graphs=dags,
               single_edits=edits, unchanged_values=reused, changed_values=changed,
               two_unobserved_edits=dags*N*N, mutants=mutants))

if __name__ == '__main__':
    main()
