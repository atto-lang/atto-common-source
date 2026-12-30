"""Audit literal E_* references in an explicit compiler source inventory."""
import argparse
from pathlib import Path
import re

from build import build, load, HERE, require


def references(root, paths):
    require(isinstance(paths, list) and paths and len(paths) == len(set(paths)), 'invalid source list')
    found = {}
    for path in paths:
        file = (root / path).resolve()
        require(file.is_relative_to(root.resolve()), 'source outside compiler')
        for number, line in enumerate(file.read_text(encoding='utf8').splitlines(), 1):
            for code in re.findall(r'\bE_[A-Z0-9]+(?:_[A-Z0-9]+)*\b', line):
                found.setdefault(code, f'{path}:{number}')
    require(found, 'no error literals')
    return found


def check(root):
    doc = load(root / 'diagnostics/extensions.json')
    owner = doc['owner']
    bank = build([('shared', load(HERE / 'registry.json')), (owner, doc)])
    refs = references(root, load(root / 'diagnostics/sources.json'))
    missing = refs.keys() - bank['definitions'].keys() - bank['aliases'].get(owner, {}).keys()
    require(not missing, '\n'.join(f'{refs[c]} unregistered {c}' for c in sorted(missing)))
    return len(refs)


if __name__ == '__main__':
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument('roots', nargs='+', type=Path)
    for root in parser.parse_args().roots:
        print(root, check(root), 'registered error literals')
