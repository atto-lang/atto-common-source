"""Finite publication model plus real process-local fault injection."""
from itertools import product
from pathlib import Path
from tempfile import TemporaryDirectory
from unittest.mock import patch
from checked_string_bundle import build, publish
from checked_string_bundle_gate import matches


def verify():
    census = [('1'*64, 'a'*64, 'b'*64, 'c'*64, b'one'),
              ('2'*64, 'a'*64, 'b'*64, 'c'*64, b'two')]
    files = build(census)
    # Finite abstract snapshot: missing, partial or exact for each payload,
    # temporary manifest, and final manifest; plus an unexpected-file flag.
    cases = 0
    mutants = [0, 0, 0]
    for a, b, temporary, final, extra in product(range(3), range(3), range(3), range(3), (False, True)):
        complete = a == b == final == 2 and temporary == 0 and not extra
        gate = final == 2 and a == 2 and b == 2 and not (temporary or extra)
        if gate != complete:
            raise AssertionError('abstract gate differs from complete snapshot')
        weakened = (final == 2, final == 2 and a == 2 and b == 2,
                    final == 2 and a != 0 and b != 0 and not (temporary or extra))
        for i, result in enumerate(weakened):
            mutants[i] += result and not complete
        cases += 1
    if not all(mutants):
        raise AssertionError('missing mutant witness')
    # Fail after an actual partial write, on each payload and temporary manifest.
    original_open = Path.open
    class PartialWrite:
        def __init__(self, stream):
            self.stream = stream
        def __enter__(self):
            return self
        def __exit__(self, *args):
            self.stream.close()
        def write(self, data):
            self.stream.write(data[:max(1,len(data)//2)])
            raise OSError('injected write failure')
    with TemporaryDirectory() as tmp:
        parent = Path(tmp)
        targets = [n for n in files if n != 'manifest.json'] + ['.manifest.tmp']
        for i, target in enumerate(targets):
            root = parent/str(i)
            def broken_open(path, *args, **kwargs):
                stream = original_open(path, *args, **kwargs)
                return PartialWrite(stream) if path.name == target else stream
            with patch.object(Path, 'open', broken_open):
                try:
                    publish(root, census)
                except OSError:
                    pass
                else:
                    raise AssertionError('injection did not fire')
            if (root/'manifest.json').exists() or matches(root, census):
                raise AssertionError('partial publication accepted')
        root = parent/'rename'
        with patch('checked_string_bundle.os.replace', side_effect=OSError('injected rename failure')):
            try:
                publish(root, census)
            except OSError:
                pass
            else:
                raise AssertionError('rename injection did not fire')
        if (root/'manifest.json').exists() or matches(root, census):
            raise AssertionError('rename failure accepted')
        root = parent/'complete'
        publish(root, census)
        if not matches(root, census):
            raise AssertionError('complete control rejected')
    print(f'{cases} abstract snapshots; mutant false accepts {mutants}; 4 real fault cuts and one complete control')


if __name__ == '__main__':
    verify()
