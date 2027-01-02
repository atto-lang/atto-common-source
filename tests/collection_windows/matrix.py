"""Generate one corpus and compare independently recorded guest observations."""
import argparse
import hashlib
import json
from pathlib import Path
from cases import cases
from widths import caught_cases, width_cases

BACKENDS = ("java", "net", "rs", "llvm", "cranelift")


def classify(case, value, diagnostic, backend=None):
    if isinstance(case.expected, int):
        return "executed" if value == str(case.expected) else "failed"
    signed64 = case.name.startswith(("width-int-", "width-int64-", "width-i64-"))
    if case.expected == "range":
        if signed64 and value == "reject" and (
            (backend == "net" and diagnostic.startswith("Invalid i64 at offset ")) or
            (backend == "java" and "integer literal overflows signed 64-bit:" in diagnostic)
        ):
            return "rejected"
        if value == "reject" and any(code in diagnostic for code in (
            "E_I32_RANGE:", "E_INTEGER_RANGE:", "E_LITERAL_RANGE:"
        )):
            return "rejected"
        return "unverified" if value == "reject" else "failed"
    if case.expected == "overflow":
        # The browser compiler exports PANIC_OVERFLOW = 1 in src/wasm.rs.
        # GuestErrorValue.ARITHMETIC_OVERFLOW uses a legacy ORES_I64_OVERFLOW
        # diagnostic for every width. A 32-bit endpoint +/- 1 fits i64, so
        # these guests cannot trigger it through carrier overflow alone.
        if value == "error" and (
            (backend == "rs" and diagnostic == "1") or
            (backend == "java" and diagnostic.endswith(
                "dev.oreslang.runtime.GuestOrdinaryThrow: ORES_I64_OVERFLOW")) or
            (backend == "net" and diagnostic == "OverflowException")
        ):
            return "checked"
        # Native adapters report an undifferentiated trap as "bounds".
        return "failed" if value.lstrip("-").isdigit() else "unverified"
    if case.expected == "bounds":
        if value == "bounds":
            return "checked"
        if value == "error" and any(text in diagnostic for text in (
            "outside length", "outside supported signed 32-bit range", "RefinementViolationException"
        )):
            return "checked"
        if value == "reject" and any(text in diagnostic for text in (
            "E_SLICE_BOUND:", "index outside fixed array", "E_LAYOUT_BOUNDS:"
        )):
            return "static-bounds"
        return "failed"
    if value != "reject" or not diagnostic:
        return "failed"
    if case.name in ("resize-live", "immutable"):
        if not any(word in diagnostic.lower() for word in (
            "e_borrow", "immutable", "read-only", "requires a mutable", "cannot mutate"
        )):
            return "unverified"
    if "E_UNSUPPORTED" in diagnostic or "array/collection indexing and literals require" in diagnostic:
        return "unverified"
    return "rejected"


def main():
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("directory", type=Path)
    parser.add_argument("--report", action="store_true")
    corpus = parser.add_mutually_exclusive_group()
    corpus.add_argument("--caught", action="store_true", help="require guest-side overflow recovery")
    corpus.add_argument("--widths", action="store_true", help="use the separate integer width corpus")
    args = parser.parse_args()
    root = args.directory
    programs = list(caught_cases() if args.caught else width_cases() if args.widths else cases())
    if len({c.name for c in programs}) != len(programs):
        raise ValueError("duplicate case id")
    if len({c.source for c in programs}) != len(programs):
        raise ValueError("duplicate guest source")
    if not args.report:
        root.mkdir(parents=True, exist_ok=True)
        for case in programs:
            (root / (case.name + ".atto")).write_bytes(case.source.encode())
        print(len(programs), "programs")
        return 0

    if {p.stem for p in root.glob("*.atto")} != {case.name for case in programs}:
        raise ValueError("unexpected or missing guest")
    revisions = {}
    results = {}
    for case in programs:
        source = (root / (case.name + ".atto")).read_bytes()
        if source != case.source.encode():
            raise ValueError("changed guest " + case.name)
        results[case.name] = dict(expected=case.expected, sha256=hashlib.sha256(source).hexdigest(), runs={})
    failed = False
    for backend in BACKENDS:
        revisions[backend] = (root / (backend + ".revision")).read_text().splitlines()
        if not revisions[backend]:
            raise ValueError("missing revision for " + backend)
        counts = {}
        for line in (root / (backend + ".tsv")).read_text().splitlines():
            name, value, *extra = line.split("\t", 2)
            runs = results[name]["runs"]
            if backend in runs:
                raise ValueError(f"duplicate {backend} result for {name}")
            runs[backend] = dict(actual=value, diagnostic=extra[0] if extra else "")
        for case in programs:
            row = results[case.name]["runs"].get(backend)
            if not row:
                raise ValueError(f"missing {backend} result for {case.name}")
            status = classify(case, row["actual"], row["diagnostic"], backend)
            if case.name in ("resize-live", "immutable") and results["stored"]["runs"][backend]["actual"] != "25":
                status = "unverified"
            if case.name == "tuple-mixed-dynamic" and results["tuple-mixed"]["runs"][backend]["actual"] != "42":
                status = "unverified"
            if args.widths and case.expected in ("range", "overflow") and status != "failed":
                prefix = case.name.rsplit("-", 1)[0]
                for control in ("min", "max", "sum"):
                    if results[prefix + "-" + control]["runs"][backend]["actual"] != "42":
                        status = "unverified"
            row["status"] = status
            counts[status] = counts.get(status, 0) + 1
            failed |= status in ("unverified", "failed")
        print(backend, counts)
    agreed = [
        name for name, result in results.items()
        if all(run["status"] == "executed" for run in result["runs"].values())
    ]
    print("Correct returns on all five backends", len(agreed))
    (root / "report.json").write_text(json.dumps(dict(revisions=revisions, cases=results, executed_on_all=agreed), indent=2, sort_keys=True)+"\n")
    return int(failed)


if __name__ == "__main__":
    raise SystemExit(main())
