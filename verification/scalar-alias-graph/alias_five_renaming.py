from itertools import product
N=5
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

def rename(g):
    out=[UNKNOWN]*N
    for i,v in enumerate(g):
        out[(i+1)%N]=(v+1)%N if v>=0 else v
    return out

def main():
    graphs=roots=checks=renames=controls=0
    for g in product(TARGETS,repeat=N):
        graphs+=1; oracle=fixpoint(g); renamed=rename(g)
        for i in range(N):
            roots+=1; v=walk(g,i)
            assert v==oracle[i],(g,i,v,oracle[i])
            assert v==walk(renamed,(i+1)%N),(g,i)
            renames+=1
            for literal in (INT,BOOL):
                checks+=1
                assert (v==literal)==(oracle[i]==literal)
                if v==UNKNOWN and literal==INT: controls+=1
    assert graphs==32768 and roots==163840 and checks==327680 and renames==roots and controls>0
    print(dict(graphs=graphs,roots=roots,initializer_checks=checks,renaming_checks=renames,default_int_false_admissions=controls))
if __name__=='__main__': main()
