"""Check semantic diagnostics and real x86-64 execution of typed scalar transitions."""
import subprocess
import sys
import tempfile
from pathlib import Path

template = Path(__file__).with_name("consume.atto").read_text(encoding="utf-8")
cancel = template[:template.index("    const paid")] + """    const cancelled = Order.Cancelled(take! pending, tracking);
    return cancelled.reason;
}
"""
positive = [
    (template,1),
    (template.replace("return shipped.receipt","return shipped.tracking"),2),
    (cancel,2),
    (template.replace("int receipt; int tracking;", "int cart; int receipt; int tracking;")
             .replace("return shipped.receipt","return shipped.cart"),0),
    (template.replace("take! paid","take!\n paid"),1),
]
negative = [
    ("take! pending","rt take pending","USE_TAKE_BANG"),
    ("take! pending","pending","MISSING_TAKE"),
    ("take! pending","take ! pending","TAKE_SYNTAX"),
    ("take! pending","take!pending","TAKE_SYNTAX"),
    ("take! pending","take!= pending","TAKE_SYNTAX"),
    ("take! paid","take! pending","MOVED"),
    ("take! paid","take! absent","UNKNOWN_OWNER"),
    ("shipped.receipt","paid.receipt","MOVED"),
    ("shipped.receipt","shipped.cart","FIELD_ACCESS"),
    ("Order.Paid(","Order.Shipped(","ILLEGAL_EDGE"),
    ("Order.Shipped(","Order.Cancelled(","ILLEGAL_EDGE"),
    ("Order.Pending(","Order.Paid(","INITIAL_ONLY"),
    ("Order.Paid(","Other.Paid(","MACHINE"),
    ("Order.Paid(","Order.Fake(","UNKNOWN_STATE"),
    ("pending, receipt","pending","PAYLOAD_ARITY"),
    ("pending, receipt","pending, cart, receipt","PAYLOAD_ARITY"),
    ("pending, receipt","pending, pending","PAYLOAD_TYPE"),
    ("int cart;","Cart cart;","FIELD_TYPE"),
    ("const paid","const pending","DUPLICATE_BINDING"),
    ("const shipped = Order.Shipped(take! paid, tracking);\n    return shipped.receipt;",
     "return paid.receipt;","UNRESOLVED_OWNER"),
    ("return shipped.receipt;", "const again = Order.Cancelled(take! shipped, cart); return again.reason;", "ILLEGAL_EDGE"),
]
named = Path(__file__).with_name("named.atto").read_text(encoding="utf-8")
positive.extend([(named,1),(named.replace("):ReceiptId","):TrackingId")
                         .replace("shipped.receipt","shipped.tracking"),2)])
branch = Path(__file__).with_name("branch.atto").read_text(encoding="utf-8")
positive.append((branch,lambda row: row[0] if row[1]==0 else row[2]))
value_branch = Path(__file__).with_name("value_branch.atto").read_text(encoding="utf-8")
bound = value_branch.replace("return if", "const outcome = if").replace("    fi\n","    fi;\n    return outcome;\n")
for source in [
    value_branch, bound, value_branch.replace("return if","if"),
    value_branch.replace("return if","^ if").replace("done.receipt;", "done.receipt"),
    value_branch.replace("done.", "return done."),
    value_branch.replace("done.", "^ done."),
    bound.replace("done.receipt;", "^ done.receipt;"),
    branch.replace("return done.", "^ done."),
    branch.replace("eq 0 do","eq 0 then"),
]:
    positive.append((source,lambda row: row[0] if row[1]==0 else row[2]))

continued = bound.replace("return outcome;", "return decision;")
positive.extend([
    (continued,1),
    (continued.replace("done.receipt;", "return done.receipt;"),lambda row: row[0] if row[1]==0 else row[1]),
    (continued.replace("done.reason;", "^ done.reason;"),lambda row: row[1] if row[1]==0 else row[2]),
])
def expected(row,slot):
    return slot(row) if callable(slot) else row[slot]

