"""Source-bound v3 admission of trusted receipts; empty census is not engine evidence."""
import hashlib
from checked_string_bundle import digest, MAX_ITEMS
from checked_string_bundle_gate import matches_files
from checked_string_source_bound import build_source_bound
from checked_string_receipts_v2 import obligation_key, HEX, LEVELS


def key_v3(source, expected):
    if type(source) is not str or not HEX.fullmatch(source):
        raise ValueError('source digest')
    return hashlib.sha256(('atto.checked-string.obligation.v3\n'+source+'\n'+obligation_key(expected)+'\n').encode('ascii')).hexdigest()


def complete_published(root, census, source, context, receipts):
    if (type(census) not in (list, tuple) or len(census) > MAX_ITEMS
            or type(receipts) not in (list, tuple) or len(receipts) != len(census)
            or type(source) is not str or not HEX.fullmatch(source)
            or type(context) is not dict or set(context) != {'engine','engine_version','policy','level'}):
        return False
    context = dict(context)
    if (any(type(context[k]) is not str or not HEX.fullmatch(context[k]) for k in ('engine','engine_version','policy'))
            or context['level'] not in LEVELS):
        return False
    try:
        if any(type(item) not in (tuple,list) for item in census): return False
        snapshot = tuple(tuple(item) for item in census)
        files = build_source_bound(snapshot,source)
        remaining = set()
        for literal,provider,schema,options,payload,metadata in snapshot:
            expected = dict(literal=literal,provider=provider,schema=schema,options=options,payload=digest(payload),metadata=digest(metadata),**context)
            key = key_v3(source,expected)
            if key in remaining: return False
            remaining.add(key)
        for r in receipts:
            if (type(r) is not dict or set(r) != {'key','status','original_executed'} or type(r['key']) is not str
                    or r['key'] not in remaining or r['status'] != 'passed' or r['original_executed'] is not (context['level']=='execute')):
                return False
            remaining.remove(r['key'])
        return not remaining and matches_files(root,files)
    except (ValueError,TypeError):
        return False


def verify(java_keys=None):
    from pathlib import Path
    from tempfile import TemporaryDirectory
    from itertools import product
    from checked_string_described import build_described
    census = [(str(i)*64,'5'*64,'3'*64,'4'*64,b'\r\n\0',bytes([i+1])) for i in range(2)]
    source,other = 'a'*64,'b'*64
    def expected(item,ctx):
        l,p,s,o,data,m = item
        return dict(literal=l,provider=p,schema=s,options=o,payload=digest(data),metadata=digest(m),**ctx)
    def receipt(item,s,ctx):
        return dict(key=key_v3(s,expected(item,ctx)),status='passed',original_executed=ctx['level']=='execute')
    keys=[]; count=0
    with TemporaryDirectory() as temp:
        root,stale,legacy,empty = [Path(temp)/n for n in ('v3','stale','v2','empty')]
        for path,files in [(root,build_source_bound(census,source)),(stale,build_source_bound(census,other)),(legacy,build_described(census)),(empty,build_source_bound([],source))]:
            path.mkdir()
            for n,b in files.items(): (path/n).write_bytes(b)
        for level in LEVELS:
            ctx=dict(engine='6'*64,engine_version='7'*64,policy='8'*64,level=level)
            r=[receipt(e,source,ctx) for e in census]; o=[receipt(e,other,ctx) for e in census]
            keys.append(level.upper()+' '+r[0]['key'])
            pool=r+o+[dict(r[0],key=obligation_key(expected(census[0],ctx))),dict(r[0],status='failed'),dict(r[0],original_executed=not r[0]['original_executed'])]
            for x,y,path,s in product(pool,pool,(root,stale,legacy),(source,other)):
                rr=[x,y]; want=(path==root and s==source and all(v in rr for v in r)) or (path==stale and s==other and all(v in rr for v in o))
                if complete_published(path,census,s,ctx,rr)!=want: raise AssertionError('admission mismatch')
                count+=1
            for path,items,s,c,rr,want in [(empty,[],source,ctx,[],True),(empty,[],other,ctx,[],False),(root,[census[0]]*2,source,ctx,[r[0]]*2,False),(root,census,'bad',ctx,r,False),(root,census,source,dict(ctx,policy='9'*64),r,False)]:
                if complete_published(path,items,s,c,rr)!=want: raise AssertionError('control')
    if java_keys and keys!=Path(java_keys).read_text().splitlines()[:4]: raise AssertionError('Java key mismatch')
    if count!=1176: raise AssertionError('census')
    print(f'{count} v3 combinations, four levels and Java key parity')


if __name__=='__main__':
    import sys
    verify(sys.argv[1] if len(sys.argv)>1 else None)
