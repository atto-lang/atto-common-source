"""Portable guest programs with independently computed answers."""
from __future__ import annotations
from dataclasses import dataclass


@dataclass(frozen=True)
class Case:
    name: str
    source: str
    expected: int | str


def cases():
    values = [11, 23, 37, 53]
    owner = "val Array<int> a = [11,23,37,53]; "

    def read(name, expression, expected, setup=owner):
        return Case(name, f"pub fnc main(): int {{ {setup}return {expression}; }}\n", expected)

    yield read("control", "42", 42, "")
    yield read("length", "a.len()", 4)
    for i, value in enumerate(values):
        yield read(f"index-{i}", f"a[{i}]", value)
    # Only in-range endpoints. Python's clipping must never decide invalid cases.
    bounds = [None, -4, -3, -1, 0, 1, 2, 3, 4]
    for low in bounds:
        for high in bounds:
            lo, hi = ("" if x is None else str(x) for x in (low, high))
            view = f"a[{lo}:{hi}]"
            name = f"range-{lo or 'start'}-to-{hi or 'end'}"
            expected = values[low:high]
            yield read(name+"-len", view+".len()", len(expected))
            if expected:
                yield read(name+"-first", view+"[0]", expected[0])
            if len(expected) > 1:
                yield read(name+"-last", view+f"[{len(expected)-1}]", expected[-1])
            if lo and hi and low != high:
                yield read(name+"-method", f"a.slice({lo},{hi}).len()", len(expected))

    dynamic = owner + "val int lo = 1; val int hi = 3; val int i = 1; "
    for name, expr, result in [
        ("direct", "a[i]", 23), ("both", "a[lo:hi][i]", 37),
        ("lower", "a[lo:][i]", 37), ("upper", "a[:hi][i]", 23),
        ("reversed", "a[hi:lo].len()", 0), ("method", "a.slice(lo,hi)[i]", 37),
        ("expression", "a[lo+1:hi][0]", 37), ("nested", "a[lo:][:2][i]", 37),
    ]:
        yield read("dynamic-"+name, expr, result, dynamic)
    for name, expr in [
        ("past", "a[4]"), ("past-window", "a[1:2][1]"), ("empty", "a[2:2][0]"),
        ("negative-end", "a[:-5].len()"), ("negative-start", "a[-5:].len()"),
        ("large", "a[:4294967297].len()"), ("max", "a[1:][9223372036854775807]"),
        ("overflow", "a[9223372036854775807:].len()"), ("past-end", "a[:5].len()"),
        ("reversed", "a[3:1][0]"),
    ]:
        yield read("bounds-"+name, expr, "bounds")
    for name, expr in [
        ("bool", "a[true]"), ("bool-start", "a[true:].len()"),
        ("bool-end", "a[:false].len()"), ("missing", "a[]"),
        ("arity", "a.slice(1).len()"), ("unknown", "a.no_such_method()"),
        ("zero-step", "a[::0].len()"), ("scalar", "a[0][0]"),
    ]:
        yield read("invalid-"+name, expr, "reject")
    yield read("empty-length", "a[:].len()", 0, "val Array<int> a = []; ")
    yield read("stored", "v[0] + v.len()", 25, dynamic + "val v = a[lo:hi]; ")
    yield read("stored-nested", "w[0]", 37, dynamic + "val v = a[lo:hi]; val w = v[1:]; ")
    yield read("immutable", "v[0]", "reject", owner + "val v = a[:]; v[0] = 9; ")
    yield read("resize-live", "v[0]", "reject",
               "let mut Array<int> a = [1,2]; val v = a[:]; a.add(3); ")
    yield read("exclusive", "v[0]", 42,
               "let mut Array<int> a = [1,2]; val v = a.slice_mut(1,2); v[0] = 42; ")
    yield read("copy", "b[0]", 23, owner + "val b = a[1:].to_array(); ")
    yield read("iterate", "sum", 60, owner + "let int sum = 0; for x in a[1:3] { set sum <- sum + x; } ")
    for name, method, answer in [("some","get(0)",23), ("none","get(2)",7),
                                 ("copy","get_copy(1)",37), ("first","first()",23), ("last","last()",37)]:
        yield read("option-"+name, f"a[1:3].{method}.unwrap_or(7)", answer)
    for kind, decl in [("tuple","val a = (11,23,37,53); "), ("vector",owner.replace("Array","Vector")),
                       ("fixed",owner.replace("Array<int>","FixedArray<int,4>"))]:
        for name, expr, result in [("len","a.len()",4),("index","a[1]",23),
                                   ("slice","a[1:3][1]",37),("method","a.slice(1,3)[0]",23)]:
            yield read(kind+"-"+name,expr,result,decl)
    yield read("tuple-mixed", "a[1]", 42, 'val a = ("name",42,true); ')
    yield read("tuple-mixed-dynamic", "a[i]", "reject", 'val a = ("name",42,true); val int i = 1; ')
    for typ in ("int", "int8", "int16", "int32", "int64", "uint", "uint8", "uint16", "uint32", "uint64"):
        yield read("prelude-"+typ, "42", 42, f"val {typ} n = 7; ")
    for typ, value in [("string",'"hello"'),("bool","true"),("float","1.0"),("double","1.0"),("char","'a'")]:
        yield read("prelude-"+typ, "42", 42, f"val {typ} n = {value}; ")
