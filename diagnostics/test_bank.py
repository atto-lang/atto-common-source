import unittest
from build import build, load, HERE, unique


class Catalog(unittest.TestCase):
    def setUp(self):
        self.shared = load(HERE/'registry.json')
        self.ext = dict(schema=self.shared['schema'],owner='wasm',source_revision='a'*40,
                        definitions=[dict(code='E_WASM_EXAMPLE',legacy='E_EXAMPLE',
                                          title='Example',kind='Backend',families=['E_MOVED'])])

    def combine(self):
        return build([('shared',self.shared),('wasm',self.ext)])

    def test_families(self):
        bank = self.combine()
        self.assertEqual(bank['aliases']['wasm']['E_EXAMPLE'],'E_WASM_EXAMPLE')
        self.assertEqual(bank['definitions']['E_USE_AFTER_MOVE_OR_DROP']['families'],['E_MOVED','E_DROPPED'])
        self.assertEqual(bank['definitions']['E_MIR_UNSUPPORTED_EFFECT']['kind'],'ModelLimit')
        self.assertEqual(bank['definitions']['E_MIR_CFG_BUDGET']['kind'],'Budget')

    def test_invalid_extension(self):
        for change in [dict(code='E_MOVED'),dict(code='E_LLVM_BAD'),dict(kind='Semantic'),
                       dict(families=['E_MISSING']),dict(families=['E_MIR_CFG_BUDGET']),
                       dict(legacy='E_MOVED',code='E_WASM_MOVED'),dict(title='')]:
            with self.subTest(change=change):
                self.setUp()
                self.ext['definitions'][0].update(change)
                self.assertRaises(ValueError,self.combine)

    def test_severities(self):
        defs = self.combine()['definitions']
        self.assertEqual({d['severity'] for d in defs.values()},
                         {'error','warning','note','hint','internal_error'})
        self.ext['definitions'][0].update(code='W_WASM_EXAMPLE',legacy='W_EXAMPLE')
        self.assertRaises(ValueError,self.combine)
        self.ext['definitions'][0]['families'] = []
        self.assertEqual(self.combine()['aliases']['wasm']['W_EXAMPLE'],'W_WASM_EXAMPLE')

    def test_duplicate(self):
        self.assertRaises(ValueError,unique,[('x',1),('x',2)])
        self.ext['definitions'] *= 2
        self.assertRaises(ValueError,self.combine)

    def test_owner(self):
        self.ext['owner']='net'
        self.assertRaises(ValueError,self.combine)

    def test_shared_namespace(self):
        self.shared['definitions'][0]['code']='E_JAVA_NEW'
        self.assertRaises(ValueError,self.combine)


if __name__ == "__main__":
    unittest.main()
