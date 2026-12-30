"""Trusted single-writer reference snapshot; not a compiler security boundary.

The caller supplies an independently reviewed context (installation, scope, schema)
and the complete current fact inventory. An HMAC authenticates old results, not
compiler correctness. No protection against a hostile signer or filesystem owner.
"""
from __future__ import annotations

import hmac
import json
import os
from hashlib import sha256
from pathlib import Path
import tempfile
from collections import deque
from .incremental_query import DEFAULT_SCHEMA_VERSION, QueryEngine, QueryResult, _MissingInput

LIMIT = 8 * 1024 * 1024
MAX_NODES = 8192
MAX_EDGES = 65536
KINDS = frozenset(("input", "lookup", "interface", "typed", "mir", "inline", "object", "link", "checked"))
DOMAIN = b"atto-reference-query-snapshot-v1\0"


def _canonical(value):
    return json.dumps(value, sort_keys=True, ensure_ascii=False,
                      separators=(",", ":"), allow_nan=False).encode("utf-8")


def _canonical_bounded(value, limit):
    """Bound aggregate retained UTF-8 bytes before appending each JSON token.

    The reference engine's per-value bounds remain separate. This does not
    claim a bound on the encoder's temporary allocation for a single token.
    """
    encoder = json.JSONEncoder(sort_keys=True, ensure_ascii=False,
                               separators=(',', ':'), allow_nan=False)
    payload = bytearray()
    for chunk in encoder.iterencode(value):
        encoded = chunk.encode('utf-8')
        if len(encoded) > limit - len(payload):
            raise ValueError('snapshot byte limit')
        payload.extend(encoded)
    return bytes(payload)


def _key(value):
    if (not isinstance(value, list) or len(value) != 2
            or type(value[0]) is not str or value[0] not in KINDS or type(value[1]) is not str
            or not value[1] or len(value[1]) > 4096):
        raise ValueError("invalid query identity")
    return tuple(value)


def _authority(secret, context):
    if type(secret) is not bytes or len(secret) < 32:
        raise ValueError("snapshot key must contain at least 32 bytes")
    if type(context) is not str or not context or len(context) > 4096:
        raise ValueError("invalid snapshot context")


def _tag(secret, payload):
    return hmac.digest(secret, DOMAIN + payload, "sha256")


def _unique(pairs):
    value = {}
    for k, v in pairs:
        if k in value:
            raise ValueError("duplicate snapshot key")
        value[k] = v
    return value


def _graph_index(cache):
    # Derive reverse edges from forward edges for both publication and restore.
    reverse = {}
    indegree = {}
    depth = {}
    for key, result in cache.items():
        indegree[key] = len(result.dependencies)
        depth[key] = 1
        for dep, fp in result.dependencies:
            if dep not in cache or cache[dep].fingerprint != fp:
                raise ValueError("missing or stale snapshot edge")
            reverse.setdefault(dep, set()).add(key)
    ready = deque(k for k, n in indegree.items() if n == 0)
    visited = 0
    while ready:
        key = ready.popleft()
        visited += 1
        for parent in reverse.get(key, ()):
            depth[parent] = max(depth[parent], depth[key] + 1)
            if depth[parent] > 64:
                raise ValueError("snapshot graph depth limit")
            indegree[parent] -= 1
            if indegree[parent] == 0:
                ready.append(parent)
    if visited != len(cache):
        raise ValueError("cyclic snapshot graph")
    return reverse, depth


def encode_snapshot(engine, *, secret, context):
    _authority(secret, context)
    if type(engine) is not QueryEngine or engine._active:
        raise ValueError("snapshot requires an idle reference engine")
    clean = {k: engine._cache[k] for k in engine._verified}
    if len(clean) > MAX_NODES or len(engine._inputs) > MAX_NODES:
        raise ValueError("snapshot node limit")
    _graph_index(clean)
    rows = []
    edge_count = 0
    for key, result in sorted(clean.items()):
        # Apply the reader's identity and value admission before publication.
        # A successful engine query is not necessarily a serializable node:
        # a composite result may exceed the per-value bound even if each
        # source fact was admitted independently.
        _key(list(key))
        if isinstance(result.value, _MissingInput):
            if key != ("input", result.value.name) or result.value.name in engine._inputs:
                raise ValueError("invalid missing fact")
        else:
            engine._snapshot(result.value)
        edge_count += len(result.dependencies)
        if edge_count > MAX_EDGES:
            raise ValueError("snapshot edge limit")
        for dep, fp in result.dependencies:
            if dep not in clean or clean[dep].fingerprint != fp:
                raise ValueError("clean graph is not closed")
        missing = isinstance(result.value, _MissingInput)
        rows.append([key, missing, result.value.name if missing else result.value,
                     result.fingerprint, result.dependencies])
    payload = _canonical_bounded(
        {"schema": engine.schema_version, "context": context,
         "inputs": engine._inputs, "nodes": rows}, LIMIT)
    return _tag(secret, payload) + payload


