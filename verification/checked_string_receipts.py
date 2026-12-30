"""Bounded host reference for checked-string evidence binding, not an attestation."""
import hashlib
import re
from itertools import product

FIELDS = ('literal', 'payload', 'schema', 'options', 'provider', 'engine',
          'engine_version', 'policy', 'level')
HEX = re.compile(r'[0-9a-f]{64}\Z')
LEVELS = ('parse', 'prepare', 'plan', 'execute')


def obligation_key(fields):
    if type(fields) is not dict or set(fields) != set(FIELDS):
        raise ValueError('exact fields required')
    values = [fields[k] for k in FIELDS]
    if any(type(v) is not str or not HEX.fullmatch(v) for v in values[:-1]):
        raise ValueError('expected lowercase SHA-256 digest')
    if type(values[-1]) is not str or values[-1] not in LEVELS:
        raise ValueError('unknown level')
    return hashlib.sha256(('atto.checked-string.obligation.v1\n' + '\n'.join(values) + '\n').encode('ascii')).hexdigest()


def accepts(expected, receipt):
    if type(receipt) is not dict or set(receipt) != {'key', 'status', 'original_executed'}:
        return False
    return (receipt['key'] == obligation_key(expected)
            and receipt['status'] == 'passed'
            and receipt['original_executed'] is (expected['level'] == 'execute'))


def verify():
    base = {k: str(i) * 64 for i, k in enumerate(FIELDS[:-1])}
    keys = set()
    comparisons = 0
    for bits in product((False, True), repeat=8):
        for level in LEVELS:
            fields = {k: ('f' * 64 if bit else base[k]) for k, bit in zip(FIELDS, bits)}
            fields['level'] = level
            key = obligation_key(fields)
            if key in keys:
                raise AssertionError('collision in census')
            keys.add(key)
            for status, executed in product(('passed', 'failed', 'not_verified'), (True, False, None, 0, 1)):
                receipt = {'key': key, 'status': status, 'original_executed': executed}
                want = status == 'passed' and executed is (level == 'execute')
                if accepts(fields, receipt) != want:
                    raise AssertionError(receipt)
                comparisons += 1
            for k in FIELDS:
                changed = dict(fields)
                changed[k] = ('plan' if level != 'plan' else 'parse') if k == 'level' else ('e' * 64)
                if accepts(changed, {'key': key, 'status': 'passed', 'original_executed': level == 'execute'}):
                    raise AssertionError(('stale receipt', k))
                comparisons += 1
    sample = dict(base, level='prepare')
    print(f'{len(keys)} obligation keys, {comparisons} receipt comparisons; vector {obligation_key(sample)}')


if __name__ == '__main__':
    verify()
