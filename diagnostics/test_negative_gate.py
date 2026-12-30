import json
from pathlib import Path
import subprocess
import unittest
from unittest.mock import patch

from negative_gate import cases, verify, run_one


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

    def test_rejection_artifact(self):
        def compiler(*args, cwd, **kwargs):
            Path(cwd, 'guest.wasm').write_bytes(b'x')
            return subprocess.CompletedProcess([], 2, b'', b'')

        with patch('negative_gate.subprocess.run', compiler):
            with self.assertRaisesRegex(ValueError, 'artifact'):
                run_one('rs', 'unused', '1'*40, 'x', 'E_TYPE')


if __name__ == '__main__':
    unittest.main()
