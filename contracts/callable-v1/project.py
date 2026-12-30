"""Project public Fnc names into compiler source, or check existing projections."""
import argparse
import json
from pathlib import Path

def unique(items):
    if len(dict(items)) != len(items):
        raise ValueError("duplicate declaration")
    return dict(items)

def project(data):
    if data["version"] != 1:
        raise ValueError("unknown registry version")
    names = sorted(data["Fnc"])
    if set(names) != set(data["selectors"]) - {"ref", "do", "signature"} | {"apply"}:
        raise ValueError("library and selectors disagree")
    for name in names:
        sig = data["Fnc"][name]
        if not name.isascii() or not name.isidentifier() or not isinstance(sig, list) or len(sig) < 2 or not all(isinstance(x,str) and x for x in sig):
            raise ValueError("invalid Fnc declaration")
    quoted = list(map(json.dumps, names))
    return {
        "src/fnc-names.mjs": "export const fncNames=Object.freeze([" + ",".join(quoted) + "]);",
        "src/parser/fnc_names.rs": "pub(super) fn library_name(s: &str) -> bool {\n    matches!(s, " + " | ".join(quoted) + ")\n}",
    }

if __name__ == "__main__":
    cli = argparse.ArgumentParser()
    cli.add_argument("root", type=Path)
    cli.add_argument("--check", action="store_true")
    args = cli.parse_args()
    data = json.loads(Path(__file__).with_name("callables.json").read_text(), object_pairs_hook=unique)
    for path, source in project(data).items():
        output = args.root / path
        expected = "// Generated from atto-common-source/contracts/callable-v1/callables.json\n" + source + "\n"
        if args.check:
            if output.read_text() != expected:
                raise SystemExit("stale projection: " + path)
        else:
            output.parent.mkdir(parents=True, exist_ok=True)
            output.write_text(expected)
