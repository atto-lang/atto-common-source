"""Reference gate: compare a completed bundle to an independent checked census."""
import os
import stat
from pathlib import Path
from checked_string_bundle import build


def matches(root, census):
    """Trusted parent and quiescent bundle required. No evidence attestation."""
    return matches_files(root, build(census))


def matches_files(root, expected):
    """Internal comparison to compiler-generated safe names and exact bytes."""
    try:
        fd = os.open(root, os.O_RDONLY | os.O_DIRECTORY | os.O_NOFOLLOW)
    except OSError:
        return False
    try:
        if set(os.listdir(fd)) != set(expected):
            return False
        for name, data in expected.items():
            f = os.open(name, os.O_RDONLY | os.O_NOFOLLOW | os.O_NONBLOCK, dir_fd=fd)
            with os.fdopen(f, 'rb') as stream:
                info = os.fstat(stream.fileno())
                if not stat.S_ISREG(info.st_mode) or info.st_size != len(data):
                    return False
                if stream.read(len(data) + 1) != data:
                    return False
        return set(os.listdir(fd)) == set(expected)
    except OSError:
        return False
    finally:
        os.close(fd)


def verify():
    from itertools import product
    from tempfile import TemporaryDirectory
    census = [('1'*64, 'a'*64, 'b'*64, 'c'*64, b'query'),
              ('2'*64, 'a'*64, 'b'*64, 'c'*64, b'query')]
    files = build(census)
    checks = 0
    with TemporaryDirectory() as temp:
        root = Path(temp)/'bundle'
        root.mkdir()
        for states in product(('missing', 'exact', 'changed', 'extra-byte', 'symlink'), repeat=3):
            for p in root.iterdir():
                p.unlink()
            for (name, data), state in zip(files.items(), states):
                p = root/name
                if state == 'exact':
                    p.write_bytes(data)
                elif state == 'changed':
                    p.write_bytes(bytes([data[0] ^ 1])+data[1:])
                elif state == 'extra-byte':
                    p.write_bytes(data+b'!')
                elif state == 'symlink':
                    p.symlink_to('/dev/null')
            for extra in (False, True):
                if extra:
                    (root/'extra').write_bytes(b'')
                want = all(s == 'exact' for s in states) and not extra
                if matches(root, census) != want:
                    raise AssertionError((states, extra))
                checks += 1
                if extra:
                    (root/'extra').unlink()
        for p in root.iterdir():
            p.unlink()
        for name, data in files.items():
            (root/name).write_bytes(data)
        if matches(root, census[:1]):
            raise AssertionError('incomplete independent census')
        p = root/next(iter(files))
        p.unlink()
        os.mkfifo(p)
        if matches(root, census):
            raise AssertionError('FIFO admitted')
        alias = Path(temp)/'alias'
        alias.symlink_to(root, target_is_directory=True)
        if matches(alias, census) or matches(Path(temp)/'missing', census):
            raise AssertionError('invalid root admitted')
    print(f'{checks} inventory combinations; stale census, FIFO, symlink and missing root rejected')


if __name__ == '__main__':
    verify()
