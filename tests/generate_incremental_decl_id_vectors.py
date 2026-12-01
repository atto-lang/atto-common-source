"""Emit shared declaration codec vectors for independent Node and JVM runners."""
import itertools
from experiments.incremental_decl_id import DeclId

def text(s):
    return s.encode("utf-8").hex()

def seq(xs):
    return ",".join(map(text, xs))

def main():
    scopes = (("namespace", "a"), ("namespace", "a.b"),
              ("file", "a.atto"), ("file", "src/a.atto"))
    for p, (sk, s), e, k, n, o in itertools.product(
        ("workspace:shop", "p_"+"a"*64, "p_"+"b"*64), scopes,
        ((), ("a",), ("a","bc"), ("ab","c")),
        ("function","method","constructor","type","field","actor","constant"),
        ("f","ab","a:b","é","e\u0301","日本語","𐐀","\ufefff","f\u2028","f\u2029"),
        ((),("int",),("x","yz"),("xy","z"))):
        d = DeclId(p, sk, s, e, k, n, o)
        print("\t".join((text(p), sk, text(s), seq(e), k, text(n), seq(o),
                         d.canonical().hex())))

if __name__ == "__main__":
    main()
