"""Independent v2 bundle inventory construction and validation."""
import json
from checked_string_bundle import build, digest, MAX_ITEMS, MAX_BYTES
from checked_string_bundle_gate import matches_files, matches


def build_described(census):
    if type(census) not in (list, tuple) or len(census) > MAX_ITEMS:
        raise ValueError('census')
    metadata, total = {}, 0
    payloads = []
    for entry in census:
        if type(entry) not in (tuple, list) or len(entry) != 6:
            raise ValueError('entry')
        data = entry[5]
        if type(data) is not bytes or len(data) > 1048576 or type(entry[4]) is not bytes:
            raise ValueError('metadata or payload')
        total += len(data) + len(entry[4])
        if total > MAX_BYTES:
            raise ValueError('aggregate budget')
        payloads.append(entry[:5])
    files = build(payloads)
    for entry in census:
        metadata[entry[0]] = entry[5]
    manifest = json.loads(files['manifest.json'])
    manifest['version'] = 2
    for record in manifest['entries']:
        data = metadata[record['literal']]
        name = record['literal'] + '.metadata'
        files[name] = data
        record.update(metadata=digest(data), metadata_file=name, metadata_size=len(data))
    files['manifest.json'] = (json.dumps(manifest, sort_keys=True, separators=(',', ':'))+'\n').encode('ascii')
    return dict(sorted(files.items()))


def matches_described(root, census):
    return matches_files(root, build_described(census))


def verify(java_bundle=None):
    from itertools import product
    from pathlib import Path
    from tempfile import TemporaryDirectory
    def entry(i, payload, meta):
        return (str(i)*64, 'a'*64, 'b'*64, 'c'*64, payload, meta)
    census = [entry(1, b'\r\n\0', b'\1\2\3'), entry(2, b'\4', b'\5')]
    files = build_described(census)
    if digest(files['manifest.json']) != '6ba67f5daa251de2ac4776ea802ed0c1ffc045e949710f0dff8dd1803c987cd7' or build_described(census[::-1]) != files:
        raise AssertionError('Java v2 known answer')
    if build_described([]) != {'manifest.json': b'{"entries":[],"version":2}\n'}:
        raise AssertionError('empty')
    for bad in ([census[0], census[0]], [entry(1,b'x',b'x'*1048577)], [entry(1,b'x'*MAX_BYTES,b'x')], [census[0][:-1]]):
        try:
            build_described(bad)
        except ValueError:
            pass
        else:
            raise AssertionError('bad census accepted')
    count = 0
    with TemporaryDirectory() as parent:
        root = Path(parent)/'bundle'
        root.mkdir()
        for states in product(range(3), repeat=5):
            for p in root.iterdir(): p.unlink()
            for (name,data), state in zip(files.items(), states):
                if state: (root/name).write_bytes(data if state==1 else data+b'!')
            for extra in (False, True):
                if extra: (root/'extra').write_bytes(b'')
                if matches_described(root,census) != (all(s==1 for s in states) and not extra):
                    raise AssertionError('inventory disagreement')
                count += 1
                if extra: (root/'extra').unlink()
        for p in root.iterdir(): p.unlink()
        for name,data in files.items(): (root/name).write_bytes(data)
        if matches(root,[e[:5] for e in census]) or matches_described(root,census[:1]):
            raise AssertionError('downgrade or stale census')
        side = root/(census[0][0]+'.metadata')
        side.unlink(); side.symlink_to('/dev/null')
        if matches_described(root,census): raise AssertionError('symlink')
    if java_bundle is not None:
        from sql_checked_metadata_reference import FIXTURES, encode_fixture
        sources = ['select a.id as aid,b.id as bid from a left join b on a.id=b.id','update a set v=:value where id=:id','select id from a where id=:x or id=:x',"select v from a where v='é😀'"]
        schema_fields = ['atto.sql.logical-schema.v1','2','a','2','id','INT','0','0','v','TEXT','1','0','b','1','id','INT','0','0']
        schema = digest(b''.join(str(len(x)).encode()+b':'+x for x in map(str.encode,schema_fields)))
        expected = [(str(i)*64,digest(b'atto.sql.portable.v1'),schema,digest(b'atto.sql.checked-payload.no-options.v1'),s.encode(),encode_fixture(f)) for i,(s,f) in enumerate(zip(sources,FIXTURES),1)]
        if not matches_described(java_bundle,expected): raise AssertionError('actual Java bundle')
    print(f'{count} v2 inventory combinations, Java known answer, downgrade/stale/symlink and 4 invalid controls')


if __name__ == '__main__':
    import sys
    verify(sys.argv[1] if len(sys.argv)>1 else None)
