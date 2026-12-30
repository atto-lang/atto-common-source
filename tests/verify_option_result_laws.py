#!/usr/bin/env python3
"""Replay scalar Option/Result model and actual definition mutations."""
from pathlib import Path
import subprocess
import tempfile
import hashlib
root = Path(__file__).resolve().parents[1]
model = (root / "formal/option-result-laws-v1.smt2").read_bytes()
def blob(b):
    return hashlib.sha1(b"blob " + str(len(b)).encode() + b"\0" + b).hexdigest()
for path, expected in [
    ("formal/option-result-laws-v1.smt2", "72cfdf7049e2b644be8ee5f8a2588d4d1ea2bc3f"),
    ("stdlib/core/option.atto", "34fad60e763c6d2c5087c5ccc727842265700c75"),
    ("stdlib/core/result.atto", "1fa012df055d3184dfeaf897986617baa56eaed6"),
]:
    if blob((root / path).read_bytes()) != expected:
        raise RuntimeError(f"model/source blob mismatch: {path}")
baseline = ["unsat"] * 8 + ["sat"] * 3
mutations = [
    ("right_bias", b"(ite ((_ is Some) a) a b)", b"(ite ((_ is Some) b) b a)", "unsat unsat unsat sat unsat unsat unsat unsat unsat sat sat".split()),
    ("wrong_error", b"(Ok (value o)) (Err e)", b"(Ok (value o)) (Err 0)", "unsat unsat unsat unsat unsat unsat unsat sat sat sat sat".split()),
    ("always_present", b"(ite p (Some v) None)", b"(Some v)", "unsat unsat unsat unsat unsat unsat sat unsat sat sat unsat".split()),
]
def run(name, source, expected, directory):
    path = directory / (name + ".smt2")
    path.write_bytes(source)
    result = subprocess.run(["z3", "-smt2", str(path)], capture_output=True, text=True, timeout=60, check=True)
    if result.stderr or result.stdout != "\n".join(expected) + "\n":
        raise RuntimeError(f"{name}: unexpected ordered solver transcript")
    print(name, " ".join(expected), flush=True)
with tempfile.TemporaryDirectory() as temp:
    directory = Path(temp)
    run("baseline", model, baseline, directory)
    for name, old, new, expected in mutations:
        if model.count(old) != 1 or expected[:8] == baseline[:8]:
            raise RuntimeError(f"{name}: invalid mutation")
        run(name, model.replace(old, new), expected, directory)
print("OPTION_RESULT_ABSTRACT_LAWS_AND_MUTATIONS_PASS")