recover = Path(__file__).with_name("recover.atto").read_text(encoding="utf-8")
positive.extend([
    (recover,lambda row: row[1] if row[1] else row[0]),
    (recover.replace("cancelled.cart","cancelled.reason"),lambda row: row[1] if row[1] else row[2]),
])
def invalid_sources():
    for old,new,code in [
        ("take! original", "take! pending", "MOVED"),
        ("paid.receipt", "pending.cart", "MOVED"),
        ("take! original", "take! paid", "UNKNOWN_OWNER"),
        ("paid.receipt", "original.cart", "UNKNOWN_OWNER"),
        ("Failure(original, _)", "Failure(pending, _)", "DUPLICATE_BINDING"),
        ("Success(paid)", "Success(pending)", "DUPLICATE_BINDING"),
        ("where receipt", "where missing", "GUARD_FIELD"),
        ("where receipt neq 0", "", "INFALLIBLE"),
        ("on Failure", "on Success", "OUTCOME_ARM"),
        ("take! pending", "rt take pending", "USE_TAKE_BANG"),
        ("take! pending", "pending", "MISSING_TAKE"),
        ("take! original", "original", "MISSING_TAKE"),
        ("const cancelled = Order.cancel(take! original, reason);", "","UNRESOLVED_OWNER"),
    ]:
        require(old in recover,old)
        bad=recover.replace(old,new,1)
        if code=="UNRESOLVED_OWNER":
            bad=bad.replace("cancelled.cart","original.cart")
        yield bad,code
    yield recover.split("return match")[0]+"const paid = Order.pay(take! pending, receipt); return paid.receipt; }", "UNHANDLED_FAILURE"

    for invalid,code in [
        (branch.replace("return done.reason", "done.reason"), "RETURN_REQUIRED"),
        (branch.replace("return done.receipt", "done.receipt"), "RETURN_REQUIRED"),
        (value_branch.replace("eq 0 then", "eq 0 do"), "STATEMENT_VALUE"),
        (value_branch.replace("done.reason;", ""), "MISSING_RESULT"),
        (value_branch.replace("done.receipt;", "pending.cart;"), "MOVED"),
        (value_branch.replace("done.reason;", "^ pending.cart;"), "MOVED"),
        (value_branch.replace("done.reason;", "return done.receipt;"), "FIELD_ACCESS"),
        (value_branch.replace("done.reason;", "done.reason; done.reason;"), "SYNTAX"),
        (value_branch.replace("else", "fi"), "SYNTAX"),
        (bound.replace("return outcome;", "return pending;"), "RESULT_BINDING"),
        (bound.replace("const outcome", "const pending"), "DUPLICATE_BINDING"),
    ]:
        yield invalid,code
    for old,new,code in [
        ("return done.reason", "return pending.cart", "MOVED"),
        ("return done.receipt", "return pending.cart", "MOVED"),
        ("const done = Order.cancel(take! pending, reason);\n        return done.reason;", "return pending.cart;", "UNRESOLVED_OWNER"),
        ("Order.cancel(take! pending", "Order.cancel(take! done", "UNKNOWN_OWNER"),
        ("if decision", "if missing", "GUARD_TYPE"),
    ]:
        require(old in branch,old)
        yield branch.replace(old,new,1),code

    for old,new,code in negative:
        require(old in template,old)
        yield template.replace(old,new,1),code
    for old,new,code in [
        ("Order.pay(","Order.Paid(","WRONG_OPERATION"),
        ("Order.ship(","Order.shipped(","UNKNOWN_STATE"),
        ("transition ship:", "transition pay:", "OPERATION_COLLISION"),
        ("transition pay:", "transition Paid:", "OPERATION_COLLISION"),
        ("pending, receipt", "pending, cart", "PAYLOAD_TYPE"),
        ("paid, tracking", "paid, receipt", "PAYLOAD_TYPE"),
        ("Paid { CartId", "Paid { ReceiptId", "RETAIN_TYPE"),
        ("shipped.receipt", "shipped.tracking", "RESULT_TYPE"),
        ("):ReceiptId", "):int", "RESULT_TYPE"),
        ("cart:CartId", "cart:int", "PAYLOAD_TYPE"),
        ("distinct ReceiptId", "distinct CartId", "DUPLICATE_TYPE"),
        ("take! paid", "take! pending", "MOVED"),
        ("take! pending", "rt take pending", "USE_TAKE_BANG"),
    ]:
        require(old in named,old)
        yield named.replace(old,new,1),code

inputs = [(17,42,99),(-9,0,1),(2**63-1,-2**63,-100)]
def require(ok,reason):
    if not ok:
        raise RuntimeError(reason)

def main(compiler,root):
    src = root/"test.atto"
    def call(*args):
        return subprocess.run([compiler,*args],capture_output=True,timeout=10)
    emit = ("emit-machine-asm-v1","x86_64",src)
    run = ("run-machine-v1",src)
    driver = root/"driver.c"
    driver.write_text("""#include <stdint.h>
#include <stdio.h>
#include <stdlib.h>
#include <inttypes.h>
extern int64_t oresforge_entry(int64_t,int64_t,int64_t);
int main(int n,char** v){
 if(n!=4)return 2;
 printf("%" PRId64 "\\n",oresforge_entry(strtoll(v[1],0,10),strtoll(v[2],0,10),strtoll(v[3],0,10)));
}
""")
    for source,slot in positive:
        src.write_text(source)
        r=call(*emit)
        require(r.returncode==0 and not r.stderr and r.stdout,r.stderr)
        asm=root/"guest.s"
        asm.write_bytes(r.stdout)
        exe=root/"guest"
        subprocess.run(["cc",driver,asm,"-o",exe],check=True,timeout=15)
        for values in inputs:
            args=list(map(str,values))
            for result in (call(*run,*args),subprocess.run([exe,*args],capture_output=True,timeout=5)):
                require((result.returncode,result.stdout,result.stderr)==(0,f"{expected(values,slot)}\n".encode(),b""),result)
    for invalid,code in invalid_sources():
        src.write_text(invalid)
        for args in (emit,(*run,"1","2","3")):
            r=call(*args)
            require(r.returncode==1 and not r.stdout and
                    ("E_SM_"+code+" at byte ").encode() in r.stderr,(code,r))
    print(f"{len(positive)*len(inputs)} interpreter/native pairs, {len(list(invalid_sources()))} semantic negatives on both paths")

if __name__ == "__main__":
    with tempfile.TemporaryDirectory() as tmp:
        main(str(Path(sys.argv[1]).resolve(strict=True)),Path(tmp))