def restore_snapshot(data, *, secret, context, current_inputs, schema_version=DEFAULT_SCHEMA_VERSION):
    # Older built-in versions do not implement the current link semantics.
    # Even an authenticated old snapshot must be rebuilt, not relabelled.
    if schema_version in ("incremental-demo-v1", "incremental-demo-v2",
                          "incremental-demo-v3", "incremental-demo-v4"):
        raise ValueError("retired snapshot schema; rebuild required")
    _authority(secret, context)
    if type(data) is not bytes or not 32 < len(data) <= LIMIT + 32:
        raise ValueError("snapshot byte limit")
    mac, payload = data[:32], data[32:]
    if not hmac.compare_digest(mac, _tag(secret, payload)):
        raise ValueError("snapshot authentication failed")
    try:
        document = json.loads(payload, object_pairs_hook=_unique)
        if _canonical(document) != payload:
            raise ValueError("noncanonical snapshot")
    except (RecursionError, TypeError, UnicodeError) as exc:
        raise ValueError("invalid snapshot encoding") from exc
    if (type(document) is not dict or set(document) != {"schema", "context", "inputs", "nodes"}
            or document["schema"] != schema_version or document["context"] != context):
        raise ValueError("snapshot context or schema mismatch")
    old = document["inputs"]
    rows = document["nodes"]
    if (type(old) is not dict or type(current_inputs) is not dict or type(rows) is not list
            or max(len(old), len(current_inputs), len(rows)) > MAX_NODES):
        raise ValueError("snapshot inventory limit")
    q = QueryEngine(schema_version)
    for name, value in old.items():
        q.set_input(name, value)
    edge_count = 0
    for row in rows:
        if type(row) is not list or len(row) != 5:
            raise ValueError("invalid snapshot node")
        key, missing, value, fp, deps = row
        key = _key(key)
        if key in q._cache or type(missing) is not bool or type(deps) is not list:
            raise ValueError("duplicate or invalid snapshot node")
        if missing:
            if type(value) is not str or key != ("input", value) or value in q._inputs:
                raise ValueError("invalid missing fact")
            value = _MissingInput(value)
        else:
            value = q._snapshot(value)
        if q._digest(value) != fp:
            raise ValueError("snapshot value fingerprint mismatch")
        if key[0] == "input":
            actual = q._inputs.get(key[1], _MissingInput(key[1]))
            if deps or q._digest(actual) != fp:
                raise ValueError("input witness mismatch")
        edges = {}
        for item in deps:
            if type(item) is not list or len(item) != 2:
                raise ValueError("invalid snapshot edge")
            dep = _key(item[0])
            if dep in edges:
                raise ValueError("duplicate snapshot edge")
            edges[dep] = item[1]
            edge_count += 1
            if edge_count > MAX_EDGES:
                raise ValueError("snapshot edge limit")
        q._cache[key] = QueryResult(value, fp, tuple(sorted(edges.items())))
    q._reverse, depth = _graph_index(q._cache)
    # Independently supplied complete facts, including removals, are authoritative.
    # Any edit from the old inventory dirties its full reverse closure before use.
    # The validated topological pass already derived exact graph heights.
    # Restore them before any record becomes eligible for a warm cache hit.
    q._heights = depth
    q._verified.update(q._cache)
    q.apply_inputs(current_inputs, tuple(sorted(old.keys() - current_inputs.keys())))
    return q


def save_snapshot(path, engine, *, secret, context):
    """Atomic same-directory replacement with file and directory sync.

    Caller owns a trusted local directory and serializes writers; no same-UID
    adversary or independent rollback authority is modeled.
    """
    data = encode_snapshot(engine, secret=secret, context=context)
    path = Path(path)
    fd, tmp = tempfile.mkstemp(prefix=".atto-query-", dir=path.parent)
    try:
        with os.fdopen(fd, "wb") as handle:
            handle.write(data)
            handle.flush()
            os.fsync(handle.fileno())
        os.replace(tmp, path)
        directory = os.open(path.parent, os.O_RDONLY | os.O_DIRECTORY)
        try:
            os.fsync(directory)
        finally:
            os.close(directory)
    finally:
        if os.path.exists(tmp):
            os.unlink(tmp)


def load_snapshot(path, **options):
    with open(path, "rb") as handle:
        data = handle.read(LIMIT + 33)
    return restore_snapshot(data, **options)
