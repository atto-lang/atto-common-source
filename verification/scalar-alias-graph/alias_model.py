from itertools import product
N=4
INT,BOOL,UNKNOWN=-1,-2,-3
TARGETS=tuple(range(N))+(INT,BOOL,UNKNOWN)

def walk(g,i):
    seen=set()
    while i>=0:
        if i in seen: return UNKNOWN
        seen.add(i); i=g[i]
    return i

def fixpoint(g):
    vals=[UNKNOWN]*N
    for _ in range(N):
        vals=[v if v<0 else vals[v] for v in g]
    return vals

def faulty(g,i):
    v=walk(g,i)
    return INT if v==UNKNOWN else v

def main():
    graphs=roots=checks=unknown=cycles=wrong=0
    for g in product(TARGETS,repeat=N):
        graphs+=1; oracle=fixpoint(g)
        for i in range(N):
            roots+=1; v=walk(g,i)
            assert v==oracle[i],(g,i,v,oracle[i])
            for literal in (INT,BOOL):
                checks+=1
                assert (v==literal)==(oracle[i]==literal)
                if (faulty(g,i)==literal)!=(oracle[i]==literal): wrong+=1
            if v==UNKNOWN:
                seen=set(); j=i
                while j>=0 and j not in seen:
                    seen.add(j); j=g[j]
                if j>=0: cycles+=1
                else: unknown+=1
    assert graphs==2401 and roots==9604 and checks==19208 and wrong==unknown+cycles and wrong>0
    print(dict(graphs=graphs,roots=roots,initializer_checks=checks,unknown_roots=unknown,cyclic_roots=cycles,default_int_false_admissions=wrong))
if __name__=='__main__': main()
