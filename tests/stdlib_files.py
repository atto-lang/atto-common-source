"""Which files may live under stdlib/."""
import json

INTERFACES = (".attoh", ".atto.h", ".attoabi", ".attoi")


def unexpected_stdlib_files(root):
    """Files that are neither .atto source nor a generated interface of a listed unit."""
    contract = json.loads((root / "contracts/generated-interfaces-v1.json").read_text(encoding="utf-8"))
    generated = {f"stdlib/{unit}{suffix}" for unit in contract["units"] for suffix in INTERFACES}
    files = (p.relative_to(root).as_posix() for p in (root / "stdlib").rglob("*") if p.is_file())
    return sorted(f for f in files if not f.endswith(".atto") and f not in generated)
