"""Experimental, backend-neutral Oreslang incremental query model.

NOT a language parser, compiler, or production cache. This module exercises
red/green dependency tracking, negative lookups, specialization boundaries,
and backend-independent vs backend-specific query identities.
No security-sensitive compiler proof should consume this model as authority.
"""

from __future__ import annotations

from collections import Counter
from copy import deepcopy
from dataclasses import dataclass
from hashlib import sha256
import json
import math
from typing import Any


DEFAULT_SCHEMA_VERSION = "incremental-demo-v5"


class QueryCycleError(RuntimeError):
    """An invalid cycle was detected in the declared computation graph."""


@dataclass(frozen=True)
class QueryResult:
    value: Any
    fingerprint: str
    dependencies: tuple[tuple[tuple[str, str], str], ...]


@dataclass(frozen=True)
class _MissingInput:
    """A distinct identity for absence; never collides with user JSON values."""

    name: str


class QueryEngine:
    """Minimal red/green, in-memory reference query engine.

    This demonstrates key semantic invalidation edges, rather than providing a
    parser, stable AST/IR format, or validated borrow checker. Inputs must be
    canonical JSON values. Do not use this as a trust boundary.
    """

    # v5 binds link artifacts to a direct target toolchain contract.
    def __init__(self, schema_version: str = DEFAULT_SCHEMA_VERSION) -> None:
        if not isinstance(schema_version, str) or not schema_version:
            raise ValueError("A nonempty semantic schema version is required")
        self._schema_version = schema_version
        self._inputs: dict[str, Any] = {}
        self._cache: dict[tuple[str, str], QueryResult] = {}
        self.computations: Counter[tuple[str, str]] = Counter()
        self.validations: Counter[tuple[str, str]] = Counter()
        self._verified: set[tuple[str, str]] = set()
        # Height of the verified dependency graph, including this query.
        self._heights: dict[tuple[str, str], int] = {}
        self._reverse: dict[tuple[str, str], set[tuple[str, str]]] = {}
        self._frames: list[dict[tuple[str, str], str]] = []
        self._active: set[tuple[str, str]] = set()

    @property
    def schema_version(self) -> str:
        return self._schema_version

    @staticmethod
    def _snapshot(value: Any) -> Any:
        """Accept only bounded canonical JSON, and take a defensive snapshot."""
        # Charge canonical JSON bytes before copying each occurrence. Shared
        # Python objects are expanded as JSON values, not as graph references;
        # the old post-copy size check could allocate an exponential DAG.
        remaining = 1_048_576

        def charge(count: int) -> None:
            nonlocal remaining
            if count > remaining:
                raise ValueError("Input exceeds the 1 MiB reference-model limit")
            remaining -= count

        def scalar_bytes(v: Any) -> None:
            # A JSON string cannot be shorter than its code point count.
            # Bound the temporary serialization even before escaping.
            if type(v) is str and len(v) + 2 > remaining:
                raise ValueError("Input exceeds the 1 MiB reference-model limit")
            charge(len(json.dumps(v, ensure_ascii=False, separators=(",", ":"),
                                  allow_nan=False).encode("utf-8")))

        def walk(v: Any, depth: int = 0) -> Any:
            if depth > 64:
                raise ValueError("Input nesting exceeds 64 levels")
            if v is None or type(v) in (str, int, bool):
                scalar_bytes(v)
                return v
            if type(v) is float:
                if not math.isfinite(v):
                    raise ValueError("Nonfinite numbers are not valid inputs")
                scalar_bytes(v)
                return v
            if type(v) is list:
                charge(2)
                out = []
                for i, item in enumerate(v):
                    if i:
                        charge(1)
                    out.append(walk(item, depth + 1))
                return out
            if type(v) is dict:
                charge(2)
                out = {}
                for i, (key, item) in enumerate(v.items()):
                    if type(key) is not str:
                        raise TypeError("Every JSON object key must be a string")
                    if i:
                        charge(1)
                    scalar_bytes(key)
                    charge(1)
                    out[key] = walk(item, depth + 1)
                return out
            raise TypeError("Inputs must be canonical JSON values")

        return walk(value)

    def _digest(self, value: Any) -> str:
        # Tagged envelopes make missing facts impossible to forge with JSON.
        payload = (
            {"kind": "missing-input", "name": value.name}
            if isinstance(value, _MissingInput)
            else {"kind": "present-value", "value": value}
        )
        encoded = json.dumps(
            {"schema": self._schema_version, "payload": payload},
            ensure_ascii=False,
            sort_keys=True,
            separators=(",", ":"),
            allow_nan=False,
        ).encode("utf-8")
        return sha256(encoded).hexdigest()

    def set_input(self, name: str, value: Any) -> bool:
        """Update one source fact."""
        if type(name) is not str or not name:
            raise ValueError("Input names must be nonempty strings")
        return bool(self.apply_inputs({name: value}))

    def remove_input(self, name: str) -> bool:
        """Remove one source fact."""
        return bool(self.apply_inputs({}, (name,)))

    def apply_inputs(self, updates: dict[str, Any],
                     removals: tuple[str, ...] = ()) -> tuple[str, ...]:
        """Stage a complete single-threaded input revision before publication.

        Reject invalid or overlapping updates without changing inputs, cache
        entries, validation state or counters. Walk the union of old reverse
        cones exactly once. This is not durable or concurrent publication.
        """
        if self._active:
            raise RuntimeError("Cannot mutate inputs during evaluation")
        if type(updates) is not dict or type(removals) is not tuple:
            raise TypeError("Expected update dict and removal tuple")
        if any(type(name) is not str or not name for name in updates):
            raise ValueError("Input names must be nonempty strings")
        if any(type(name) is not str or not name for name in removals):
            raise ValueError("Input names must be nonempty strings")
        removed = set(removals)
        if len(removed) != len(removals) or removed.intersection(updates):
            raise ValueError("Duplicate or overlapping input operations")
        staged = {}
        for name, value in updates.items():
            snapshot = self._snapshot(value)
            previous = self._inputs.get(name, _ABSENT)
            if previous is _ABSENT or self._digest(previous) != self._digest(snapshot):
                staged[name] = snapshot
        deleted = removed.intersection(self._inputs)
        changed = tuple(sorted(set(staged).union(deleted)))
        if not changed:
            return ()
        roots = {("input", name) for name in changed}
        affected = self._affected(roots)
        # All format checks and graph discovery precede publication. This
        # reference is single-threaded; process failure is out of scope.
        for name in deleted:
            del self._inputs[name]
        self._inputs.update(staged)
        self._verified.difference_update(affected)
        for root in roots:
            self._cache.pop(root, None)
            self._heights.pop(root, None)
        return changed

    def build_revision(self, updates: dict[str, Any],
                       removals: tuple[str, ...],
                       requests: tuple[tuple[str, str], ...]) -> tuple[QueryResult, ...]:
        """Publish inputs and query state only after every requested root succeeds.

        Single-threaded reference transaction. The candidate shares immutable
        cached records but owns its input table, reverse sets and counters.
        Format errors or failed root evaluation leave the original untouched.
        The caller must request every root required for its build; this is not
        a durable store, concurrent protocol, or general compiler proof.
        """
        if self._active:
            raise RuntimeError("Cannot build a revision during evaluation")
        if type(requests) is not tuple or not requests or any(
            type(key) is not tuple or len(key) != 2 or
            any(type(part) is not str or not part for part in key)
            for key in requests
        ):
            raise ValueError("Expected nonempty tuple of query keys")
        candidate = QueryEngine(self.schema_version)
        candidate._inputs = self._inputs.copy()
        candidate._cache = self._cache.copy()
        candidate._verified = self._verified.copy()
        candidate._heights = self._heights.copy()
        candidate._reverse = {key: parents.copy()
                              for key, parents in self._reverse.items()}
        candidate.computations = self.computations.copy()
        candidate.validations = self.validations.copy()
        candidate.apply_inputs(updates, removals)
        results = tuple(candidate.result(*key) for key in requests)
        # Rejected edits never reach this point. All tables remain owned by
        # this engine; returned query values are already defensive copies.
        self._inputs = candidate._inputs
        self._cache = candidate._cache
        self._verified = candidate._verified
        self._heights = candidate._heights
        self._reverse = candidate._reverse
        self.computations = candidate.computations
        self.validations = candidate.validations
        return results

    def dependency_manifest(self) -> bytes:
        """Canonical portable evidence for currently verified query records.

        Intended for persistence and differential audit, never cache admission.
        Omit stale records; do not serialize executable code or query values.
        Reverse edges can be reconstructed from the direct dependency records.
        """
        if self._active:
            raise RuntimeError("Cannot export evidence during evaluation")
        records = []
        for key in sorted(self._verified):
            result = self._cache[key]
            records.append({
                "key": list(key),
                "fingerprint": result.fingerprint,
                "dependencies": [[list(dep), fingerprint]
                                 for dep, fingerprint in result.dependencies],
            })
        return json.dumps({
            "format": "atto-incremental-reference-evidence-v1",
            "schema": self.schema_version,
            "records": records,
        }, sort_keys=True, ensure_ascii=True,
            separators=(",", ":")).encode("ascii")

    def _affected(self, roots: set[tuple[str, str]]) -> set[tuple[str, str]]:
        """Return the old reverse-reachable union, with one visit per key."""
        pending = list(roots)
        seen = set(roots)
        while pending:
            current = pending.pop()
            for parent in self._reverse.get(current, ()):
                if parent not in seen:
                    seen.add(parent)
                    pending.append(parent)
        return seen

    def _publish(self, key: tuple[str, str], result: QueryResult, height: int) -> None:
        """Replace direct edges only after successful computation."""
        old = self._cache.get(key)
        previous = {dep for dep, _ in old.dependencies} if old else set()
        current = {dep for dep, _ in result.dependencies}
        for dep in previous - current:
            parents = self._reverse[dep]
            parents.remove(key)
            if not parents:
                del self._reverse[dep]
        for dep in current - previous:
            self._reverse.setdefault(dep, set()).add(key)
        self._cache[key] = result
        self._heights[key] = height
        self._verified.add(key)

    def result(self, kind: str, symbol: str) -> QueryResult:
        """Evaluate a query and return the value plus its semantic fingerprint."""
        if not isinstance(kind, str) or not isinstance(symbol, str):
            raise TypeError("Query kind and identity must be strings")
        query = self._evaluate((kind, symbol))
        return QueryResult(deepcopy(query.value), query.fingerprint, query.dependencies)

    def use(self, kind: str, symbol: str) -> Any:
        """Record a direct dependency while computing a parent query."""
        key = (kind, symbol)
        child = self._evaluate(key)
        if self._frames:
            self._frames[-1][key] = child.fingerprint
        return deepcopy(child.value)

    def use_fingerprint(self, kind: str, symbol: str) -> str:
        """Record the edge without copying its potentially large value."""
        key = (kind, symbol)
        child = self._evaluate(key)
        if self._frames:
            self._frames[-1][key] = child.fingerprint
        return child.fingerprint

    def _evaluate(self, key: tuple[str, str]) -> QueryResult:
        if key in self._active:
            raise QueryCycleError("Cyclic query: " + repr(key))
        if len(self._active) >= 64:
            raise QueryCycleError("Query depth exceeds the reference-model limit")
        cached = self._cache.get(key)
        if cached is not None and key in self._verified:
            # A cached suffix consumes the same structural depth as a cold walk.
            if len(self._active) + self._heights[key] > 64:
                raise QueryCycleError("Query depth exceeds the reference-model limit")
            return cached
        self._active.add(key)
        self.validations[key] += 1
        try:
            if cached is not None:
                # Validation uses _evaluate, not use: we must not accidentally
                # record transitive dependencies in the caller's query frame.
                green = True
                for dep, fingerprint in cached.dependencies:
                    try:
                        current = self._evaluate(dep)
                    except (ValueError, QueryCycleError):
                        # An obsolete edge can fail; recompute current dependencies.
                        green = False
                        break
                    if current.fingerprint != fingerprint:
                        green = False
                        break
                if green:
                    # Equal value fingerprints do not imply equal graph heights.
                    height = 1 + max((self._heights[dep] for dep, _ in cached.dependencies), default=0)
                    if len(self._active) - 1 + height > 64:
                        raise QueryCycleError("Query depth exceeds the reference-model limit")
                    self._heights[key] = height
                    self._verified.add(key)
                    return cached

            self._frames.append({})
            try:
                value = self._compute(*key)
                if not isinstance(value, _MissingInput):
                    # Preserve identical value shapes across serialized restart.
                    value = json.loads(json.dumps(value, allow_nan=False))
                deps = tuple(sorted(self._frames[-1].items()))
                result = QueryResult(value, self._digest(value), deps)
            finally:
                self._frames.pop()
            height = 1 + max((self._heights[dep] for dep, _ in result.dependencies), default=0)
            if len(self._active) - 1 + height > 64:
                raise QueryCycleError("Query depth exceeds the reference-model limit")
            self.computations[key] += 1
            self._publish(key, result, height)
            return result
        finally:
            self._active.remove(key)

    def _compute(self, kind: str, identity: str) -> Any:
        if kind == "input":
            if identity not in self._inputs:
                return _MissingInput(identity)
            return self._inputs[identity]
        if kind == "lookup":
            names = self.use("input", "registry")
            if not isinstance(names, list) or not all(isinstance(n, str) for n in names):
                raise ValueError("Registry must be a list of symbol names")
            if len(names) != len(set(names)):
                raise ValueError("Duplicate symbols in registry")
            return identity in names
        if kind == "interface":
            if not self.use("lookup", identity):
                return {"missing": identity}
            signature = self.use("input", "signature:" + identity)
            effects = self.use("input", "effects:" + identity)
            if isinstance(signature, _MissingInput) or isinstance(effects, _MissingInput):
                return {"missing": identity}
            return {"signature": signature, "effects": effects}
        if kind == "typed":
            own_interface = self.use("interface", identity)
            body = self.use("input", "body:" + identity)
            calls = self.use("input", "calls:" + identity)
            if isinstance(body, _MissingInput) or isinstance(calls, _MissingInput):
                return {"valid": False, "missing_input": identity}
            if not isinstance(calls, list) or not all(isinstance(n, str) for n in calls):
                raise ValueError("Call list must be a list of symbols")
            dependencies = [(name, self.use("interface", name)) for name in calls]
            valid = (
                "missing" not in own_interface
                and all("missing" not in iface for _, iface in dependencies)
            )
            return {
                "valid": valid,
                "body": body,
                "own_interface": own_interface,
                "callee_interfaces": dependencies,
            }
        if kind == "checked":
            # A modeled verifier receipt is not a verifier. Bind it to the
            # exact typed result and current semantic policy before admission.
            typed = self.use("typed", identity)
            if not typed["valid"]:
                raise ValueError("Invalid typed input for checked witness")
            typed_fp = self._digest(typed)
            policy = self.use("input", "verification-policy")
            if isinstance(policy, _MissingInput):
                raise ValueError("Missing verification policy")
            policy_fp = self._digest(policy)
            proof = self.use("input", "proof:" + identity)
            fields = {"typed", "policy", "ownership", "allocation", "cleanup", "effects"}
            if (type(proof) is not dict or set(proof) != fields
                    or proof["typed"] != typed_fp or proof["policy"] != policy_fp
                    or any(proof[k] != "verified" for k in
                           ("ownership", "allocation", "cleanup", "effects"))):
                raise ValueError("Missing, stale or incomplete semantic witness")
            return {"typed": typed_fp, "policy": policy_fp,
                    "witness": self._digest(proof)}
        if kind == "mir":
            typed = self.use("typed", identity)
            return {"verified": typed["valid"], "typed": typed}
        if kind == "inline":
            # An embedded body depends on its entire nested inline expansion,
            # not only its own MIR. Ordinary non-inlined call edges remain ABI-only.
            mir = self.use("mir", identity)
            if not mir["verified"]:
                raise ValueError("Invalid inline dependency")
            inlines = self.use("input", "inlines:" + identity)
            if not isinstance(inlines, list) or not all(isinstance(n, str) for n in inlines):
                raise ValueError("Inlining dependencies must be a list of symbols")
            embedded = [(name, self.use_fingerprint("inline", name)) for name in inlines]
            return {"mir": self.use_fingerprint("mir", identity), "inlines": embedded}
        if kind == "object":
            # Backend and function are split with a NUL (for prototype only).
            target, _, function = identity.partition("\0")
            if not target or not function or "\0" in function:
                raise ValueError("Object queries require a single target/function separator")
            mir = self.use("mir", function)
            if not mir["verified"]:
                raise ValueError("Unresolved or invalid function " + function)
            inlines = self.use("input", "inlines:" + function)
            if not isinstance(inlines, list) or not all(isinstance(n, str) for n in inlines):
                raise ValueError("Inlining dependencies must be a list of symbols")
            embedded = [(name, self.use_fingerprint("inline", name)) for name in inlines]
            toolchain = self.use("input", "toolchain:" + target)
            if isinstance(toolchain, _MissingInput):
                raise ValueError("Missing toolchain contract for " + target)
            return {
                "target": target,
                "toolchain": toolchain,
                "mir": self.use_fingerprint("mir", function),
                "inlines": embedded,
            }
        if kind == "link":
            symbols = self.use("input", "registry")
            if not isinstance(symbols, list):
                raise ValueError("Registry must be a list")
            # Empty links have no object dependency to carry the target contract.
            # Record it directly, and fail closed even when no objects exist.
            toolchain = self.use("input", "toolchain:" + identity)
            if isinstance(toolchain, _MissingInput):
                raise ValueError("Missing toolchain contract for " + identity)
            artifacts = [
                (name, self.use_fingerprint("object", identity + "\0" + name))
                for name in sorted(symbols)
            ]
            return {"target": identity, "toolchain": toolchain, "artifacts": artifacts}
        raise ValueError("Unknown query type: " + kind)


_ABSENT = object()
