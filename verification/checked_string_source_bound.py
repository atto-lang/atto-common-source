"""Independent v3 source snapshot and exact inventory reference."""
import hashlib
import json
import re
from checked_string_described import build_described
from checked_string_bundle_gate import matches_files


def snapshot_identity(pkg, path, source):
    if (type(pkg) is not str or not re.fullmatch(r'[A-Za-z0-9_][A-Za-z0-9_.-]{0,127}', pkg)
            or type(path) is not str or len(path) > 1024
            or not re.fullmatch(r'[A-Za-z0-9_.-]+(?:/[A-Za-z0-9_.-]+)*', path)
            or any(p in ('.', '..') for p in path.split('/'))
            or type(source) is not bytes or len(source) > 16777216):
        raise ValueError('source identity')
    source.decode('utf-8')
    frame = ('atto.checked-source-snapshot.v1\natto.checked-source-occurrence.v1\n'
             + pkg + '\n' + path + '\n' + hashlib.sha256(source).hexdigest() + '\n')
    return hashlib.sha256(frame.encode('ascii')).hexdigest()


def build_source_bound(census, source):
    if type(source) is not str or not re.fullmatch(r'[0-9a-f]{64}', source):
        raise ValueError('source digest')
    files = build_described(census)
    manifest = json.loads(files['manifest.json'])
    manifest.update(source=source, version=3)
    files['manifest.json'] = (json.dumps(manifest, sort_keys=True, separators=(',', ':'))+'\n').encode('ascii')
    return files


def matches_source_bound(root, census, source):
    return matches_files(root, build_source_bound(census, source))


def verify(java=None):
    from pathlib import Path
    from tempfile import TemporaryDirectory
    data = 'é\n'.encode('utf-8')
    identity = snapshot_identity('demo','unit.atto',data)
    if identity != 'b8746fd7a8040b978791e1ae98d743c3cc0d8f69ff96136d45f49aa2167cdaf3':
        raise AssertionError('Java identity')
    variants = [snapshot_identity(p,f,s) for p in ('demo','other') for f in ('unit.atto','other.atto') for s in (data,b' ')]
    if len(set(variants)) != 8: raise AssertionError('snapshot context')
    known = ['d595be5dd47dfa0b777501f5d3dc6709689e2755f7ba2e21810a0e90da7d4305', 'a34995727f34755aa1298e20a903efdf41e5174f727a8229a01a920de3540f37']
    entry = ('1'*64,'2'*64,'3'*64,'4'*64,b'\1',b'\2')
    checks = 0
    with TemporaryDirectory() as temp:
        for census in ([],[entry]):
            root = Path(temp)/str(len(census)); root.mkdir()
            expected = build_source_bound(census,identity)
            manifest = expected['manifest.json']
            if hashlib.sha256(manifest).hexdigest() != known[len(census)]: raise AssertionError('Java manifest')
            if java and manifest != Path(java).read_bytes().splitlines()[len(census)]+b'\n': raise AssertionError('Java bytes')
            for n,b in expected.items(): (root/n).write_bytes(b)
            for v in variants:
                if matches_source_bound(root,census,v) != (v==identity): raise AssertionError('stale provenance')
                checks += 1
            (root/'manifest.json').write_bytes(build_described(census)['manifest.json'])
            if matches_source_bound(root,census,identity): raise AssertionError('downgrade')
    for p,f,s in [('demo','../a',data),('demo','a\n',data),('demo','unit.atto',b'\xff'),('demo\n','unit.atto',data)]:
        try: snapshot_identity(p,f,s)
        except ValueError: pass
        else: raise AssertionError('invalid source')
    print(f'{checks} provenance comparisons, two Java manifest known answers, downgrade and four invalid controls')


if __name__ == '__main__':
    import sys
    verify(sys.argv[1] if len(sys.argv)>1 else None)
