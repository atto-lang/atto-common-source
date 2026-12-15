"""Compare a trusted checked census, publication and trusted receipts.
Does not authenticate receipts or discover source occurrences.
"""
from checked_string_bundle import digest, MAX_ITEMS
from checked_string_bundle_gate import matches_files
from checked_string_described import build_described
from checked_string_receipts_v2 import obligation_key, accepts, HEX, LEVELS


def complete_published(root, census, context, receipts):
    if (type(census) not in (list, tuple) or len(census) > MAX_ITEMS
            or type(receipts) not in (list, tuple) or len(receipts) != len(census)
            or type(context) is not dict
            or set(context) != {'engine', 'engine_version', 'policy', 'level'}):
        return False
    context = dict(context)
    if (any(type(context[k]) is not str or not HEX.fullmatch(context[k])
            for k in ('engine', 'engine_version', 'policy'))
            or context['level'] not in LEVELS):
        return False
    try:
        if any(type(item) not in (tuple, list) for item in census):
            return False
        snapshot = tuple(tuple(item) for item in census)
        expected = build_described(snapshot)
        remaining = {}
        for literal, provider, schema, options, payload, metadata in snapshot:
            obligation = dict(literal=literal, provider=provider, schema=schema,
                              options=options, payload=digest(payload),
                              metadata=digest(metadata), **context)
            key = obligation_key(obligation)
            if key in remaining:
                return False
            remaining[key] = obligation
        for receipt in receipts:
            if type(receipt) is not dict or type(receipt.get('key')) is not str:
                return False
            obligation = remaining.pop(receipt['key'], None)
            if obligation is None or not accepts(obligation, receipt):
                return False
        return not remaining and matches_files(root, expected)
    except (ValueError, TypeError):
        return False


def verify():
    from itertools import product
    from pathlib import Path
    from tempfile import TemporaryDirectory
    census = [('0'*64, '5'*64, '3'*64, '4'*64, b'\r\n\0', b'\1'),
              ('1'*64, '5'*64, '3'*64, '4'*64, b'\r\n\0', b'\2')]
    ctx = dict(engine='6'*64, engine_version='7'*64, policy='8'*64, level='prepare')
    def receipt(item, context):
        literal, provider, schema, options, payload, metadata = item
        key = obligation_key(dict(literal=literal, provider=provider, schema=schema,
                                  options=options, payload=digest(payload), metadata=digest(metadata), **context))
        return dict(key=key, status='passed', original_executed=context['level']=='execute')
    receipts = [receipt(item,ctx) for item in census]
    if receipts[0]['key'] != 'ea13a03f2cddc6eec80a5d2fbb31d266e432af6ec2ee65cd3b1a10a52862f56d':
        raise AssertionError('Java/Node key mismatch')
    files = build_described(census)
    count = 0
    with TemporaryDirectory() as temp:
        root = Path(temp)
        for states in product(range(3), repeat=5):
            for p in root.iterdir(): p.unlink()
            for (name,data), state in zip(files.items(),states):
                if state: (root/name).write_bytes(data if state==1 else bytes([data[0]^1])+data[1:])
            for extra in (False,True):
                if extra: (root/'extra').write_bytes(b'')
                want = all(s==1 for s in states) and not extra
                for r,c,expected in [(receipts,ctx,want),([receipts[0]]*2,ctx,False),(receipts,dict(ctx,policy='9'*64),False)]:
                    if complete_published(root,census,c,r)!=expected: raise AssertionError('gate disagreement')
                    count+=1
                if extra: (root/'extra').unlink()
        for p in root.iterdir(): p.unlink()
        for name,data in files.items(): (root/name).write_bytes(data)
        for level in LEVELS:
            c=dict(ctx,level=level); r=[receipt(item,c) for item in census]
            if not complete_published(root,census[::-1],c,r): raise AssertionError('level/order')
            if complete_published(root,census,c,[dict(r[0],original_executed=not r[0]['original_executed']),r[1]]):
                raise AssertionError('execution flag')
        for bad in (None, [census[0]]*2, [census[0][:-1],census[1]], [list(census[0][:-1])+[b'changed'],census[1]]):
            if complete_published(root,bad,ctx,receipts): raise AssertionError('invalid census')
    print(f'{count} combined checks, four levels, Java/Node key and four stale census controls')


if __name__=='__main__':
    verify()
