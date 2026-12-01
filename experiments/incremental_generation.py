"""Structured context and atomic authenticated reference generations.

Trusted local SQLite and trusted compiler caller only. A MAC binds the
generation, snapshot and evidence; an independent expected-generation witness
is necessary to detect rollback to a previously authentic database.
Not a production compiler cache or semantic refinement proof.
"""
from dataclasses import dataclass
import hashlib
import hmac
import json
import re
import struct
from .incremental_evidence_store import (
    MAX_BYTES, MAX_GENERATION, RevisionConflict, _Connection, validate_manifest,
)
from .incremental_snapshot import LIMIT, encode_snapshot, restore_snapshot
from .incremental_query import QueryEngine

_HEX = re.compile(r"[0-9a-f]{64}")
_DOMAIN = b"atto-reference-generation-v1\0"


def _label(s):
    if type(s) is not str or not s or any(ord(c)<32 or ord(c)==127 for c in s):
        raise ValueError("Invalid context label")
    try:
        b = s.encode("utf-8", "strict")
    except UnicodeError as exc:
        raise ValueError("Invalid context Unicode") from exc
    if len(b) > 512:
        raise ValueError("Context label exceeds byte bound")
    return s


def _digest(s):
    if type(s) is not str or not _HEX.fullmatch(s):
        raise ValueError("Expected canonical SHA-256 fingerprint")
    return s


@dataclass(frozen=True)
class BuildContext:
    owner: str
    package_instance: str
    schema: str
    installation: str
    toolchain: str
    target: str
    profile: str
    resolver: str

    def canonical(self):
        labels = [_label(x) for x in (self.owner, self.package_instance, self.schema, self.target)]
        hashes = [_digest(x) for x in (self.installation, self.toolchain, self.profile, self.resolver)]
        return json.dumps(["atto-build-context-v1", *labels, *hashes],
                          ensure_ascii=True, separators=(",", ":")).encode("ascii")

    def identity(self):
        return "atto-build-context-v1:" + hashlib.sha256(self.canonical()).hexdigest()


def _revision(n):
    if type(n) is not int or not 0 <= n <= MAX_GENERATION:
        raise ValueError("Invalid generation")
    return n


class GenerationStore:
    def __init__(self, path, *, secret, context):
        if type(secret) is not bytes or len(secret) < 32 or type(context) is not BuildContext:
            raise ValueError("Invalid generation authority")
        self.path = path
        self._secret = secret
        self.context = context
        self._context = context.identity()
        with _Connection(path) as db:
            db.execute("""CREATE TABLE IF NOT EXISTS generation (
              slot INTEGER PRIMARY KEY CHECK(slot=1),
              revision INTEGER NOT NULL CHECK(revision>0),
              context TEXT NOT NULL, snapshot BLOB NOT NULL,
              evidence BLOB NOT NULL, tag BLOB NOT NULL)""")

    def _tag(self, revision, snapshot, evidence):
        payload = (_DOMAIN + struct.pack(">Q", revision) +
                   self._context.encode("ascii") + b"\0" +
                   struct.pack(">Q", len(snapshot)) + snapshot +
                   struct.pack(">Q", len(evidence)) + evidence)
        return hmac.digest(self._secret, payload, "sha256")

    def _read(self, db):
        row = db.execute("SELECT revision,context,length(snapshot),length(evidence),length(tag) FROM generation WHERE slot=1").fetchone()
        if row is None:
            return 0, None, None
        revision, context, s, e, t = row
        if (_revision(revision) == 0 or context != self._context or
                type(s) is not int or not 32 < s <= LIMIT+32 or
                type(e) is not int or not 0 < e <= MAX_BYTES or t != 32):
            raise ValueError("Invalid stored generation")
        snapshot, evidence, tag = db.execute("SELECT snapshot,evidence,tag FROM generation WHERE slot=1").fetchone()
        if (type(snapshot) is not bytes or type(evidence) is not bytes or
                type(tag) is not bytes or not hmac.compare_digest(tag,self._tag(revision,snapshot,evidence))):
            raise ValueError("Generation authentication failed")
        validate_manifest(evidence, self.context.schema)
        return revision, snapshot, evidence

    def _facts(self, facts):
        if (type(facts) is not dict or
                facts.get("toolchain:" + self.context.target) != self.context.toolchain):
            raise ValueError("Current target toolchain does not match context")

    def publish(self, expected, engine, roots):
        """Evaluate every required root on a detached candidate before publishing.

        Caller chooses the required roots and supplies independently checked
        facts; a successful reference query is not a compiler proof.
        """
        _revision(expected)
        if type(engine) is not QueryEngine or engine.schema_version != self.context.schema or engine._active:
            raise ValueError("Invalid reference engine")
        if type(roots) is not tuple or not roots or any(type(r) is not tuple or len(r)!=2 or r[0]!="link" or r[1]!=self.context.target for r in roots):
            raise ValueError("Required link root must match context target")
        self._facts(engine._inputs)
        # Restore our own authenticated snapshot to stage a detached candidate.
        seed = encode_snapshot(engine, secret=self._secret, context=self._context)
        candidate = restore_snapshot(seed,secret=self._secret,context=self._context,
                    current_inputs=engine._inputs,schema_version=self.context.schema)
        candidate.build_revision({},(),roots)
        snapshot = encode_snapshot(candidate,secret=self._secret,context=self._context)
        evidence = candidate.dependency_manifest()
        validate_manifest(evidence,self.context.schema)
        with _Connection(self.path) as db:
            db.execute("BEGIN IMMEDIATE")
            revision, old_s, old_e = self._read(db)
            if revision != expected:
                raise RevisionConflict("Stale generation writer")
            if old_s == snapshot and old_e == evidence:
                return revision
            if revision == MAX_GENERATION:
                raise OverflowError("Generation exhausted")
            revision += 1
            db.execute("INSERT INTO generation VALUES(1,?,?,?,?,?) "
                       "ON CONFLICT(slot) DO UPDATE SET revision=excluded.revision,context=excluded.context,"
                       "snapshot=excluded.snapshot,evidence=excluded.evidence,tag=excluded.tag",
                       (revision,self._context,snapshot,evidence,self._tag(revision,snapshot,evidence)))
            return revision

    def load(self, *, current_inputs, expected):
        """Require caller's independent exact generation witness.

        Reconstruct prior evidence from the authenticated snapshot before
        applying current facts. An absent or older generation is not a hit.
        """
        _revision(expected)
        self._facts(current_inputs)
        with _Connection(self.path) as db:
            db.execute("BEGIN")
            revision,snapshot,evidence=self._read(db)
        if revision != expected:
            raise RevisionConflict("Generation witness mismatch")
        if revision == 0:
            return None
        old = json.loads(snapshot[32:])["inputs"]
        self._facts(old)
        previous = restore_snapshot(snapshot,secret=self._secret,context=self._context,
                                    current_inputs=old,schema_version=self.context.schema)
        if previous.dependency_manifest() != evidence:
            raise ValueError("Snapshot/evidence mismatch")
        return restore_snapshot(snapshot,secret=self._secret,context=self._context,
                                current_inputs=current_inputs,schema_version=self.context.schema)
