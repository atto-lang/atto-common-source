"""Separate width probes. Keep the original collection comparison stable."""
from cases import Case


def width_cases():
    for bits in (8, 16, 32, 64):
        for unsigned in (False, True):
            lo = 0 if unsigned else -(1 << (bits - 1))
            hi = (1 << (bits - int(not unsigned))) - 1
            short = ("u" if unsigned else "i") + str(bits)
            long = ("uint" if unsigned else "int") + str(bits)
            for name in [short, long] + ([long[:-2]] if bits == 64 else []):
                def guest(label, body, expected=42, prefix=""):
                    src = f"{prefix}pub fnc main(): int {{ {body} }}\n"
                    return Case(f"width-{name}-{label}", src, expected)

                for label, bound in (("min", lo), ("max", hi)):
                    yield guest(label, f"val {name} x = {bound}; if x == {bound} {{ return 42; }} return 1;")
                for label, bad in (("below", lo - 1), ("above", hi + 1)):
                    yield guest(label, f"val {name} x = {bad}; return 42;", "range")
                yield guest("sum", f"let {name} x = 39; set x <- x + 3; if x == 42 {{ return 42; }} return 1;")
                yield guest("signature", f"val {name} x = 41; if step(x) == 42 {{ return 42; }} return 1;",
                            prefix=f"fnc step({short} x): {long} {{ return x + 1; }} ")
                yield guest("overflow", f"let {name} x = {hi}; set x <- x + 1; if x == 0 {{ return 1; }} return 2;", "overflow")
                yield guest("underflow", f"let {name} x = {lo}; set x <- x - 1; if x == 0 {{ return 1; }} return 2;", "overflow")
                yield guest("intermediate", f"val {name} x = {hi}; if x + 1 - 1 == x {{ return 1; }} return 2;", "overflow")
