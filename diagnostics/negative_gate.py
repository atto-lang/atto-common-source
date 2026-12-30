"""Run trusted local reporters in fresh directories. No guest execution."""
import argparse
import hashlib
import json
from pathlib import Path
import re
import subprocess
import tempfile

from build import unique

PROFILES = {
    'js': ('js', 'atto-source.js', 'diagnostics-v3', 'esm'),
    'hdl': ('hdl', 'atto-source.hdl', 'diagnostics-v3', 'systemverilog'),
    'rs': ('wasm', 'atto-source.rs', '0.2.0', 'wasm32-browser'),
    'llvm-browser': ('llvm', 'atto-source.llvm', '0.2.0', 'wasm32-browser'),
    'llvm-isolated': ('llvm', 'atto-source.llvm', '0.2.0', 'wasm32-isolated'),
    'forge': ('forge', 'forge-scalar', 'diagnostics-v3', 'scalar'),
    'llvm-lexer': ('llvm', 'atto-source.llvm', 'lexer-v4', 'native'),
    'net-lexer': ('net', 'atto-source.net', 'lexer-v4', 'cil'),
    'cranelift-frontend': ('cranelift', 'atto-source.cranelift', 'frontend-v4', 'scalar'),
    'java-lexer': ('java', 'atto-source.java', 'lexer-v4', 'jvm'),
}
PENDING = ['java-compiler', 'llvm-native', 'net', 'cranelift']


def cases(full):
    # Five separate complete keyword spellings and five removed-pair layouts.
    statements = ['throw!x', 'raise!x', 'panic!x', 'take!x', 'move!x',
                  'rt fail', 'rt  fail', 'rt\tfail', 'rt /* gap */ fail', 'rt\nfail']
    trivia = ['', ' ', '\t', '\n', '\r\n', '/*x*/ ', '//x\n', ' /* 😀 */ ', '\n  ', '/*a*/\n']
    for i, statement in enumerate(statements):
        for j, before in enumerate(trivia if full else ['']):
            for k, after in enumerate(trivia if full else ['']):
                code = 'E_REMOVED_RT_FAIL' if i >= 5 else 'E_BANG_KEYWORD_WHITESPACE'
                yield f'lex-{i}-{j}-{k}', 'fnc main() : int { '+before+statement+';'+after+' return 1; }', code


def verify(result, source, expected, code, profile):
    if result.returncode == 2 and not result.stdout:
        return 'unsupported', None
    if result.returncode != 1 or result.stderr or len(result.stdout) > 524288:
        raise ValueError('unexpected exit, stderr or oversized output')
    report = json.loads(result.stdout.decode(), object_pairs_hook=unique)
    version = 4 if profile in ('java-lexer', 'llvm-lexer', 'net-lexer', 'cranelift-frontend') else 3
    if (not isinstance(report, dict) or report.get('schema') != f'atto-compiler-diagnostics-v{version}'
            or report.get('outcome') != 'rejected'
            or any(report.get(k) != v for k, v in expected.items())
            or [d['code'] for d in report['diagnostics']] != [code]
            or report['diagnostics'][0]['severity'] != 'error'):
        raise ValueError('wrong verdict, identity or code')
    if version == 4:
        # The fixture contains one offending statement after optional trivia.
        raw = source.encode()
        end = raw.index(b';')
        if code == 'E_REMOVED_RT_FAIL':
            start = raw.index(b'fail') if profile == 'java-lexer' else raw.index(b'rt')
            if profile == 'cranelift-frontend':
                end = start + 2
        else:
            end = raw.index(b'!') + 1
            start = end - 1
            while start and raw[start-1:start].isalpha():
                start -= 1
        item = report['diagnostics'][0]
        if (item.get('primary_span') != dict(start_byte=start, end_byte=end)
                or item.get('phase') != 'lex' or item.get('category') != 'syntax'
                or item.get('related') != []):
            raise ValueError('wrong lexical span or classification')
    return 'checked', dict(source=source, expected=expected, report=report)


