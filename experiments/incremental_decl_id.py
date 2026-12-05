"""Experimental canonical declaration identity for incremental compiler queries.

The compiler/resolver supplies the package instance and resolved names. This
module does not resolve imports, authenticate packages, or check overloads.
"""
from dataclasses import dataclass
from hashlib import sha256
import re
import struct

_DOMAIN = b"atto.incremental.decl-id.v1\x00"
_KINDS = frozenset(("function", "method", "constructor", "type", "field", "actor", "constant"))

def _text(value, maximum=4096):
    if type(value) is not str or not value or len(value) > maximum:
        raise ValueError("invalid identity component")
    if any(ord(c) < 32 or ord(c) == 127 for c in value):
        raise ValueError("control character in identity")
    try:
        data = value.encode("utf-8", "strict")
    except UnicodeError as exc:
        raise ValueError("invalid Unicode identity") from exc
    if len(data) > maximum:
        raise ValueError("identity component exceeds byte bound")
    return data

def _frame(value):
    data = _text(value)
    return struct.pack(">I", len(data)) + data

def _sequence(values):
    if type(values) is not tuple or len(values) > 128:
        raise ValueError("invalid identity sequence")
    return struct.pack(">I", len(values)) + b"".join(_frame(v) for v in values)

@dataclass(frozen=True)
class DeclId:
    package_instance: str
    scope_kind: str
    scope: str
    enclosing: tuple[str, ...]
    kind: str
    name: str
    overload: tuple[str, ...] = ()

    def canonical(self):
        # Opaque resolver-issued package instance; no derivation from display
        # name, content digest, alias, or the path of an imported package.
        _text(self.package_instance, 512)
        _text(self.scope)
        if self.scope_kind == "namespace":
            if not re.fullmatch(r"[A-Za-z_][A-Za-z0-9_]*(?:\.[A-Za-z_][A-Za-z0-9_]*)*", self.scope):
                raise ValueError("invalid resolved namespace")
            tag = b"N"
        elif self.scope_kind == "file":
            if (not self.scope.endswith(".atto") or "\\" in self.scope
                or ":" in self.scope or any(p in ("", ".", "..") for p in self.scope.split("/"))):
                raise ValueError("invalid logical file scope")
            tag = b"F"
        else:
            raise ValueError("invalid scope kind")
        if type(self.kind) is not str or self.kind not in _KINDS:
            raise ValueError("unsupported declaration kind")
        _text(self.name, 512)
        # Overload discriminator is supplied by the checked language resolver.
        # Parameter labels, ABI and body fingerprints are separate queries.
        result = (_DOMAIN + _frame(self.package_instance) + tag + _frame(self.scope)
                  + _sequence(self.enclosing) + _frame(self.kind) + _frame(self.name)
                  + _sequence(self.overload))
        if len(result) > 65536:
            raise ValueError("declaration identity exceeds bound")
        return result

    def digest(self):
        return sha256(self.canonical()).hexdigest()
