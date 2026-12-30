"""Executable red/green invalidation regression tests for the reference prototype."""

import math
import json
import random
import unittest

from experiments.incremental_query import QueryEngine, QueryCycleError


def demo() -> QueryEngine:
    q = QueryEngine()
    q.set_input("registry", ["f", "g"])
    for name, calls in (("f", []), ("g", ["f"])):
        q.set_input("signature:" + name, "fn(int) -> int")
        q.set_input("effects:" + name, ["pure"])
        q.set_input("body:" + name, "return 1" if name == "f" else "return f(1)")
        q.set_input("calls:" + name, calls)
        q.set_input("inlines:" + name, [])
    q.set_input("toolchain:llvm", "llvm@pinned")
    q.set_input("toolchain:wasm", "wasm@pinned")
    return q


class IncrementalQueryTests(unittest.TestCase):
    def test_noop_and_identical_input_are_fully_green(self):
        q = demo()
        first = q.result("link", "llvm").fingerprint
        counts = q.computations.copy()
        self.assertFalse(q.set_input("body:f", "return 1"))
        self.assertEqual(q.result("link", "llvm").fingerprint, first)
        self.assertEqual(q.computations, counts)

    def test_body_edit_does_not_retypecheck_noninlined_callers(self):
        q = demo()
        q.result("link", "llvm")
        typed_g = q.result("typed", "g").fingerprint
        old = q.computations.copy()
        q.set_input("body:f", "return 3")
        q.result("link", "llvm")
        self.assertEqual(q.result("typed", "g").fingerprint, typed_g)
        self.assertEqual(q.computations[("typed", "g")], old[("typed", "g")])
        self.assertEqual(q.computations[("object", "llvm\0g")], old[("object", "llvm\0g")])
        self.assertGreater(q.computations[("object", "llvm\0f")], old[("object", "llvm\0f")])
        self.assertGreater(q.computations[("link", "llvm")], old[("link", "llvm")])

    def test_signature_edit_invalidates_typed_dependents(self):
        q = demo()
        q.result("link", "llvm")
        old = q.computations.copy()
        q.set_input("signature:f", "fn(int) -> string")
        q.result("link", "llvm")
        self.assertGreater(q.computations[("interface", "f")], old[("interface", "f")])
        self.assertGreater(q.computations[("typed", "g")], old[("typed", "g")])
        self.assertGreater(q.computations[("object", "llvm\0g")], old[("object", "llvm\0g")])

    def test_inlining_invalidates_codegen_but_not_caller_type(self):
        q = demo()
        q.set_input("inlines:g", ["f"])
        q.result("link", "llvm")
        old = q.computations.copy()
        q.set_input("body:f", "return 5")
        q.result("link", "llvm")
        self.assertEqual(q.computations[("typed", "g")], old[("typed", "g")])
        self.assertGreater(q.computations[("object", "llvm\0g")], old[("object", "llvm\0g")])

    def test_transitive_inlining_invalidates_outer_codegen_only(self):
        q = demo()
        q.set_input("registry", ["f", "g", "h"])
        q.set_input("signature:h", "fn(int) -> int")
        q.set_input("effects:h", ["pure"])
        q.set_input("body:h", "return g(1)")
        q.set_input("calls:h", ["g"])
        q.set_input("inlines:h", ["g"])
        q.set_input("inlines:g", ["f"])
        q.result("link", "llvm")
        old = q.computations.copy()
        old_object = q.result("object", "llvm\0h").fingerprint
        q.set_input("body:f", "return 9")
        q.result("link", "llvm")
        self.assertNotEqual(q.result("object", "llvm\0h").fingerprint, old_object)
        self.assertGreater(q.computations[("object", "llvm\0h")], old[("object", "llvm\0h")])
        self.assertEqual(q.computations[("typed", "h")], old[("typed", "h")])
        self.assertEqual(q.computations[("typed", "g")], old[("typed", "g")])

    def test_inline_cycle_fails_closed_and_recovers(self):
        q = demo()
        q.set_input("inlines:g", ["f"])
        q.result("link", "llvm")
        q.set_input("inlines:f", ["g"])
        with self.assertRaises(QueryCycleError):
            q.result("link", "llvm")
        q.set_input("inlines:f", [])
        self.assertEqual(q.result("link", "llvm").value["target"], "llvm")

    def test_nested_inline_edge_removal_updates_dependencies(self):
        q = demo()
        q.set_input("registry", ["f", "g", "h"])
        q.set_input("signature:h", "fn(int) -> int")
        q.set_input("effects:h", ["pure"])
        q.set_input("body:h", "return g(1)")
        q.set_input("calls:h", ["g"])
        q.set_input("inlines:h", ["g"])
        q.set_input("inlines:g", ["f"])
        q.result("object", "llvm\0h")
        q.set_input("inlines:g", [])
        removed = q.result("object", "llvm\0h").fingerprint
        count = q.computations[("object", "llvm\0h")]
        q.set_input("body:f", "return 7")
        self.assertEqual(q.result("object", "llvm\0h").fingerprint, removed)
        self.assertEqual(q.computations[("object", "llvm\0h")], count)

    def test_negative_resolution_dependency_recovers_when_symbol_appears(self):
        q = demo()
        q.set_input("calls:g", ["later"])
        first = q.result("typed", "g")
        self.assertFalse(first.value["valid"])
        q.set_input("registry", ["f", "g", "later"])
        q.set_input("signature:later", "fn() -> int")
        q.set_input("effects:later", [])
        q.set_input("body:later", "return 6")
        q.set_input("calls:later", [])
        q.set_input("inlines:later", [])
        second = q.result("typed", "g")
        self.assertTrue(second.value["valid"])
        self.assertNotEqual(first.fingerprint, second.fingerprint)

    def test_target_specific_changes_reuse_target_neutral_analysis(self):
        q = demo()
        q.result("link", "llvm")
        q.result("link", "wasm")
        old = q.computations.copy()
        q.set_input("toolchain:wasm", "wasm@new")
        q.result("link", "wasm")
        q.result("link", "llvm")
        self.assertEqual(q.computations[("typed", "f")], old[("typed", "f")])
        self.assertEqual(q.computations[("typed", "g")], old[("typed", "g")])
        self.assertEqual(q.computations[("object", "llvm\0f")], old[("object", "llvm\0f")])
        self.assertGreater(q.computations[("object", "wasm\0f")], old[("object", "wasm\0f")])

    def test_revision_fast_path_and_negative_input_deletion(self):
        q = demo()
        first = q.result("link", "llvm")
        counts = q.validations.copy()
        for _ in range(50):
            self.assertEqual(q.result("link", "llvm"), first)
        self.assertEqual(q.validations, counts)
        self.assertFalse(q.remove_input("absent"))
        self.assertEqual(q.result("link", "llvm"), first)
        self.assertEqual(q.validations, counts)
        self.assertTrue(q.remove_input("signature:f"))
        with self.assertRaises(ValueError):
            q.result("link", "llvm")
        self.assertFalse(q.result("typed", "g").value["valid"])
        q.set_input("signature:f", "fn(int) -> int")
        self.assertEqual(q.result("link", "llvm"), first)

    def test_shared_inline_dag_compact_and_once_per_revision(self):
        q = QueryEngine()
        names = [f"f{i}" for i in range(36)]
        q.set_input("registry", names)
        q.set_input("toolchain:llvm", "llvm@pinned")
        for i, name in enumerate(names):
            deps = names[max(0, i-2):i]
            for kind, val in (("signature", "fn() -> int"), ("effects", []),
                              ("body", str(i)), ("calls", deps), ("inlines", deps)):
                q.set_input(kind + ":" + name, val)
        old = q.result("link", "llvm")
        self.assertLess(len(json.dumps(old.value)), 4000)
        self.assertLessEqual(max(q.validations.values()), 1)
        q.set_input("body:f0", "changed")
        before = q.validations.copy()
        new = q.result("link", "llvm")
        self.assertNotEqual(old.fingerprint, new.fingerprint)
        self.assertLessEqual(max((q.validations - before).values()), 1)
        for name in names:
            self.assertLess(len(json.dumps(q.result("inline", name).value)), 2000)
        self.assertEqual(q.result("link", "llvm"), new)

    def test_random_edits_match_fresh_reference(self):
        rng = random.Random(377)
        q = demo()
        facts = dict(q._inputs)  # fixture snapshot only, not cache injection
        keys = ["body:f", "body:g", "signature:f", "effects:f", "inlines:g",
                "toolchain:llvm", "toolchain:wasm"]
        values = [["return 1", "return 2"], ["return f(1)", "return f(2)"],
                  ["fn(int) -> int", "fn(int) -> string"], [[], ["pure"]],
                  [[], ["f"]], ["llvm@pinned", "llvm@new"], ["wasm@pinned", "wasm@new"]]
        for _ in range(128):
            i = rng.randrange(len(keys))
            key, val = keys[i], rng.choice(values[i])
            q.set_input(key, val)
            facts[key] = val
            cold = QueryEngine()
            for k, v in facts.items():
                cold.set_input(k, v)
            for target in ("llvm", "wasm"):
                self.assertEqual(q.result("link", target), cold.result("link", target))

    def test_reverse_closure_excludes_unrelated_target(self):
        q = demo()
        q.result("link", "llvm")
        q.result("link", "wasm")
        before = q.validations.copy()
        q.set_input("toolchain:wasm", "wasm@different")
        q.result("link", "llvm")
        self.assertEqual(q.validations, before)
        q.result("link", "wasm")
        self.assertEqual(q.validations[("typed", "f")], before[("typed", "f")])
        self.assertGreater(q.validations[("object", "wasm\0f")], before[("object", "wasm\0f")])

    def test_removed_invalid_inline_edge_does_not_poison_current_query(self):
        q = demo()
        q.set_input("inlines:g", ["f"])
        q.result("object", "llvm\0g")
        q.remove_input("body:f")
        q.set_input("inlines:g", [])
        # Ordinary call depends on f's signature, not its missing body.
        result = q.result("object", "llvm\0g")
        self.assertEqual(result.value["inlines"], [])
        before = q.validations.copy()
        q.set_input("body:f", "return 88")
        self.assertEqual(q.result("object", "llvm\0g"), result)
        self.assertEqual(q.validations, before)

    def test_failed_recompute_preserves_old_reverse_edges(self):
        q = demo()
        q.set_input("inlines:g", ["f"])
        q.result("object", "llvm\0g")
        q.remove_input("body:f")
        with self.assertRaises(ValueError):
            q.result("object", "llvm\0g")
        q.set_input("body:f", "return 99")
        result = q.result("object", "llvm\0g")
        q.set_input("body:f", "return 100")
        self.assertNotEqual(q.result("object", "llvm\0g"), result)
    def test_revision_validation_once_and_noop(self):
        q = demo()
        q.result("link", "llvm")
        before = q.validations.copy()
        q.result("link", "llvm")
        self.assertEqual(q.validations, before)
        q.set_input("body:f", "return 9")
        q.result("link", "llvm")
        self.assertTrue(all(n - before[k] <= 1 for k, n in q.validations.items()))
        before = q.validations.copy()
        q.result("link", "llvm")
        self.assertEqual(q.validations, before)

    def test_compact_diamond_expansion_and_cold_equivalence(self):
        def build():
            q = demo()
            names = ["f", "g"] + ["layer" + str(i) for i in range(22)]
            q.set_input("registry", names)
            for i, name in enumerate(names[2:], 2):
                q.set_input("signature:" + name, "fn(int) -> int")
                q.set_input("effects:" + name, ["pure"])
                q.set_input("body:" + name, "return 0")
                q.set_input("calls:" + name, names[i-2:i])
                q.set_input("inlines:" + name, names[i-2:i])
            return q
        q = build()
        first = q.result("link", "llvm")
        self.assertLess(len(json.dumps(first.value)), 3000)
        self.assertTrue(all(n == 1 for n in q.validations.values()))
        q.set_input("body:f", "return 77")
        warm = q.result("link", "llvm")
        cold = build()
        cold.set_input("body:f", "return 77")
        self.assertNotEqual(first.fingerprint, warm.fingerprint)
        self.assertEqual(warm, cold.result("link", "llvm"))

    def test_deleted_fact_invalidates_and_recovers(self):
        q = demo()
        original = q.result("link", "llvm")
        self.assertTrue(q.remove_input("signature:f"))
        self.assertFalse(q.remove_input("signature:f"))
        with self.assertRaises(ValueError):
            q.result("link", "llvm")
        q.set_input("signature:f", "fn(int) -> int")
        self.assertEqual(q.result("link", "llvm").fingerprint, original.fingerprint)

    def test_untrusted_nonfinite_or_unserializable_inputs_rejected(self):
        q = demo()
        with self.assertRaises(ValueError):
            q.set_input("bad", math.nan)
        with self.assertRaises(TypeError):
            q.set_input("bad", object())


    def test_selective_validation_skips_disconnected_query_cone(self):
        q = demo()
        q.set_input("calls:g", [])
        q.result("link", "llvm")
        before = q.validations.copy()
        q.set_input("body:f", "return 23")
        q.result("link", "llvm")
        for kind, symbol in (("typed", "g"), ("mir", "g"), ("object", "llvm\0g")):
            self.assertEqual(q.validations[(kind, symbol)], before[(kind, symbol)])
        cold = demo()
        cold.set_input("calls:g", [])
        cold.set_input("body:f", "return 23")
        self.assertEqual(q.result("link", "llvm"), cold.result("link", "llvm"))

    def test_reverse_edges_replace_on_success_and_failure_recovers(self):
        q = demo()
        q.set_input("inlines:g", ["f"])
        q.result("link", "llvm")
        q.set_input("inlines:g", [])
        q.result("link", "llvm")
        before = q.validations.copy()
        q.set_input("body:f", "return 19")
        q.result("link", "llvm")
        self.assertEqual(q.validations[("object", "llvm\0g")],
                         before[("object", "llvm\0g")])
        q.remove_input("signature:f")
        with self.assertRaises(ValueError):
            q.result("link", "llvm")
        q.set_input("signature:f", "fn(int) -> int")
        cold = demo()
        cold.set_input("body:f", "return 19")
        self.assertEqual(q.result("link", "llvm"), cold.result("link", "llvm"))

    def test_multiple_unobserved_edits_invalidate_all_old_parents(self):
        q = demo()
        q.result("link", "llvm")
        q.result("link", "wasm")
        q.set_input("body:f", "return 20")
        q.set_input("body:g", "return 21")
        q.set_input("toolchain:wasm", "wasm@updated")
        cold = demo()
        cold.set_input("body:f", "return 20")
        cold.set_input("body:g", "return 21")
        cold.set_input("toolchain:wasm", "wasm@updated")
        for target in ("llvm", "wasm"):
            self.assertEqual(q.result("link", target), cold.result("link", target))


    def test_empty_link_requires_target_toolchain(self):
        q = QueryEngine()
        q.set_input("registry", [])
        with self.assertRaises(ValueError):
            q.result("link", "llvm")
        q.set_input("toolchain:llvm", "llvm@pinned")
        self.assertEqual(q.result("link", "llvm").value["toolchain"], "llvm@pinned")
        q.remove_input("toolchain:llvm")
        with self.assertRaises(ValueError):
            q.result("link", "llvm")

    def test_empty_link_tracks_toolchain_changes_and_target_isolation(self):
        q = QueryEngine()
        q.set_input("registry", [])
        q.set_input("toolchain:llvm", "llvm@1")
        q.set_input("toolchain:wasm", "wasm@1")
        old = q.result("link", "llvm")
        wasm = q.result("link", "wasm")
        counts = q.validations.copy()
        q.set_input("toolchain:llvm", "llvm@2")
        new = q.result("link", "llvm")
        self.assertNotEqual(old.fingerprint, new.fingerprint)
        self.assertIn(("input", "toolchain:llvm"), dict(new.dependencies))
        self.assertEqual(q.result("link", "wasm"), wasm)
        self.assertEqual(q.validations[("link", "wasm")], counts[("link", "wasm")])
        cold = QueryEngine()
        cold.set_input("registry", [])
        cold.set_input("toolchain:llvm", "llvm@2")
        self.assertEqual(new, cold.result("link", "llvm"))

    def test_empty_link_failed_revision_keeps_evidence(self):
        q = QueryEngine()
        q.set_input("registry", [])
        q.set_input("toolchain:llvm", "llvm@1")
        old = q.result("link", "llvm")
        manifest = q.dependency_manifest()
        with self.assertRaises(ValueError):
            q.build_revision({}, ("toolchain:llvm",), (("link", "llvm"),))
        self.assertEqual(q.dependency_manifest(), manifest)
        self.assertEqual(q.result("link", "llvm"), old)


    def test_toolchain_bound_link_uses_v5_fingerprint_namespace(self):
        current = QueryEngine()
        legacy_label = QueryEngine("incremental-demo-v4")
        self.assertEqual(current.schema_version, "incremental-demo-v5")
        for q in (current, legacy_label):
            q.set_input("registry", [])
            q.set_input("toolchain:llvm", "llvm@1")
        new = current.result("link", "llvm")
        old_namespace = legacy_label.result("link", "llvm")
        self.assertEqual(new.value, old_namespace.value)
        self.assertNotEqual(new.fingerprint, old_namespace.fingerprint)
        self.assertEqual(json.loads(current.dependency_manifest())["schema"],
                         "incremental-demo-v5")

if __name__ == "__main__":
    unittest.main()
