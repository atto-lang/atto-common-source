import itertools
import unittest
from dataclasses import replace
from experiments.incremental_decl_id import DeclId

class DeclIdTests(unittest.TestCase):
    def setUp(self):
        self.base = DeclId("workspace:shop", "namespace", "net.http", (), "function", "send", ("int",))

    def test_stable_declaration_order_and_body_independence(self):
        declarations = [self.base, replace(self.base, name="receive"), replace(self.base, name="close")]
        expected = {d.name: d.digest() for d in declarations}
        for order in itertools.permutations(declarations):
            self.assertEqual({d.name:d.digest() for d in order}, expected)

    def test_pin_scope_kind_and_overload_are_independent(self):
        base = self.base
        other = [replace(base, package_instance="p_" + "a"*64),
                 replace(base, package_instance="p_" + "b"*64),
                 replace(base, scope="net.udp"), replace(base, scope_kind="file", scope="net/http.atto"),
                 replace(base, kind="method", enclosing=("Client",)), replace(base, overload=("string",)),
                 replace(base, overload=()), replace(base, name="send2")]
        all_ids = [base, *other]
        self.assertEqual(len({d.canonical() for d in all_ids}), len(all_ids))
        self.assertEqual(len({d.digest() for d in all_ids}), len(all_ids))

    def test_file_fallback_and_namespace_move(self):
        a = replace(self.base, scope_kind="file", scope="src/a.atto")
        b = replace(a, scope="src/b.atto")
        self.assertNotEqual(a.canonical(), b.canonical())
        self.assertNotEqual(a.canonical(), self.base.canonical())

    def test_framed_components_do_not_alias(self):
        a = replace(self.base, enclosing=("a", "bc"), overload=("x", "yz"))
        b = replace(self.base, enclosing=("ab", "c"), overload=("xy", "z"))
        c = replace(self.base, enclosing=("a", "bc"), overload=("xy", "z"))
        self.assertEqual(len({d.canonical() for d in (a,b,c)}), 3)

    def test_unicode_is_exact_not_silently_normalized(self):
        self.assertNotEqual(replace(self.base,name="é").canonical(),
                            replace(self.base,name="e\u0301").canonical())

    def test_malformed_and_oversized_components(self):
        for change in (dict(scope_kind="unknown"), dict(scope="a..b"), dict(package_instance=""),
                       dict(name="\ud800"), dict(name="x\x00y"), dict(overload=["int"]),
                       dict(enclosing=("a",)*129), dict(scope_kind="file",scope="../a.atto"),
                       dict(scope_kind="file",scope="/a.atto"), dict(scope_kind="file",scope="x\\a.atto"),
                       dict(overload=("a"*4096,)*128)):
            with self.subTest(change=str(change)[:80]):
                with self.assertRaises(ValueError):
                    replace(self.base,**change).canonical()

    def test_encoding_golden(self):
        self.assertEqual(self.base.canonical().hex(),
            "6174746f2e696e6372656d656e74616c2e6465636c2d69642e763100"
            "0000000e776f726b73706163653a73686f704e000000086e65742e68747470"
            "000000000000000866756e6374696f6e0000000473656e640000000100000003696e74")

    def test_bounded_exhaustive_canonical_roundtrip(self):
        # Independent, test-only decoder. The encoder's tuple framing must
        # permit one unique interpretation; no digest assumption is needed.
        def decode(data):
            domain = b"atto.incremental.decl-id.v1\x00"
            self.assertTrue(data.startswith(domain))
            at = len(domain)
            def take(n):
                nonlocal at
                self.assertLessEqual(at+n,len(data))
                value = data[at:at+n]
                at += n
                return value
            def count():
                return int.from_bytes(take(4),"big")
            def field():
                return take(count()).decode("utf-8","strict")
            def sequence():
                return tuple(field() for _ in range(count()))
            pkg = field()
            tag = take(1)
            self.assertIn(tag,(b"N",b"F"))
            scope_kind = "namespace" if tag == b"N" else "file"
            result = DeclId(pkg,scope_kind,field(),sequence(),field(),field(),sequence())
            self.assertEqual(at,len(data))
            return result
        scopes = (("namespace","a"),("namespace","a.b"),("file","a.atto"),("file","a/b.atto"))
        packages = ("workspace:shop","p_"+"a"*64,"p_"+"b"*64)
        paths = ((),("a",),("a","bc"),("ab","c"))
        kinds = ("function","method","constructor","type","field","actor","constant")
        names = ("f","ab","a:b","é","e\u0301","日本語","𐐀","\ufefff","f\u2028","f\u2029")
        overloads = ((),("int",),("x","yz"),("xy","z"))
        seen = set()
        for pkg,(scope_kind,scope),enclosing,kind,name,overload in itertools.product(
                packages,scopes,paths,kinds,names,overloads):
            ident = DeclId(pkg,scope_kind,scope,enclosing,kind,name,overload)
            encoded = ident.canonical()
            self.assertEqual(decode(encoded),ident)
            self.assertNotIn(encoded,seen)
            seen.add(encoded)
        self.assertEqual(len(seen),13440)
