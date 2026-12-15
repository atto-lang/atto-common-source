"""Trusted-host experimental durable dependency evidence, NOT cache admission.

SQLite provides transaction isolation and recovery for an owner-controlled local
database. Evidence never restores a QueryEngine or authorizes code/semantic reuse.
No hostile filesystem, malicious database writer, or network FS guarantee.
"""
from hashlib import sha256
import json
import re
import sqlite3

MAX_BYTES = 8 * 1024 * 1024
MAX_RECORDS = 100_000
MAX_EDGES = 300_000
MAX_GENERATION = (1 << 63) - 1
HEX = re.compile(r"[0-9a-f]{64}")
FORMAT = "atto-incremental-reference-evidence-v1"


class RevisionConflict(RuntimeError):
    pass


def _pairs(pairs):
    result = {}
    for key, value in pairs:
        if key in result:
            raise ValueError("Duplicate JSON field")
        result[key] = value
    return result


def _reject_constant(value):
    raise ValueError("Noncanonical JSON constant")


def _key(value):
    if (type(value) is not list or len(value) != 2 or
            any(type(p) is not str or not p or len(p) > 4096 for p in value)):
        raise ValueError("Invalid query identity")
    return tuple(value)


def _fingerprint(value):
    if type(value) is not str or HEX.fullmatch(value) is None:
        raise ValueError("Invalid fingerprint")
    return value


def validate_manifest(data, schema):
    """Check canonical format, exact edges, closure and acyclicity.

    Structural validity is not semantic truth or compiler provenance.
    """
    if type(schema) is not str or not schema or len(schema) > 256:
        raise ValueError("Invalid expected schema")
    if type(data) is not bytes or not data or len(data) > MAX_BYTES:
        raise ValueError("Invalid manifest size")
    try:
        doc = json.loads(data.decode("ascii"), object_pairs_hook=_pairs,
                         parse_constant=_reject_constant)
    except (UnicodeError, RecursionError) as exc:
        raise ValueError("Invalid manifest JSON") from exc
    if (type(doc) is not dict or set(doc) != {"format", "schema", "records"}
            or doc["format"] != FORMAT or doc["schema"] != schema
            or type(doc["records"]) is not list
            or len(doc["records"]) > MAX_RECORDS):
        raise ValueError("Invalid manifest envelope")
    if json.dumps(doc, sort_keys=True, ensure_ascii=True,
                  separators=(",", ":")).encode("ascii") != data:
        raise ValueError("Noncanonical manifest")
    records = {}
    last = None
    count = 0
    for record in doc["records"]:
        if type(record) is not dict or set(record) != {"key", "fingerprint", "dependencies"}:
            raise ValueError("Invalid record")
        key = _key(record["key"])
        if last is not None and key <= last:
            raise ValueError("Unsorted or duplicate query")
        last = key
        fp = _fingerprint(record["fingerprint"])
        deps = record["dependencies"]
        if type(deps) is not list:
            raise ValueError("Invalid dependency list")
        count += len(deps)
        if count > MAX_EDGES:
            raise ValueError("Too many dependencies")
        edges = {}
        previous = None
        for edge in deps:
            if type(edge) is not list or len(edge) != 2:
                raise ValueError("Invalid dependency")
            dep = _key(edge[0])
            if previous is not None and dep <= previous:
                raise ValueError("Unsorted or duplicate dependency")
            previous = dep
            edges[dep] = _fingerprint(edge[1])
        records[key] = (fp, edges)
    reverse = {}
    pending = {}
    for key, (_, edges) in records.items():
        pending[key] = len(edges)
        for dep, fp in edges.items():
            if dep not in records or records[dep][0] != fp:
                raise ValueError("Missing or inconsistent dependency")
            reverse.setdefault(dep, []).append(key)
    ready = [key for key, degree in pending.items() if degree == 0]
    visited = 0
    while ready:
        key = ready.pop()
        visited += 1
        for parent in reverse.get(key, ()):
            pending[parent] -= 1
            if pending[parent] == 0:
                ready.append(parent)
    if visited != len(records):
        raise ValueError("Cyclic dependency evidence")
    return len(records)


class EvidenceStore:
    """One committed generation per trusted local database.

    Revision zero denotes absence. Compare-and-swap prevents a stale writer
    from overwriting a newer revision. The digest detects accidental damage;
    it is not a signature and does not protect against a malicious DB writer.
    """
    def __init__(self, path, schema):
        if type(schema) is not str or not schema or len(schema) > 256:
            raise ValueError("Invalid schema")
        self.path = path
        self.schema = schema
        with self._connect() as db:
            db.execute("""CREATE TABLE IF NOT EXISTS evidence (
                slot INTEGER PRIMARY KEY CHECK(slot = 1),
                revision INTEGER NOT NULL CHECK(revision > 0),
                schema TEXT NOT NULL, digest TEXT NOT NULL,
                manifest BLOB NOT NULL)""")

    def _connect(self):
        # Connection is explicitly closed by the wrapper, even on exceptions.
        return _Connection(self.path)

    def _read(self, db):
        row = db.execute("SELECT revision, schema, digest, length(manifest) "
                         "FROM evidence WHERE slot=1").fetchone()
        if row is None:
            return 0, None
        revision, schema, digest, length = row
        if (type(revision) is not int or not 0 < revision <= MAX_GENERATION
                or schema != self.schema or type(length) is not int
                or not 0 < length <= MAX_BYTES):
            raise ValueError("Invalid stored generation")
        data, = db.execute("SELECT manifest FROM evidence WHERE slot=1").fetchone()
        if type(data) is not bytes or sha256(data).hexdigest() != digest:
            raise ValueError("Stored manifest digest mismatch")
        validate_manifest(data, self.schema)
        return revision, data

    def load(self):
        with self._connect() as db:
            db.execute("BEGIN")
            return self._read(db)

    def publish(self, expected, data):
        if type(expected) is not int or not 0 <= expected <= MAX_GENERATION:
            raise ValueError("Invalid expected revision")
        validate_manifest(data, self.schema)
        with self._connect() as db:
            db.execute("BEGIN IMMEDIATE")
            revision, previous = self._read(db)
            if revision != expected:
                raise RevisionConflict("Stale evidence writer")
            if previous == data:
                return revision
            if revision == MAX_GENERATION:
                raise OverflowError("Evidence revision exhausted")
            db.execute("INSERT INTO evidence VALUES(1,?,?,?,?) "
                       "ON CONFLICT(slot) DO UPDATE SET revision=excluded.revision,"
                       "schema=excluded.schema,digest=excluded.digest,manifest=excluded.manifest",
                       (revision + 1, self.schema, sha256(data).hexdigest(), data))
            return revision + 1


class _Connection:
    def __init__(self, path):
        self.path = path

    def __enter__(self):
        self.db = sqlite3.connect(self.path, timeout=5, isolation_level=None)
        try:
            self.db.execute("PRAGMA synchronous=FULL")
        except BaseException:
            self.db.close()
            raise
        return self.db

    def __exit__(self, typ, value, traceback):
        try:
            if typ is None:
                self.db.commit()
            else:
                self.db.rollback()
        finally:
            self.db.close()
