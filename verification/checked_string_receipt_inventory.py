"""Reference inventory gate for already-trusted per-obligation receipt records."""
from itertools import product
from checked_string_receipts import obligation_key

MAX_RECORDS = 4096


def complete(expected, receipts):
    """Exact census, no duplicate keys, no cross-level substitution.

    This does not authenticate receipts or establish compiler census completeness.
    An empty independent census is valid; a missing census is not.
    """
    if (type(expected) not in (list, tuple) or type(receipts) not in (list, tuple)
            or len(expected) > MAX_RECORDS or len(receipts) != len(expected)):
        return False
    required = {}
    try:
        for fields in expected:
            key = obligation_key(fields)
            if key in required:
                return False
            required[key] = fields['level'] == 'execute'
    except (ValueError, TypeError, KeyError):
        return False
    seen = set()
    for receipt in receipts:
        if type(receipt) is not dict or set(receipt) != {'key', 'status', 'original_executed'}:
            return False
        key = receipt['key']
        if (type(key) is not str or key not in required or key in seen
                or type(receipt['status']) is not str or receipt['status'] != 'passed'
                or receipt['original_executed'] is not required[key]):
            return False
        seen.add(key)
    return seen == set(required)


def verify():
    from checked_string_receipts import FIELDS
    base = {k: str(i)*64 for i,k in enumerate(FIELDS[:-1])}
    expected = [dict(base, literal=str(i)*64, level=level)
                for i,level in enumerate(('parse','prepare','execute'))]
    valid = [dict(key=obligation_key(f), status='passed', original_executed=f['level']=='execute')
             for f in expected]
    pool = valid + [dict(valid[0], status='failed'), dict(valid[1], status='not_verified'),
                    dict(valid[2], original_executed=False), dict(valid[0], key='f'*64),
                    dict(valid[1], original_executed=0), dict(valid[0], key=[])]
    count = accepted = 0
    for length in range(5):
        for indices in product(range(len(pool)), repeat=length):
            want = sorted(indices) == [0,1,2]
            if complete(expected, [pool[i] for i in indices]) != want:
                raise AssertionError(indices)
            count += 1
            accepted += want
    controls = [(None, []), (expected+expected, valid+valid),
                ([dict(expected[0], level='plan')], valid[:1]),
                ([{}], valid[:1]), ([], valid), (expected, None),
                ([expected[0]]*(MAX_RECORDS+1), [valid[0]]*(MAX_RECORDS+1))]
    if not complete([], []) or any(complete(a,b) for a,b in controls):
        raise AssertionError('boundary control')
    print(f'{count} receipt sequences, {accepted} exact acceptances, {len(controls)} negative boundary controls, empty census accepted')


if __name__ == '__main__':
    verify()
