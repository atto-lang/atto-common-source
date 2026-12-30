import json
from pathlib import Path
import tempfile
import unittest

from check_literals import check


class LiteralAudit(unittest.TestCase):
    def test_mixed_inventory_and_drift(self):
        with tempfile.TemporaryDirectory() as tmp:
            root = Path(tmp)
            out = root / 'diagnostics'
            out.mkdir()
            entry = dict(code='E_JS_EXAMPLE', legacy='E_EXAMPLE', title='Example',
                         families=[], kind='Backend')
            (out / 'extensions.json').write_text(json.dumps(dict(
                schema='atto-diagnostic-catalog-v1', owner='js',
                source_revision='a'*40, definitions=[entry])))
            paths = out / 'sources.json'
            paths.write_text('["compiler.js"]')
            file = root / 'compiler.js'
            file.write_text('E_TYPE E_EXAMPLE E_JS_EXAMPLE E_TYPE')
            self.assertEqual(check(root), 3)
            file.write_text('E_TYPE\nE_NEW_DIAGNOSTIC')
            with self.assertRaisesRegex(ValueError, 'compiler.js:2 unregistered E_NEW_DIAGNOSTIC'):
                check(root)
            for invalid in ['[]', '["../outside"]', '["compiler.js","compiler.js"]']:
                paths.write_text(invalid)
                with self.assertRaises(ValueError):
                    check(root)


if __name__ == '__main__':
    unittest.main()
