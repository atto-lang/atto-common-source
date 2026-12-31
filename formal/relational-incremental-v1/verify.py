import itertools, json, sqlite3
from reference import Table, Rejected, MIN, MAX

# Independent SQL oracle uses a real SQLite transaction and an indexed SELECT.
# State and next ID are transactionally updated; no reliance on ROWID reuse.
def oracle(c, batch, limit=MAX, cap=4):
    c.execute('BEGIN')
    try:
        gen,nxt = c.execute('SELECT gen,nxt FROM metadata').fetchone()
        if gen >= limit or not 1 <= len(batch) <= 8: raise ValueError()
        for op in batch:
            if op[0]=='insert':
                if c.execute('SELECT count(*) FROM rows').fetchone()[0]>=cap or nxt>=limit: raise ValueError()
                c.execute('INSERT INTO rows VALUES (?,?,?)',(nxt,*op[1:]))
                nxt+=1
            elif op[0]=='update':
                if c.execute('UPDATE rows SET p=?,k=? WHERE id=?',(op[2],op[3],op[1])).rowcount!=1: raise ValueError()
            elif op[0]=='delete':
                if c.execute('DELETE FROM rows WHERE id=?',(op[1],)).rowcount!=1: raise ValueError()
            else: raise ValueError()
        c.execute('UPDATE metadata SET gen=?,nxt=?',(gen+1,nxt));c.commit();return True
    except (ValueError,sqlite3.Error,OverflowError):
        c.rollback();return False

def reset(c):
    c.executescript('DELETE FROM rows; UPDATE metadata SET gen=0,nxt=0;')

def reject(fn):
    try: fn()
    except Rejected: return
    raise AssertionError('expected rejection')

def main():
    c=sqlite3.connect(':memory:',isolation_level=None)
    c.executescript('CREATE TABLE rows(id INTEGER PRIMARY KEY,p INTEGER NOT NULL,k INTEGER NOT NULL); CREATE INDEX composite ON rows(p,k,id); CREATE TABLE metadata(gen INTEGER,nxt INTEGER); INSERT INTO metadata VALUES(0,0);')
    actions=[(('insert',0,0),), (('insert',0,1),), (('insert',1,0),), (('update',0,1,1),), (('delete',0),), (('insert',0,0),('delete',3)), (('insert',1,1),('update',0,0,1))]
    hist=steps=committed=rejected=queries=stale=0
    for seq in itertools.product(actions, repeat=4):
        reset(c);t=Table(capacity=3,limit=5);hist+=1
        for batch in seq:
            token=t.snapshot();old=t.state();sql=oracle(c,batch,limit=5,cap=3)
            try:t.commit(token,batch);actual=True
            except Rejected:actual=False
            assert sql==actual
            if actual:
                committed+=1;reject(lambda:t.query(token,0,0,1));reject(lambda:t.commit(token,batch));stale+=2
            else:
                rejected+=1;assert t.state() is old and t.snapshot() is token
            s=t.state();assert (s.generation,s.next_id)==c.execute('SELECT gen,nxt FROM metadata').fetchone()
            assert s.rows==tuple(c.execute('SELECT id,p,k FROM rows ORDER BY id'))
            assert s.entries==tuple(c.execute('SELECT p,k,id FROM rows ORDER BY p,k,id'))
            for p,l,h in itertools.product((0,1),(-1,0,1),(-1,0,1)):
                want=tuple(r[0] for r in c.execute('SELECT id FROM rows INDEXED BY composite WHERE p=? AND k>=? AND k<=? ORDER BY id',(p,l,h)))
                assert t.query(t.snapshot(),p,l,h)==want;queries+=1
            steps+=1
    # Explicit failure atomicity, cross-owner capability, duplicate keys and exhaustion.
    t=Table(4,4);u=Table(4,4);reject(lambda:t.query(u.snapshot(),0,0,0));reject(lambda:t.query(object(),0,0,0));controls=2
    token=t.commit(t.snapshot(),(('insert',MIN,MAX),('insert',MIN,MAX),('insert',MAX,MIN)))
    assert t.query(token,MIN,MAX,MAX)==(0,1);controls+=1
    old=t.state();reject(lambda:t.commit(token,(('update',0,0,0),('delete',99))));assert t.state() is old and t.snapshot() is token;controls+=1
    reject(lambda:t.commit(token,(('insert',True,0),)));reject(lambda:t.commit(token,(('insert',MAX+1,0),)));controls+=2
    token=t.commit(token,(('delete',0),('insert',MIN,MAX)));assert t.query(token,MIN,MAX,MAX)==(1,3);controls+=1
    reject(lambda:t.commit(token,(('insert',0,0),)));controls+=1
    t.commit(token,(('delete',1),));t.commit(t.snapshot(),(('delete',2),));reject(lambda:t.commit(t.snapshot(),(('delete',3),)));controls+=1
    # Hostile operation tags must not dispatch user-defined equality.
    class Hostile:
        def __eq__(self, other): raise AssertionError('unexpected equality dispatch')
    t=Table();token=t.snapshot();old=t.state()
    reject(lambda:t.commit(token,((Hostile(),0,0),)))
    assert t.state() is old and t.snapshot() is token;controls+=1
    token=t.commit(token,(('insert',0,1),('insert',0,1)))
    old=t.state()
    reject(lambda:t.commit(token,(('update',0,0,2),('delete',1),('delete',99))))
    assert t.state() is old and t.query(token,0,1,1)==(0,1);controls+=1
    print(json.dumps(dict(histories=hist,steps=steps,commits=committed,rejections=rejected,indexed_sql_comparisons=queries,stale_rejections=stale,controls=controls,sqlite=sqlite3.sqlite_version,evidence='HOST_REFERENCE_SQLITE_ONLY'),sort_keys=True))
if __name__=='__main__':main()
