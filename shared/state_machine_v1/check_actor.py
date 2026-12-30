"""Check the finite Order contract against the fixture and run Z3 obligations."""
from pathlib import Path
import ctypes as c
from ctypes.util import find_library
import re

root = Path(__file__).parent
src = (root/"consume.atto").read_text()
edges = re.findall(r"transition (\w+) -> (\w+);",src)
if sorted(edges) != [("Paid","Shipped"),("Pending","Cancelled"),("Pending","Paid")]:
    raise SystemExit("Order graph and proof scope diverged")
guarded=(root/"result.atto").read_text()
if re.findall(r"transition ([^;]+);",guarded) != [
    "pay: Pending -> Paid where receipt neq 0", "cancel: Pending -> Cancelled"
]:
    raise SystemExit("guarded Order graph and proof scope diverged")
lib = c.CDLL(find_library("z3") or "libz3.so.4")
def bind(name,ret,*args):
    fn=getattr(lib,"Z3_"+name)
    fn.argtypes=args
    fn.restype=ret
    return fn
p=c.c_void_p
cfg=bind("mk_config",p)()
ctx=bind("mk_context",p,p)(cfg)
bind("del_config",None,p)(cfg)
try:
    evaluate=bind("eval_smtlib2_string",c.c_char_p,p,c.c_char_p)
    result=evaluate(ctx,(root/"actor_step.smt2").read_bytes()).decode().split()
    if result != ["sat"]*4+["unsat"]*5+["sat"]*3+["unsat"]*2:
        raise SystemExit(str(result))
    print("Z3: 7 feasibility witnesses and 7 unsatisfiable violation queries")
finally:
    bind("del_context",None,p)(ctx)
