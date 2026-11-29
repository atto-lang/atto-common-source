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

    def __init__(self, schema_version: str = "incremental-demo-v4") -> None:
        if not isinstance(schema_version, str) or not schema_version:
            raise ValueError("A nonempty semantic schema version is required")
        self._schema_version = schema_version
        self._inputs: dict[str, Any] = {}
        self._cache: dict[tuple[str, str], QueryResult] = {}
        self.computations: Counter[tuple[str, str]] = Counter()
        self.validations: Counter[tuple[str, str]] = Counter()
        self._revision = 0
        self._reverse: dict[tuple[str, str], set[tuple[str, str]]] = {}
        self._dirty: set[tuple[str, str]] = set()
        self._frames: list[dict[tuple[str, str], str]] = []
        self._active: set[tuple[str, str]] = set()

    @property
    def schema_version(self) -> str:
        return self._schema_version

    @staticmethod
    def _snapshot(value: Any) -> Any:
        """Accept only bounded canonical JSON, and take a defensive snapshot."""
        def walk(v: Any, depth: int = 0) -> Any:
            if depth > 64:
                raise ValueError("Input nesting exceeds 64 levels")
            if v is None or type(v) in (str, int, bool):
                return v
            if type(v) is float:
                if not math.isfinite(v):
                    raise ValueError("Nonfinite numbers are not valid inputs")
                return v
            if type(v) is list:
                return [walk(item, depth + 1) for item in v]
            if type(v) is dict:
                if not all(type(key) is str for key in v):
                    raise TypeError("Every JSON object key must be a string")
                return {key: walk(item, depth + 1) for key, item in v.items()}
            raise TypeError("Inputs must be canonical JSON values")

        snapshot = walk(value)
        data = json.dumps(
            snapshot, sort_keys=True, ensure_ascii=False,
            separators=(",", ":"), allow_nan=False,
        ).encode("utf-8")
        if len(data) > 1_048_576:
            raise ValueError("Input exceeds the 1 MiB reference-model limit")
        return snapshot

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
        """Update a source fact. Return True only for meaningful changes."""
        if not isinstance(name, str) or not name:
            raise ValueError("Input names must be nonempty strings")
        if self._active:
            raise RuntimeError("Cannot mutate inputs during query evaluation")
        snapshot = self._snapshot(value)
        previous = self._inputs.get(name, _ABSENT)
        if previous is not _ABSENT and self._digest(previous) == self._digest(snapshot):
            return False
        self._inputs[name] = snapshot
        self._invalidate_input(name)
        return True

    def _invalidate_input(self, name: str) -> None:
        self._revision += 1
        key = ("input", name)
        self._cache.pop(key, None)
        self._dirty.discard(key)
        # Mark every reverse-reachable cached query. Never stop at an already
        # dirty node: its reverse edges may have changed after a failed build.
        pending, seen = [key], set()
        while pending:
            node = pending.pop()
            if node in seen:
                continue
            seen.add(node)
            # An evicted or never-requested input needs no dirty marker:
            # cache absence already forces computation. Still visit its parents.
            if node in self._cache:
                self._dirty.add(node)
            pending.extend(self._reverse.get(node, ()))

    def remove_input(self, name: str) -> bool:
        """Delete a fact, preserving a distinct negative lookup identity."""
        if not isinstance(name, str) or not name:
            raise ValueError("Input names must be nonempty strings")
        if self._active:
            raise RuntimeError("Cannot mutate inputs during query evaluation")
        if name not in self._inputs:
            return False
        del self._inputs[name]
        self._invalidate_input(name)
        return True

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

    def _use_fingerprint(self, kind: str, symbol: str) -> str:
        key = (kind, symbol)
        child = self._evaluate(key)
        if self._frames:
            self._frames[-1][key] = child.fingerprint
        return child.fingerprint

    def _evaluate(self, key: tuple[str, str]) -> QueryResult:
        if key in self._active:
            raise QueryCycleError("Cyclic query: " + repr(key))
        # Complete reverse edges make a clean cached query independent of
        # unrelated edits. Check active cycles before admitting reuse.
        if key in self._cache and key not in self._dirty:
            return self._cache[key]
        if len(self._active) >= 64:
            raise QueryCycleError("Query depth exceeds the reference-model limit")
        self._active.add(key)
        self.validations[key] += 1
        try:
            cached = self._cache.get(key)
            if cached is not None:
                # Validation uses _evaluate, not use: we must not accidentally
                # record transitive dependencies in the caller's query frame.
                green = True
                for dep, fingerprint in cached.dependencies:
                    try:
                        current = self._evaluate(dep)
                    except (ValueError, QueryCycleError):
                        # A previously used edge may have disappeared. Retry
                        # the current computation; required invalid edges will
                        # still fail, while obsolete edges cannot poison it.
                        green = False
                        break
                    if current.fingerprint != fingerprint:
                        green = False
                        break
                if green:
                    self._dirty.discard(key)
                    return cached

            self._frames.append({})
            try:
                value = self._compute(*key)
                # Canonical JSON result shape, including ordered edge pairs.
                if not isinstance(value, _MissingInput):
                    value = json.loads(json.dumps(value, allow_nan=False))
                deps = tuple(sorted(self._frames[-1].items()))
                result = QueryResult(value, self._digest(value), deps)
            finally:
                self._frames.pop()
            self.computations[key] += 1
            # Publish direct and reverse edges together only after success.
            # The old graph survives a failed recomputation.
            old_deps = {dep for dep, _ in cached.dependencies} if cached else set()
            new_deps = {dep for dep, _ in result.dependencies}
            for dep in old_deps - new_deps:
                parents = self._reverse[dep]
                parents.discard(key)
                if not parents:
                    del self._reverse[dep]
            for dep in new_deps - old_deps:
                self._reverse.setdefault(dep, set()).add(key)
            self._cache[key] = result
            self._dirty.discard(key)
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
            embedded = [(name, self._use_fingerprint("inline", name)) for name in inlines]
            # Compact Merkle-style edge references; no recursive value copying.
            return {"mir": mir, "inlines": embedded}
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
            embedded = [(name, self._use_fingerprint("inline", name)) for name in inlines]
            toolchain = self.use("input", "toolchain:" + target)
            if isinstance(toolchain, _MissingInput):
                raise ValueError("Missing toolchain contract for " + target)
            return {
                "target": target,
                "toolchain": toolchain,
                "mir": mir,
                "inlines": embedded,
            }
        if kind == "link":
            symbols = self.use("input", "registry")
            if not isinstance(symbols, list):
                raise ValueError("Registry must be a list")
            artifacts = [
                (name, self._use_fingerprint("object", identity + "\0" + name))
                for name in sorted(symbols)
            ]
            return {"target": identity, "artifacts": artifacts}
        raise ValueError("Unknown query type: " + kind)


_ABSENT = object()
