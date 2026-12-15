"""Strict JSON transport for the reference receipt inventory; no attestation."""
import json
from checked_string_receipt_inventory import complete

MAX_JSON = 2 * 1024 * 1024


def unique(pairs):
    result = {}
    for key, value in pairs:
        if key in result:
            raise ValueError('duplicate JSON key')
        result[key] = value
    return result


def reject_constant(value):
    raise ValueError('nonstandard JSON constant')


def validate(expected, data):
    if type(data) is not bytes or len(data) > MAX_JSON:
        return False
    try:
        receipts = json.loads(data.decode('utf-8'), object_pairs_hook=unique,
                              parse_constant=reject_constant)
        return complete(expected, receipts)
    except (ValueError, TypeError, RecursionError):
        return False


def verify():
    from checked_string_receipts import FIELDS, obligation_key
    base = {k: str(i)*64 for i,k in enumerate(FIELDS[:-1])}
    expected = [dict(base, level='prepare')]
    key = obligation_key(expected[0])
    valid = ('[{"key":"'+key+'","status":"passed","original_executed":false}]').encode()
    bad = [valid.replace(b'"passed"', b'"failed","status":"passed"'),
           valid.replace(b'false', b'true,"original_executed":false'),
           valid.replace(b'false', b'0'), valid.replace(b'false', b'NaN'),
           valid.replace(b'false', b'Infinity'), valid+b'[]', b'\xff', b'null',
           b'['*10000+b']'*10000, b' '* (MAX_JSON+1), b'{}',
           valid.decode(), None]
    if not validate(expected,valid) or not validate([],b'[]'):
        raise AssertionError('positive controls')
    if any(validate(expected,x) for x in bad) or validate(expected,b'[]'):
        raise AssertionError('invalid transport accepted')
    print('2 positive controls, 14 invalid transports rejected')


if __name__ == '__main__':
    verify()
