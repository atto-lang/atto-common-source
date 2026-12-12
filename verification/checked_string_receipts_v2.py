"""V2 obligations bind the typed descriptor as well as the original payload.

Keys identify obligations, not authenticated receipts. V1 evidence is not V2 evidence.
"""
import hashlib
import re
from itertools import product

FIELDS = ('literal', 'payload', 'metadata', 'schema', 'options', 'provider',
          'engine', 'engine_version', 'policy', 'level')
HEX = re.compile(r'[0-9a-f]{64}\Z')
LEVELS = ('parse', 'prepare', 'plan', 'execute')
DOMAIN = 'atto.checked-string.obligation.v2\n'


def obligation_key(fields):
    if type(fields) is not dict or set(fields) != set(FIELDS):
        raise ValueError('exact v2 fields required')
    values = [fields[k] for k in FIELDS]
    if any(type(v) is not str or not HEX.fullmatch(v) for v in values[:-1]):
        raise ValueError('expected lowercase SHA-256 digest')
    if type(values[-1]) is not str or values[-1] not in LEVELS:
        raise ValueError('unknown level')
    return hashlib.sha256((DOMAIN+'\n'.join(values)+'\n').encode('ascii')).hexdigest()


def accepts(expected, receipt):
    key = obligation_key(expected)
    return (type(receipt) is dict and set(receipt) == {'key','status','original_executed'}
            and type(receipt['key']) is str and receipt['key'] == key
            and type(receipt['status']) is str and receipt['status'] == 'passed'
            and receipt['original_executed'] is (expected['level'] == 'execute'))


def verify():
    base = {k: str(i)*64 for i,k in enumerate(FIELDS[:-1])}
    keys, checks = set(), 0
    for bits in product((False,True), repeat=9):
        for level in LEVELS:
            fields = {k: ('f'*64 if bit else base[k]) for k,bit in zip(FIELDS,bits)}
            fields['level'] = level
            key = obligation_key(fields)
            if key in keys: raise AssertionError('collision in finite census')
            keys.add(key)
            for status,executed in product(('passed','failed','not_verified'),(True,False,None,0,1)):
                receipt = dict(key=key,status=status,original_executed=executed)
                if accepts(fields,receipt) != (status=='passed' and executed is (level=='execute')):
                    raise AssertionError('status/execute gate')
                checks += 1
            for field in FIELDS:
                changed = dict(fields)
                changed[field] = ('plan' if level!='plan' else 'parse') if field=='level' else 'e'*64
                if accepts(changed,dict(key=key,status='passed',original_executed=level=='execute')):
                    raise AssertionError('stale '+field)
                checks += 1
    sample = dict(base,level='prepare')
    from checked_string_receipts import obligation_key as old_key
    old = dict(sample); del old['metadata']
    if accepts(sample,dict(key=old_key(old),status='passed',original_executed=False)):
        raise AssertionError('v1 downgrade')
    for bad in (old,dict(sample,metadata='A'*64),dict(sample,metadata='0'*64+'\n'),dict(sample,metadata=None),dict(sample,level='skip'),dict(sample,extra='x')):
        try: obligation_key(bad)
        except ValueError: pass
        else: raise AssertionError('invalid obligation')
    print(f'{len(keys)} v2 keys, {checks} receipt comparisons, downgrade and six invalid inputs; vector {obligation_key(sample)}')


if __name__ == '__main__':
    verify()
