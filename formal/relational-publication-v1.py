"""Trusted synchronous host reference: optimistic staged transaction + atomic publication.
Not Atto guest execution, distributed durability or lock-free progress.
"""
from threading import Lock, Barrier, Thread
from dataclasses import dataclass
from itertools import product
from bisect import bisect_left, bisect_right
import json
MAX = (1 << 63) - 1
MIN = -(1 << 63)
class Rejected(ValueError): pass

def integer(x):
    if type(x) is not int or not MIN <= x <= MAX:
        raise Rejected('integer')
    return x

@dataclass(frozen=True)
class State:
    generation: int = 0
    next_id: int = 0
    rows: tuple = ()
    entries: tuple = ()

class Table:
    def __init__(self, capacity=4, limit=MAX):
        if not 0 <= integer(capacity) <= MAX or not 0 <= integer(limit) <= MAX:
            raise Rejected('bounds')
        self._capacity, self._limit = capacity, limit
        self._lock = Lock()
        self._published = (object(), State())
    def snapshot(self):
        with self._lock:
            return self._published[0]
    def read(self, token):
        with self._lock:
            actual, state = self._published
            if token is not actual:
                raise Rejected('stale/foreign')
            return state
    def query(self, token, prefix, lower, upper):
        p, lo, hi = map(integer, (prefix, lower, upper))
        state = self.read(token)
        if lo > hi:
            return ()
        a = bisect_left(state.entries, (p, lo, 0))
        b = bisect_right(state.entries, (p, hi, MAX))
        return tuple(sorted(row[2] for row in state.entries[a:b]))
    def commit(self, token, batch):
        old = self.read(token)
        if type(batch) is not tuple or not 1 <= len(batch) <= 8:
            raise Rejected('batch')
        if old.generation >= self._limit:
            raise Rejected('generation')
        rows = {i:(p,k) for i,p,k in old.rows}
        nxt = old.next_id
        for op in batch:
            if type(op) is not tuple or not op or type(op[0]) is not str:
                raise Rejected('operation')
            if op[0] == 'insert' and len(op) == 3:
                p,k = map(integer, op[1:])
                if len(rows) >= self._capacity or nxt >= self._limit:
                    raise Rejected('capacity/id')
                rows[nxt] = p,k
                nxt += 1
            elif op[0] == 'update' and len(op) == 4:
                rid,p,k = map(integer, op[1:])
                if rid not in rows:
                    raise Rejected('missing')
                rows[rid] = p,k
            elif op[0] == 'delete' and len(op) == 2:
                rid = integer(op[1])
                if rid not in rows:
                    raise Rejected('missing')
                del rows[rid]
            else:
                raise Rejected('operation')
        new_rows = tuple((i,p,k) for i,(p,k) in sorted(rows.items()))
        new = State(old.generation+1, nxt, new_rows, tuple(sorted((p,k,i) for i,p,k in new_rows)))
        candidate = (object(), new)
        # Staging can race. Only the exact captured publication can be replaced.
        with self._lock:
            if self._published[0] is not token:
                raise Rejected('stale/foreign')
            self._published = candidate
        return candidate[0]

def reject(fn):
    try:
        fn()
    except Rejected:
        return
    raise AssertionError('expected rejection')

def verify():
    races = queries = stale = controls = 0
    # Real threads contend on one token; successful read may linearize before or after commit.
    for a,b in product(range(8), repeat=2):
        for _ in range(4):
            t = Table(); token = t.snapshot(); gate = Barrier(3)
            results = [None,None,None]
            def writer(slot, value):
                gate.wait(timeout=5)
                try:
                    results[slot] = ('commit', t.commit(token, (('insert',0,value),)))
                except Rejected:
                    results[slot] = ('reject', None)
            def reader():
                gate.wait(timeout=5)
                try:
                    results[2] = ('read', t.query(token,0,MIN,MAX))
                except Rejected:
                    results[2] = ('reject', None)
            threads = [Thread(target=writer,args=(0,a)),Thread(target=writer,args=(1,b)),Thread(target=reader)]
            for th in threads: th.start()
            for th in threads:
                th.join(timeout=5)
                assert not th.is_alive()
            assert all(r is not None for r in results)
            winners = [i for i in range(2) if results[i][0]=='commit']
            assert len(winners)==1
            s=t.read(t.snapshot())
            assert s.generation==s.next_id==1 and s.rows==((0,0,(a,b)[winners[0]]),)
            assert results[2] in [('read',()),('reject',None)]
            for p,l,h in product((0,1),(-1,0,7,8),(-1,0,7,8)):
                assert t.query(t.snapshot(),p,l,h)==tuple(i for i,x,y in s.rows if x==p and l<=y<=h)
                queries+=1
            reject(lambda:t.commit(token,(('insert',0,0),)))
            reject(lambda:t.query(token,0,MIN,MAX));stale+=2
            races+=1
    t=Table(); token=t.snapshot(); old=t.read(token)
    reject(lambda:t.commit(token,(('insert',0,0),('delete',9))))
    assert t.read(token) is old;controls+=1
    reject(lambda:t.commit(Table().snapshot(),(('insert',0,0),)));controls+=1
    reject(lambda:t.commit(token,((object(),0,0),)));controls+=1
    t=Table(limit=1); fresh=t.commit(t.snapshot(),(('insert',0,0),));reject(lambda:t.commit(fresh,(('delete',0),)));controls+=1
    return dict(races=races,query_checks=queries,stale_rejections=stale,controls=controls,evidence='HOST_THREADS_ONLY')

if __name__=='__main__':
    print(json.dumps(verify(),sort_keys=True))
