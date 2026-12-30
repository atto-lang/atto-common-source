from experiments.incremental_query import QueryEngine, QueryCycleError
import random

def require(ok, msg):
    if not ok: raise AssertionError(msg)

def build(facts):
    q=QueryEngine()
    for k,v in facts.items(): q.set_input(k,v)
    return q

def fixture(n):
    names=[f'f{i}' for i in range(n)]
    facts={'registry':names,'toolchain:llvm':'v1','toolchain:wasm':'v1'}
    for i,name in enumerate(names):
        facts.update({f'signature:{name}':'fn()->int', f'effects:{name}':[], f'body:{name}':f'return {i}', f'calls:{name}':[], f'inlines:{name}':[]})
    return facts

# Deterministic disconnected cone: exact counts.
f=fixture(1000); q=build(f); q.result('link','llvm'); before=q.validations.copy(); f['body:f0']='return 9999'; q.set_input('body:f0',f['body:f0']); warm=q.result('link','llvm'); cold=build(f); require(warm==cold.result('link','llvm'),'cold equivalence'); count=sum(q.validations[k]-before[k] for k in q.validations if k[0]=='object'); require(count==1,'object validation'); print('1000-object case: cold object validations=1000; warm object validations=',count,sep='')
# Remove inline edge, verify subsequent dependency edit does not traverse former dependent.
f=fixture(3); f['inlines:f1']=['f0']; q=build(f); q.result('link','llvm'); f['inlines:f1']=[]; q.set_input('inlines:f1',[]); q.result('link','llvm'); before=q.validations.copy(); f['body:f0']='return 19'; q.set_input('body:f0',f['body:f0']); q.result('link','llvm'); require(q.validations[('object','llvm\0f1')]==before[('object','llvm\0f1')],'removed edge'); q.remove_input('signature:f0');
try: q.result('link','llvm')
except ValueError: pass
else: raise AssertionError('missing signature accepted')
q.set_input('signature:f0',f['signature:f0']); require(q.result('link','llvm')==build(f).result('link','llvm'),'failure recovery'); print('edge replacement and failure recovery: passed')
# Differential randomized valid DAGs, batched source, ABI and target changes.
rng=random.Random(20261129); n=16; f=fixture(n); q=build(f); targets=['llvm','wasm']; comparisons=0
for target in targets:q.result('link',target)
for revision in range(1024):
    for _ in range(rng.randint(1,4)):
        i=rng.randrange(n); name=f'f{i}'; kind=rng.choice(['body','signature','effects','calls','inlines','toolchain']); key=f'{kind}:{name}'
        if kind=='body': value=f'return {rng.randrange(10000)}'
        elif kind=='signature': value=rng.choice(['fn()->int','fn()->long'])
        elif kind=='effects': value=rng.choice([[],['pure'],['suspends']])
        elif kind=='calls': value=[f'f{j}' for j in sorted(rng.sample(range(n),rng.randrange(4)))]
        elif kind=='inlines': value=[f'f{j}' for j in sorted(rng.sample(range(i),min(i,rng.randrange(3))))]
        else: key='toolchain:'+rng.choice(targets); value=f'v{rng.randrange(5)}'
        f[key]=value; q.set_input(key,value)
    cold=build(f)
    for target in targets:
        require(q.result('link',target)==cold.result('link',target),f'difference revision {revision}: {target}'); comparisons+=1
    # reverse edge index invariant independently reconstructed from all cached records
    expected={}
    for parent,res in q._cache.items():
        for dep,_ in res.dependencies:expected.setdefault(dep,set()).add(parent)
    require(expected==q._reverse,'reverse index mismatch')
print(f'{comparisons} cold/warm target comparisons and 1024 reverse-index checks passed')