def run_one(name, tool, sha, source, code, verifier=verify):
    unit = 'main.atto'
    backend, compiler, version, target = PROFILES[name]
    raw = source.encode()
    expected = dict(unit=unit, compiler=compiler, compiler_version=version, target=target,
                    compiler_git_sha=sha, backend=backend, source_sha256=hashlib.sha256(raw).hexdigest())
    with tempfile.TemporaryDirectory() as tmp:
        root = Path(tmp)
        if name in ('js', 'hdl'):
            cmd = ['node', tool, unit, sha]
        elif name in ('llvm-lexer', 'net-lexer', 'cranelift-frontend'):
            cmd = [tool, sha]
        elif name == 'java-lexer':
            cmd = ['java', '-cp', tool, 'LexerDiagnosticsV4', sha]
        elif name == 'rs':
            (root/unit).write_bytes(raw)
            cmd = [tool, '--diagnostics-v3', unit, unit, sha]
        elif name == 'forge':
            cmd = [tool, sha, unit]
        else:
            flags = ['--isolated-core'] if name == 'llvm-isolated' else []
            cmd = [tool, *flags, unit, sha]
        result = subprocess.run(cmd, cwd=root, input=raw, capture_output=True, timeout=30)
        if name == 'rs':
            if (root/unit).is_symlink() or (root/unit).read_bytes() != raw:
                raise ValueError('input changed')
            (root/unit).unlink()
        if any(root.iterdir()):
            raise ValueError('artifact left in working directory')
        return verifier(result, source, expected, code, name)


def audit_batch(index, batch, diagnostic_count=None):
    audit = subprocess.run([index, 'diagnostics', 'audit'], text=True,
                           input='\n'.join(batch), capture_output=True, timeout=360)
    if audit.returncode:
        raise ValueError(audit.stderr[:200] or 'audit failed')
    receipt = json.loads(audit.stdout, object_pairs_hook=unique)
    counts = dict(reports_checked=len(batch), diagnostics_checked=(
        len(batch) if diagnostic_count is None else diagnostic_count))
    if not isinstance(receipt, dict) or any(
            type(receipt.get(k)) is not int or receipt[k] != counts[k]
            for k in counts):
        raise ValueError('audit count mismatch')


def main():
    p = argparse.ArgumentParser(description=__doc__)
    p.add_argument('index', type=Path)
    p.add_argument('--reporter', action='append', nargs=3, required=True, metavar=('PROFILE','PATH','SHA'))
    p.add_argument('--full', action='store_true', help='1000 lexical variants instead of 10 smoke cases')
    p.add_argument('--selected-only', action='store_true',
                   help='exit successfully for passing selected profiles without certifying parity')
    args = p.parse_args()
    rows = {n: {'status':'not_run'} for n in [*PROFILES, *PENDING]}
    for name, path, sha in args.reporter:
        if (name not in PROFILES or rows[name]['status'] != 'not_run'
                or not re.fullmatch('[0-9a-f]{40}',sha) or sha == '0'*40):
            p.error('unknown or repeated profile or invalid revision')
        row = rows[name] = dict(status='failed', revision=sha, checked=0, failures=[], unsupported=[])
        batch = []
        for key, source, code in cases(args.full):
            try:
                status, request = run_one(name, str(Path(path).resolve()), sha, source, code)
                if status == 'unsupported':
                    row['unsupported'].append(key)
                else:
                    batch.append(json.dumps(request))
            except (ValueError, TypeError, KeyError, OSError, subprocess.SubprocessError) as exc:
                row['failures'].append([key, str(exc)[:200]])
        if batch:
            try:
                audit_batch(args.index, batch)
                row['checked'] = len(batch)
            except (OSError, subprocess.SubprocessError, ValueError) as exc:
                row['failures'].append(['audit', str(exc)[:200]])
        if not row['failures']:
            row['status'] = 'unsupported' if row['unsupported'] else 'passed'
    complete = args.full and all(row['status']=='passed' for row in rows.values())
    print(json.dumps(dict(full=args.full, profiles=rows, parity_verified=complete), indent=2))
    selected_ok = all(rows[n]['status'] == 'passed' for n, _, _ in args.reporter)
    return 0 if complete or (args.selected_only and selected_ok) else 1


if __name__ == '__main__':
    raise SystemExit(main())
