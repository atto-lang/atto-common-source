"""Independent checked SQL descriptor codec for the portable v1 profile."""
import re

DOMAIN = 'atto.sql.checked-metadata.v1'
KINDS = {'INT', 'TEXT', 'BOOL', 'FLOAT'}


def decode(data):
    if type(data) is not bytes or len(data) > 1048576:
        raise ValueError('descriptor budget')
    pos = 0

    def field():
        nonlocal pos
        end = data.find(b':', pos, pos + 8)
        if end < 0 or not re.fullmatch(rb'0|[1-9][0-9]{0,5}', data[pos:end]):
            raise ValueError('invalid length')
        size = int(data[pos:end])
        pos = end + 1
        if size > 262144 or pos + size > len(data):
            raise ValueError('field budget or truncated field')
        value = data[pos:pos+size].decode('utf-8')
        pos += size
        if '\0' in value:
            raise ValueError('NUL field')
        return value

    def flag():
        value = field()
        if value not in ('0', '1'):
            raise ValueError('invalid Boolean')
        return value == '1'

    def items():
        count = field()
        if not re.fullmatch(r'0|[1-9][0-9]{0,5}', count) or int(count) > (len(data)-pos)//8:
            raise ValueError('invalid count')
        result = []
        for _ in range(int(count)):
            name, kind, nullable = field(), field(), flag()
            if not name or kind not in KINDS:
                raise ValueError('invalid typed field')
            result.append((name, kind, nullable))
        return result

    if field() != DOMAIN:
        raise ValueError('domain')
    sql, mutates, params, columns = field(), flag(), items(), items()
    if not sql or pos != len(data):
        raise ValueError('empty SQL or trailing bytes')
    return sql, mutates, params, columns


def encode_fixture(value):
    sql, mutates, params, columns = value
    fields = [DOMAIN, sql, str(int(mutates)), str(len(params))]
    for name, kind, nullable in params:
        fields.extend((name, kind, str(int(nullable))))
    fields.append(str(len(columns)))
    for name, kind, nullable in columns:
        fields.extend((name, kind, str(int(nullable))))
    return b''.join(str(len(b)).encode('ascii')+b':'+b for b in map(lambda s:s.encode('utf-8'), fields))


FIXTURES = [
    ('SELECT a.id AS aid, b.id AS bid FROM a LEFT JOIN b ON a.id = b.id', False, [], [('aid','INT',False),('bid','INT',True)]),
    ('UPDATE a SET v = ? WHERE id = ?', True, [('value','TEXT',True),('id','INT',False)], []),
    ('SELECT id FROM a WHERE id = ? OR id = ?', False, [('x','INT',False),('x','INT',False)], [('id','INT',False)]),
    ("SELECT v FROM a WHERE v = 'é😀'", False, [], [('v','TEXT',True)]),
]


def verify(path=None):
    from pathlib import Path
    expected = [encode_fixture(f) for f in FIXTURES]
    if path is not None:
        actual = [bytes.fromhex(line) for line in Path(path).read_text().splitlines()]
        if actual != expected:
            raise AssertionError('compiler descriptor disagreement')
    cuts = 0
    for data, fixture in zip(expected, FIXTURES):
        if decode(data) != fixture:
            raise AssertionError('roundtrip')
        for cut in range(len(data)):
            try:
                decode(data[:cut])
            except ValueError:
                cuts += 1
            else:
                raise AssertionError('truncated descriptor accepted')
    data = expected[0]
    invalid = [b'0'+data, data+b'0:', data.replace(b'3:INT',b'3:XYZ'), data.replace(b'1:0',b'1:2',1), data.replace(b'3:aid',b'3:a\0d'), data.replace(b'3:aid',b'3:\xffid'), b'9999999:', b'x'*1048577]
    for bad in invalid:
        try:
            decode(bad)
        except ValueError:
            pass
        else:
            raise AssertionError('invalid descriptor accepted')
    print(f'4 independent fixtures, {cuts} truncated prefixes, {len(invalid)} malformed controls')


if __name__ == '__main__':
    import sys
    verify(sys.argv[1] if len(sys.argv)>1 else None)
