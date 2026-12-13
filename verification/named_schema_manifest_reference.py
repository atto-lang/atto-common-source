"""Independent expected manifest for the actual Java named-schema witness."""
import hashlib
import json
from pathlib import Path


def digest(data):
    return hashlib.sha256(data).hexdigest()


def frame(fields):
    return b''.join(str(len(b)).encode('ascii')+b':'+b for b in (s.encode('utf-8') for s in fields))


def expected():
    entries = []
    for i, (name, kind, nullable, trim, payload) in enumerate([
        ('alpha','INT','0',False,'select id from a'),
        ('beta','TEXT','1',False,'select id from a'),
        ('alias','INT','0',False,'select id from a'),
        ('alpha','INT','0',True,'select id from a'),
        ('alpha','INT','0',False,' \tselect id from a\r\n'),
    ], 1):
        identity = str(i)*64
        schema = frame(['atto.sql.logical-schema.v1','1','a','1','id',kind,nullable,'0'])
        options = ('atto.sql.named-schema-options.v1\n'+name+'\n'+str(int(trim))+'\n').encode('ascii')
        metadata = frame(['atto.sql.checked-metadata.v1','SELECT id FROM a','0','0','1','id',kind,nullable])
        data = payload.encode('utf-8')
        entries.append(dict(file=identity+'.payload', literal=identity, metadata=digest(metadata), metadata_file=identity+'.metadata', metadata_size=len(metadata), options=digest(options), payload=digest(data), provider=digest(b'atto.sql.portable.v1'), schema=digest(schema), size=len(data)))
    return dict(entries=entries,version=2)


def canonical(value):
    return json.dumps(value,sort_keys=True,separators=(',',':')).encode('ascii')


def verify(path):
    actual = Path(path).read_bytes().splitlines()[0]
    wanted = expected()
    if actual != canonical(wanted):
        raise AssertionError('actual Java manifest mismatch')
    count = 0
    for i, entry in enumerate(wanted['entries']):
        for j, other in enumerate(wanted['entries']):
            for field in ('schema','options','metadata','payload'):
                candidate = json.loads(canonical(wanted))
                candidate['entries'][i][field] = other[field]
                if (canonical(candidate)==actual) != (entry[field]==other[field]):
                    raise AssertionError('substitution mismatch')
                count += 1
    print(f'5 actual Java entries reconstructed; {count} field substitution comparisons')


if __name__=='__main__':
    import sys
    verify(sys.argv[1])
