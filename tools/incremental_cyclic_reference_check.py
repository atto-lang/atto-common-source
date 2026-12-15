"""Standalone bounded graph model; not an Atto compiler implementation test."""
N=4
EDGES=[(a,b) for a in range(N) for b in range(N) if a!=b]

def reverse_walk(edges, changed):
    reverse=[set() for _ in range(N)]
    for consumer,provider in edges: reverse[provider].add(consumer)
    dirty=set(changed); work=list(changed)
    while work:
        for c in reverse[work.pop()]:
            if c not in dirty: dirty.add(c); work.append(c)
    return dirty

def closure(edges):
    m=[[False]*N for _ in range(N)]
    for a,b in edges:m[a][b]=True
    for k in range(N):
        for i in range(N):
            for j in range(N):m[i][j] |= m[i][k] and m[k][j]
    return m

def update(old, new):
    # A cyclic or missing-provider graph cannot be published.
    if any(not(0<=a<N and 0<=b<N) for a,b in new):return old,False
    m=closure(new)
    if any(m[i][i] for i in range(N)):return old,False
    return new,True

def acyclic_dfs(edges):
    def visit(v, active, done):
        if v in active:return False
        if v in done:return True
        active.add(v)
        for a,b in edges:
            if a==v and not visit(b,active,done):return False
        active.remove(v);done.add(v);return True
    done=set()
    return all(visit(i,set(),done) for i in range(N))

def run():
    counts=dict(graphs=0,dirty_sets=0,edge_edits=0,accepted_edits=0,rejected_edits=0,missing_provider=0,negative_one_hop=0,negative_global=0,negative_publish_on_failure=0)
    for mask in range(1<<len(EDGES)):
        g=frozenset(e for j,e in enumerate(EDGES) if mask>>j&1)
        m=closure(g);counts['graphs']+=1
        for bits in range(1<<N):
            changed={i for i in range(N) if bits>>i&1}
            expected={i for i in range(N) if i in changed or any(m[i][j] for j in changed)}
            check(reverse_walk(g,changed)==expected, "reverse invalidation mismatch")
            counts['dirty_sets']+=1
            counts['negative_one_hop']+= (changed|{a for a,b in g if b in changed})!=expected
            counts['negative_global']+= (set(range(N)) if changed else set())!=expected
        if not acyclic_dfs(g):continue
        for edge in EDGES:
            proposed=g^{edge};actual,ok=update(g,proposed);expected_ok=acyclic_dfs(proposed)
            check(ok==expected_ok and actual==(proposed if expected_ok else g), "transaction mismatch")
            counts['edge_edits']+=1
            counts['accepted_edits']+=ok;counts['rejected_edits']+=not ok
            counts['negative_publish_on_failure']+=not ok and proposed!=g
        for a in range(N):
            proposed=g|{(a,N)};actual,ok=update(g,proposed)
            check(not ok and actual==g, "missing-provider rollback mismatch")
            counts['missing_provider']+=1
    return counts

EXPECTED = dict(graphs=4096, dirty_sets=65536, edge_edits=6516, accepted_edits=4032, rejected_edits=2484, missing_provider=2172, negative_one_hop=13824, negative_global=14848, negative_publish_on_failure=2484)

def check(condition, message):
    if not condition:
        raise AssertionError(message)

if __name__ == "__main__":
    result = run()
    check(result == EXPECTED, f"coverage or negative control drift: {result}")
    print(result)
