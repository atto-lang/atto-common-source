import json
from pathlib import Path
import subprocess
import unittest
from unittest.mock import patch

from negative_gate import cases, verify, run_one, audit_batch


class NegativeTests(unittest.TestCase):
    def test_distinct_sources(self):
        rows = list(cases(True))
        self.assertEqual(len(rows), 1000)
        self.assertEqual(len(set(k for k, _, _ in rows)), 1000)
        self.assertEqual(len(set(s for _, s, _ in rows)), 1000)
        self.assertEqual(len(list(cases(False))), 10)

    def test_no_false_pass(self):
        expected = dict(compiler='test')
        report = dict(expected, schema='atto-compiler-diagnostics-v3', outcome='rejected',
                      diagnostics=[dict(code='E_TYPE', severity='error')])

        def verdict(status=1, data=report):
            result = subprocess.CompletedProcess([], status, json.dumps(data).encode(), b'')
            return verify(result, 'x', expected, 'E_TYPE', 'rs')[0]

        self.assertEqual(verdict(), 'checked')
        for status in [0, 2, -9]:
            with self.assertRaises(ValueError):
                verdict(status)
        for mutation in [dict(outcome='accepted'), dict(compiler='wrong'), dict(diagnostics=[])]:
            with self.assertRaises(ValueError):
                verdict(data=dict(report, **mutation))
        unsupported = subprocess.CompletedProcess([], 2, b'', b'')
        self.assertEqual(verify(unsupported, 'x', expected, 'E_TYPE', 'rs')[0], 'unsupported')

    def test_v4_byte_ranges(self):
        prefix = 'fnc main() : int { /* 😀 */ '
        source = prefix + 'rt /* gap */ fail; return 1; }'
        start = len(prefix.encode())
        code = 'E_REMOVED_RT_FAIL'
        for profile, lo, hi in [('cranelift-frontend', 0, 2), ('net-lexer', 0, 17),
                                ('llvm-lexer', 0, 17), ('java-lexer', 13, 17)]:
            item = dict(code=code, severity='error', phase='lex', category='syntax',
                        related=[], primary_span=dict(start_byte=start+lo, end_byte=start+hi))
            report = dict(schema='atto-compiler-diagnostics-v4', outcome='rejected', diagnostics=[item])

            def call():
                p = subprocess.CompletedProcess([], 1, json.dumps(report).encode(), b'')
                return verify(p, source, {}, code, profile)[0]

            self.assertEqual(call(), 'checked')
            item['primary_span']['start_byte'] -= 1
            with self.assertRaises(ValueError):
                call()

    def test_audit_receipt(self):
        with patch('negative_gate.subprocess.run') as run:
            for output in ['{}', '[]', '{"reports_checked":1,"diagnostics_checked":true}',
                           '{"reports_checked":1,"diagnostics_checked":0}', 'invalid']:
                run.return_value = subprocess.CompletedProcess([], 0, output, '')
                with self.assertRaises(ValueError):
                    audit_batch('index', ['report'])
            run.return_value = subprocess.CompletedProcess([], 0,
                '{"reports_checked":1,"diagnostics_checked":1}', '')
            audit_batch('index', ['report'])

    def test_rejection_artifact(self):
        def compiler(*args, cwd, **kwargs):
            Path(cwd, 'guest.wasm').write_bytes(b'x')
            return subprocess.CompletedProcess([], 2, b'', b'')

        with patch('negative_gate.subprocess.run', compiler):
            with self.assertRaisesRegex(ValueError, 'artifact'):
                run_one('rs', 'unused', '1'*40, 'x', 'E_TYPE')


if __name__ == '__main__':
    unittest.main()
