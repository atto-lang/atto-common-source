"""Integration of resolver-issued declaration keys with restartable reference queries.

This is a bounded adapter for the experimental query model, not a resolver,
production typed cache, or authority to bypass ownership/type checking.
"""
from .incremental_decl_id import DeclId

# Reserve space for input fact and backend prefixes within the 4096-character
# snapshot key bound. Full canonical bytes, never a hash-only identity.
MAX_CANONICAL_BYTES = 1900


def query_identity(decl):
    if type(decl) is not DeclId:
        raise TypeError("Expected resolved declaration identity")
    data = decl.canonical()
    if len(data) > MAX_CANONICAL_BYTES:
        raise ValueError("Declaration exceeds reference query identity limit")
    return "decl:" + data.hex()


def fact_inventory(declarations, toolchains):
    """Build complete facts from checked, resolved declarations in this model.

    Each row is (DeclId, signature, effects, body, calls, inlines).
    Calls/inlines are resolved DeclIds, including absent declarations to
    preserve negative lookup behavior. The caller supplies trusted facts.
    """
    facts = {}
    names = set()
    for decl, signature, effects, body, calls, inlines in declarations:
        key = query_identity(decl)
        if key in names:
            raise ValueError("Duplicate qualified declaration")
        names.add(key)
        facts["signature:" + key] = signature
        facts["effects:" + key] = effects
        facts["body:" + key] = body
        facts["calls:" + key] = [query_identity(d) for d in calls]
        facts["inlines:" + key] = [query_identity(d) for d in inlines]
    facts["registry"] = sorted(names)
    for target, toolchain in toolchains.items():
        if type(target) is not str or not target or len(target) > 128 or "\0" in target:
            raise ValueError("Invalid target identity")
        facts["toolchain:" + target] = toolchain
    return facts
