"""Check v3 semantic diagnostics on Rust and both LLVM WebAssembly profiles."""
import argparse
import json
from pathlib import Path
import re

from build import unique
from negative_gate import run_one, audit_batch


def event(code, col, line=1, expected=None, actual=None, rule=None):
    return dict(code=code, severity='warning' if code.startswith('W_') else 'error',
                position=dict(line=line, col=col), precision='compiler_reported_start',
                expected=expected, actual=actual, rule=rule)


def cases(profile='rs'):
    main = 'pub fnc main(): int { %s }'
    transfer = 'define class P as\n    pub int x: 20\nend\n' + (
        main % 'val a = new P(); val b = a; return %s;')
    warning = event('W_REDUNDANT_VAL_MUT', 27)
    yield 'valid', main % 'return 1;', []
    yield 'return', main % 'return true;', [event('E_TYPE', 30, expected='int', actual='bool')]
    yield 'missing', main % 'return missing;', [event('E_UNBOUND', 30)]
    yield 'immutable', main % 'val x = 1; x = 2; return x;', [event('E_IMMUTABLE', 34)]
    yield 'warning', main % 'val mut int x = 1; return x;', [warning]
    yield 'mixed', main % 'val mut int x = 1; return true;', [
        warning, event('E_TYPE', 49, expected='int', actual='bool')]
    # Valid ownership still requires heap allocation, forbidden on isolated core.
    profile_errors = [event('E_ISOLATED_CORE_PROFILE', 1)] if profile == 'llvm-isolated' else []
    yield 'new-owner', transfer % 'b.x', profile_errors
    yield 'moved', transfer % 'a.x + b.x', [
        event('E_MOVED', 58, line=4, rule='strict_ownership')]


def verify(result, source, expected, events, profile):
    rejected = any(e['severity'] == 'error' for e in events)
    if result.returncode != int(rejected) or result.stderr or len(result.stdout) > 524288:
        raise ValueError(f'{profile} unexpected exit or output')
    report = json.loads(result.stdout.decode(), object_pairs_hook=unique)
    fields = dict(expected, schema='atto-compiler-diagnostics-v3',
                  outcome='rejected' if rejected else 'accepted')
    if not isinstance(report, dict) or any(report.get(k) != v for k, v in fields.items()):
        raise ValueError(f'{profile} wrong identity or verdict')
    items = report.get('diagnostics')
    if not isinstance(items, list) or len(items) != len(events):
        raise ValueError(f'{profile} wrong diagnostic count')
    for item, event_fields in zip(items, events):
        if not isinstance(item, dict) or any(
                k not in item or item[k] != v for k, v in event_fields.items()):
            raise ValueError(f'{profile} expected {event_fields}')
    return dict(source=source, expected=expected, report=report)


def main():
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument('index', type=Path)
    for name in ('rs', 'llvm'):
        parser.add_argument('--' + name, required=True, nargs=2, metavar=('PATH', 'SHA'))
    args = parser.parse_args()
    batch = []
    count = 0
    for profile, (tool, sha) in [('rs', args.rs), ('llvm-browser', args.llvm),
                                 ('llvm-isolated', args.llvm)]:
        if not re.fullmatch('[0-9a-f]{40}', sha) or sha == '0'*40:
            parser.error('invalid revision')
        for key, source, events in cases(profile):
            try:
                request = run_one(profile, str(Path(tool).resolve()), sha, source, events, verify)
            except ValueError as exc:
                raise SystemExit(f'{profile}/{key} {exc}') from exc
            batch.append(json.dumps(request))
            count += len(events)
    audit_batch(args.index, batch, count)
    print(json.dumps(dict(reports_checked=len(batch), diagnostics_checked=count,
                          rs=args.rs[1], llvm=args.llvm[1])))


if __name__ == '__main__':
    main()
