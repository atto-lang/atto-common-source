"""Compile a shared registry and explicit backend=manifest inputs offline."""
import argparse
import json
from pathlib import Path
import re

HERE = Path(__file__).parent
BACKENDS = 'java rs net wasm llvm forge cranelift hdl js'.split()


def require(ok, detail):
    if not ok:
        raise ValueError(detail)


def unique(pairs):
    obj = dict(pairs)
    require(len(obj) == len(pairs), 'duplicate field')
    return obj


def load(path):
    return json.loads(Path(path).read_text(encoding='utf8'), object_pairs_hook=unique)


def build(inputs):
    definitions, aliases, revisions = {}, {}, {}
    for owner, doc in inputs:
        require(owner in ['shared', *BACKENDS] and owner not in revisions, 'invalid or repeated owner')
        require(set(doc) == {'schema','owner','source_revision','definitions'} and
                doc['owner'] == owner and doc['schema'] == 'atto-diagnostic-catalog-v1'
                and re.fullmatch('[a-f0-9]{40}', doc['source_revision']), 'bad manifest')
        revisions[owner] = doc['source_revision']
        require(isinstance(doc['definitions'], list) and doc['definitions'], 'empty catalog')
        for d in doc['definitions']:
            c = d['code']
            require(re.fullmatch('E_[A-Z0-9]+(?:_[A-Z0-9]+)*', c) and len(c)<=128 and c not in definitions, c)
            require(set(d)-{'legacy'} == {'code','kind','families','title'} and
                    0 < len(d['title'].strip()) <= 256 and d['title'].isprintable(), c)
            fs = d['families']
            require(isinstance(fs,list) and len(fs)==len(set(fs)), c)
            if owner == 'shared':
                require(d['kind'] in ('Semantic','Family','Frontend','Budget','ModelLimit','Adapter')
                        and 'legacy' not in d and c.split('_')[1].lower() not in BACKENDS, c)
            else:
                prefix = 'E_'+owner.upper()+'_'
                require(c.startswith(prefix) and d['kind']=='Backend', c)
                if 'legacy' in d:
                    old = d['legacy']
                    require(old == 'E_'+c[len(prefix):] and old.split('_')[1].lower() not in BACKENDS, c)
                    aliases.setdefault(owner,{})[old] = c
            definitions[c] = dict(d,owner=owner)
    require('shared' in revisions, 'missing shared registry')
    for a in aliases.values():
        require(not a.keys() & definitions.keys(), 'alias shadows code')
    for c,d in definitions.items():
        for f in d['families']:
            require(d['kind'] in ('Semantic','Backend') and definitions.get(f,{}).get('kind') in ('Family','Semantic'), c)
    return dict(schema='atto-diagnostic-bank-v1',definitions=definitions,aliases=aliases,revisions=revisions)


def emit(bank, out):
    out.mkdir(exist_ok=True,parents=True)
    (out/'diagnostics.json').write_text(json.dumps(bank,sort_keys=True,separators=(',',':'))+'\n')
    forms = {
        'diagnostics.rs': ('','pub const @: &str = "@";',''),
        'diagnostics.hpp': ('#pragma once\nnamespace atto::diagnostics {','inline constexpr char @[] = "@";','}'),
        'DiagnosticCodes.java': ('public enum DiagnosticCodes {','    @,','}'),
        'DiagnosticCodes.cs': ('public static class DiagnosticCodes {','    public const string @ = "@";','}'),
        'diagnostics.ts': ('','export const @ = "@" as const;','')}
    for file,(start,line,end) in forms.items():
        (out/file).write_text('\n'.join([start,*[line.replace('@',c) for c in sorted(bank['definitions'])],end]).strip()+'\n')


if __name__ == '__main__':
    p=argparse.ArgumentParser(description=__doc__)
    p.add_argument('output',type=Path)
    p.add_argument('extensions',nargs='*')
    args=p.parse_args()
    inputs=[('shared',load(HERE/'registry.json'))]
    for item in args.extensions:
        owner,path=item.split('=',1)
        inputs.append((owner,load(path)))
    emit(build(inputs),args.output)
