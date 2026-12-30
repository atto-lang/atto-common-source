import json
import subprocess
import unittest
from unittest.mock import patch

from semantic_gate import cases, verify, audit_batch


class SemanticTests(unittest.TestCase):
    def test_events(self):
        for key, source, events in cases():
            with self.subTest(case=key):
                rejected = any(e['severity'] == 'error' for e in events)
                report = dict(schema='atto-compiler-diagnostics-v3', compiler='test',
                              diagnostics=events, outcome='rejected' if rejected else 'accepted')

                def check(items, status=int(rejected)):
                    data = json.dumps(dict(report, diagnostics=items)).encode()
                    result = subprocess.CompletedProcess([], status, data, b'')
                    verify(result, source, dict(compiler='test'), events, 'test')

                check(events)
                with self.assertRaises(ValueError):
                    check(events, 2)
                with self.assertRaises(ValueError):
                    check(events + [{}])
                if len(events) > 1:
                    with self.assertRaises(ValueError):
                        check(events[::-1])
                for i, item in enumerate(events):
                    for field in item:
                        changed = events.copy()
                        changed[i] = dict(item, **{field: 'wrong'})
                        with self.assertRaises(ValueError):
                            check(changed)

    def test_receipt_distinguishes_reports_and_events(self):
        with patch('negative_gate.subprocess.run') as run:
            run.return_value = subprocess.CompletedProcess(
                [], 0, '{"reports_checked":8,"diagnostics_checked":7}', '')
            audit_batch('index', ['report'] * 8, 7)
            with self.assertRaises(ValueError):
                audit_batch('index', ['report'] * 8, 8)


if __name__ == '__main__':
    unittest.main()
