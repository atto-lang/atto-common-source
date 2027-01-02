"""Differential test of the host compiler ABI against checked guest fixtures."""
import ctypes as c
from pathlib import Path
import subprocess
import sys
import tempfile
from consume_test import positive, invalid_sources, require

compile_machine = c.CDLL(str(Path(sys.argv[1]).resolve(strict=True))).atto_machine_v1_compile
compile_machine.argtypes = [c.c_char_p, c.c_size_t, c.c_void_p, c.c_size_t]
compile_machine.restype = c.c_int
buf = c.create_string_buffer(514)
out = c.byref(buf, 1)

def check(src, want):
    c.memset(buf, 0x61, 514)
    n = compile_machine(src, len(src), out, 512)
    require(n == len(want) * (-1 if want.startswith(b"E_SM_") else 1), (n, want))
    require(buf.raw == b"a" + want + b"a" * (513-len(want)), (buf.raw, want))

for src, dest, cap in [(None, out, 512), (b"x", None, 512), (b"x", out, 511)]:
    require(compile_machine(src, 1, dest, cap) == 0, "invalid span accepted")
check(b"a" * 65537, b"E_SM_LIMIT at byte 65536")
check(b"//\x00", b"E_SM_ENCODING at byte 2")
check(b"//\xff", b"E_SM_ENCODING at byte 2")
with tempfile.TemporaryDirectory() as tmp:
    ref = Path(tmp)/"reference"
    subprocess.run(["g++", "-std=c++20", Path(__file__).with_name("portable.cpp"), "-o", ref], check=True)
    def compare(source, code):
        data = source.encode("ascii")
        r = subprocess.run([ref,"projection"], input=data, capture_output=True, timeout=10)
        if code:
            require(r.returncode == 1 and not r.stdout and
                    r.stderr.startswith(f"E_SM_{code} at byte ".encode()), r)
            check(data, r.stderr.rstrip(b"\n"))
        else:
            require(r.returncode == 0 and not r.stderr, r)
            check(data, r.stdout)
    for source, _ in positive:
        compare(source, None)
    for source, code in invalid_sources():
        compare(source, code)
    compare(positive[0][0].ljust(65536), None)
print(len(positive), "matched projections,",len(list(invalid_sources())), "matched diagnostics")
