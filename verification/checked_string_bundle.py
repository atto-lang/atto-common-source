"""Host reference: publish already-checked literal payloads; no engine invocation."""
import hashlib
import json
import os
import re
from pathlib import Path

HEX = re.compile(r'[0-9a-f]{64}\Z')
MAX_ITEMS = 4096
MAX_BYTES = 16 * 1024 * 1024


def digest(data):
    return hashlib.sha256(data).hexdigest()


def build(entries):
    """Each entry is (occurrence digest, provider digest, schema digest,
    options digest, checked payload bytes). Caller supplies the checked IR census.
    """
    if type(entries) not in (list, tuple) or len(entries) > MAX_ITEMS:
        raise ValueError('bounded entry sequence required')
    files, records, seen = {}, [], set()
    total = 0
    for entry in entries:
        if type(entry) not in (tuple, list) or len(entry) != 5:
            raise ValueError('invalid entry')
        occurrence, provider, schema, options, payload = entry
        if any(type(v) is not str or not HEX.fullmatch(v) for v in entry[:4]):
            raise ValueError('invalid digest')
        if occurrence in seen or type(payload) is not bytes:
            raise ValueError('duplicate occurrence or invalid payload')
        seen.add(occurrence)
        total += len(payload)
        if total > MAX_BYTES:
            raise ValueError('payload budget exceeded')
        name = occurrence + '.payload'
        files[name] = payload
        records.append(dict(literal=occurrence, provider=provider, schema=schema,
                            options=options, payload=digest(payload), file=name,
                            size=len(payload)))
    manifest = dict(version=1, entries=sorted(records, key=lambda r: r['literal']))
    files['manifest.json'] = (json.dumps(manifest, sort_keys=True, separators=(',', ':')) + '\n').encode('ascii')
    return dict(sorted(files.items()))


def publish(destination, entries):
    """Fresh destination under a trusted parent; manifest is the commit marker.
    Failure may leave an incomplete directory, which must never be reused.
    No power-loss durability or hostile same-user filesystem guarantee.
    """
    files = build(entries)
    root = Path(destination)
    root.mkdir(mode=0o700, exist_ok=False)
    for name, payload in files.items():
        if name != 'manifest.json':
            with (root / name).open('xb') as stream:
                stream.write(payload)
    temporary = root / '.manifest.tmp'
    with temporary.open('xb') as stream:
        stream.write(files['manifest.json'])
    os.replace(temporary, root / 'manifest.json')


def verify():
    from itertools import permutations
    from tempfile import TemporaryDirectory
    def entry(i, data):
        return (str(i)*64, 'a'*64, 'b'*64, 'c'*64, data)
    entries = [entry(1, b'UPDATE x SET y=1'), entry(2, b'\r\n\x00'), entry(3, b'UPDATE x SET y=1')]
    expected = build(entries)
    for perm in permutations(entries):
        if build(perm) != expected:
            raise AssertionError('order dependence')
    for invalid in ([entries[0], entries[0]], [('../x', *entries[0][1:])],
                    [entry(1, 'not bytes')], [entry(1, b'x'*(MAX_BYTES+1))],
                    [entries[0]]*(MAX_ITEMS+1)):
        try:
            build(invalid)
        except ValueError:
            pass
        else:
            raise AssertionError('invalid input admitted')
    with TemporaryDirectory() as parent:
        root = Path(parent)/'bundle'
        publish(root, entries)
        if {p.name:p.read_bytes() for p in root.iterdir()} != expected:
            raise AssertionError('disk mismatch')
        try:
            publish(root, [])
        except FileExistsError:
            pass
        else:
            raise AssertionError('overwrote bundle')
        target = Path(parent)/'alias'
        target.symlink_to(root, target_is_directory=True)
        try:
            publish(target, [])
        except FileExistsError:
            pass
        else:
            raise AssertionError('followed destination symlink')
    print('6 order checks, 5 invalid inputs, exact disk bytes, existing and symlink destination rejected')


if __name__ == '__main__':
    verify()
