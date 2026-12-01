import sqlite3
import subprocess
import sys
import unittest
from dataclasses import replace
from pathlib import Path
from tempfile import TemporaryDirectory
from experiments.incremental_generation import BuildContext, GenerationStore
from experiments.incremental_evidence_store import RevisionConflict
from experiments.incremental_query import QueryEngine
from experiments.incremental_decl_id import DeclId
from experiments.incremental_qualified_facts import fact_inventory, query_identity

KEY = b"test-fixture-only" * 3
CTX = BuildContext("owner", "workspace:a", QueryEngine().schema_version,
                   "1"*64, "2"*64, "llvm", "3"*64, "4"*64)
ROOTS = (("link", "llvm"),)
DECL = DeclId("workspace:a", "namespace", "demo", (), "function", "f")


def facts(body="return 42"):
    return fact_inventory([(DECL, "fn()->int", [], body, (), ())],
                          {"llvm": CTX.toolchain})


def engine(body="return 42"):
    q = QueryEngine()
    q.apply_inputs(facts(body))
    return q


class GenerationTests(unittest.TestCase):
    def setUp(self):
        self.tmp = TemporaryDirectory()
        self.addCleanup(self.tmp.cleanup)
        self.path = Path(self.tmp.name)/"generation.sqlite"
        self.store = GenerationStore(self.path,secret=KEY,context=CTX)

    def test_context_field_separation(self):
        for field, value in [("owner","other"),("package_instance","pin:b"),
                             ("schema","other"),("installation","a"*64),
                             ("toolchain","b"*64),("target","wasm"),
                             ("profile","c"*64),("resolver","d"*64)]:
            other = replace(CTX, **{field:value})
            self.assertNotEqual(CTX.canonical(),other.canonical())
            self.assertNotEqual(CTX.identity(),other.identity())
        for bad in (replace(CTX,owner=""),replace(CTX,target="\0"),
                    replace(CTX,installation="A"*64),replace(CTX,owner="\ud800")):
            with self.assertRaises(ValueError):
                bad.identity()

    def test_restart_idempotence_and_isolated_edit(self):
        q = engine()
        self.assertIsNone(self.store.load(current_inputs=facts(),expected=0))
        self.assertEqual(self.store.publish(0,q,ROOTS),1)
        self.assertFalse(q.computations)
        reopened = GenerationStore(self.path,secret=KEY,context=CTX)
        warm = reopened.load(current_inputs=facts(),expected=1)
        cold = engine()
        self.assertEqual(warm.result(*ROOTS[0]),cold.result(*ROOTS[0]))
        self.assertFalse(warm.computations)
        self.assertFalse(warm.validations)
        self.assertEqual(reopened.publish(1,warm,ROOTS),1)
        edited = reopened.load(current_inputs=facts("return 43"),expected=1)
        self.assertEqual(edited.result(*ROOTS[0]),engine("return 43").result(*ROOTS[0]))
        self.assertEqual(edited.computations[("typed",query_identity(DECL))],1)
        self.assertEqual(reopened.publish(1,edited,ROOTS),2)
        with self.assertRaises(RevisionConflict):
            reopened.publish(1,q,ROOTS)

    def test_failed_build_and_wrong_context_preserve_generation(self):
        self.store.publish(0,engine(),ROOTS)
        q = engine()
        q.remove_input("signature:"+query_identity(DECL))
        with self.assertRaises(ValueError):
            self.store.publish(1,q,ROOTS)
        with self.assertRaises(ValueError):
            self.store.publish(1,engine(),(("link","wasm"),))
        changed = facts()
        changed["toolchain:llvm"] = "5"*64
        with self.assertRaises(ValueError):
            self.store.load(current_inputs=changed,expected=1)
        for context, key in [(replace(CTX,owner="other"),KEY),(CTX,b"x"*32)]:
            other = GenerationStore(self.path,secret=key,context=context)
            with self.assertRaises(ValueError):
                other.load(current_inputs=facts(),expected=1)
        self.assertIsNotNone(self.store.load(current_inputs=facts(),expected=1))

    def test_rollback_requires_independent_witness(self):
        self.store.publish(0,engine(),ROOTS)
        with sqlite3.connect(self.path) as db:
            old = db.execute("SELECT * FROM generation").fetchone()
        self.store.publish(1,engine("return 43"),ROOTS)
        with sqlite3.connect(self.path) as db:
            db.execute("DELETE FROM generation")
            db.execute("INSERT INTO generation VALUES(?,?,?,?,?,?)",old)
        with self.assertRaises(RevisionConflict):
            self.store.load(current_inputs=facts(),expected=2)
        self.assertIsNotNone(self.store.load(current_inputs=facts(),expected=1))

    def test_generation_tag_detects_mixed_payload_or_revision(self):
        self.store.publish(0,engine(),ROOTS)
        with sqlite3.connect(self.path) as db:
            db.execute("UPDATE generation SET revision=2")
        with self.assertRaises(ValueError):
            self.store.load(current_inputs=facts(),expected=2)

    def test_process_exit_during_uncommitted_replacement(self):
        self.store.publish(0,engine(),ROOTS)
        code = """
import sqlite3,sys,os
db=sqlite3.connect(sys.argv[1],isolation_level=None)
db.execute('BEGIN IMMEDIATE')
db.execute("UPDATE generation SET revision=2,snapshot=X'00' WHERE slot=1")
os._exit(23)
"""
        child=subprocess.run([sys.executable,"-c",code,str(self.path)],timeout=15)
        self.assertEqual(child.returncode,23)
        self.assertIsNotNone(self.store.load(current_inputs=facts(),expected=1))
        self.assertEqual(self.store.publish(1,engine("return 43"),ROOTS),2)


    def test_competing_processes_only_one_expected_revision_wins(self):
        self.store.publish(0,engine(),ROOTS)
        code = """
import sys
from test_incremental_generation import CTX, KEY, ROOTS, engine
from experiments.incremental_generation import GenerationStore
from experiments.incremental_evidence_store import RevisionConflict
store=GenerationStore(sys.argv[1],secret=KEY,context=CTX)
try:
    result=store.publish(1,engine(sys.argv[2]),ROOTS)
    if result!=2: raise RuntimeError("unexpected generation")
except RevisionConflict:
    sys.exit(7)
"""
        import os
        env=dict(os.environ)
        env["PYTHONPATH"]=str(Path(__file__).resolve().parent.parent)+os.pathsep+str(Path(__file__).resolve().parent)
        children=[subprocess.Popen([sys.executable,"-c",code,str(self.path),body],env=env)
                  for body in ("return 43","return 44")]
        try:
            self.assertEqual(sorted(p.wait(timeout=15) for p in children),[0,7])
        finally:
            for p in children:
                if p.poll() is None:
                    p.kill()
                    p.wait()
        # A stale expected revision must not overwrite either winner.
        with self.assertRaises(RevisionConflict):
            self.store.publish(1,engine("return 45"),ROOTS)
        with sqlite3.connect(self.path) as db:
            rev, snapshot = db.execute("SELECT revision,snapshot FROM generation").fetchone()
        self.assertEqual(rev,2)
        import json
        recorded=json.loads(snapshot[32:])["inputs"]
        self.assertIn(recorded["body:"+query_identity(DECL)],("return 43","return 44"))
        restored=self.store.load(current_inputs=recorded,expected=2)
        self.assertFalse(restored.computations)
        self.assertEqual(restored.result(*ROOTS[0]),engine(recorded["body:"+query_identity(DECL)]).result(*ROOTS[0]))


if __name__ == "__main__":
    unittest.main()
