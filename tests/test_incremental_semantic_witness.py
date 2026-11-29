import unittest
from experiments.incremental_snapshot import encode_snapshot, restore_snapshot
from test_incremental_query import demo

POLICY={"verifier":"reference-model-only","ownership":"affine-v1","allocation":"actor-arena-v1","cleanup":"drop-v1"}
AUTH=dict(secret=b"w"*32,context="reference-v4/witness-test")


def proof(q,name):
    return {"typed":q.result("typed",name).fingerprint,
            "policy":q.result("input","verification-policy").fingerprint,
            "ownership":"verified","allocation":"verified","cleanup":"verified","effects":"verified"}


class SemanticWitnessTests(unittest.TestCase):
    def test_missing_partial_or_stale_witness_fails_closed(self):
        q=demo()
        with self.assertRaises(ValueError):
            q.result("checked","g")
        q.set_input("verification-policy",POLICY)
        for field in ("ownership","allocation","cleanup","effects"):
            p=proof(q,"g")
            p[field]="unknown"
            q.set_input("proof:g",p)
            with self.assertRaises(ValueError):
                q.result("checked","g")
        q.set_input("proof:g",proof(q,"g"))
        first=q.result("checked","g")
        q.set_input("body:g","return f(9)")
        with self.assertRaises(ValueError):
            q.result("checked","g")
        q.set_input("proof:g",proof(q,"g"))
        self.assertNotEqual(q.result("checked","g"),first)

    def test_effect_and_policy_edits_invalidate_but_body_only_callee_edit_does_not(self):
        q=demo()
        q.set_input("verification-policy",POLICY)
        q.set_input("proof:g",proof(q,"g"))
        first=q.result("checked","g")
        counts=q.validations.copy()
        q.set_input("body:f","return 9")
        self.assertEqual(q.result("checked","g"),first)
        self.assertEqual(q.validations,counts)
        q.set_input("effects:f",["suspends"])
        with self.assertRaises(ValueError):
            q.result("checked","g")
        q.set_input("proof:g",proof(q,"g"))
        second=q.result("checked","g")
        self.assertNotEqual(second,first)
        q.set_input("verification-policy",{**POLICY,"cleanup":"drop-v2"})
        with self.assertRaises(ValueError):
            q.result("checked","g")
        q.set_input("proof:g",proof(q,"g"))
        self.assertNotEqual(q.result("checked","g"),second)

    def test_persisted_checked_receipt_rejects_current_changed_facts(self):
        q=demo()
        q.set_input("verification-policy",POLICY)
        q.set_input("proof:g",proof(q,"g"))
        first=q.result("checked","g")
        data=encode_snapshot(q,**AUTH)
        facts=dict(q._inputs)
        warm=restore_snapshot(data,current_inputs=facts,**AUTH)
        self.assertEqual(warm.result("checked","g"),first)
        self.assertFalse(warm.validations)
        facts["effects:f"]=["suspends"]
        warm=restore_snapshot(data,current_inputs=facts,**AUTH)
        with self.assertRaises(ValueError):
            warm.result("checked","g")
        warm.set_input("proof:g",proof(warm,"g"))
        self.assertNotEqual(warm.result("checked","g"),first)
