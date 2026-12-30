"""Black-box declaration tests for a machine-graph-v1 compiler command."""
import itertools
import json
from pathlib import Path
import subprocess
import sys
import tempfile

def require(ok, detail):
    if not ok:
        raise RuntimeError(detail)

def run(binary, path, source, error=None):
    path.write_bytes(source.encode())
    result = subprocess.run([binary, "machine-graph-v1", str(path)], capture_output=True, timeout=5)
    detail = (source[:400], result.returncode, result.stderr[:200], result.stdout[:200])
    if error:
        require(result.returncode == 1 and not result.stdout, detail)
        prefix = "E_SM_" + error + " at byte "
        message = result.stderr.decode().rstrip()
        require(message.startswith(prefix) and message[len(prefix):].isdigit(), detail)
        require(int(message[len(prefix):]) <= len(source.encode()), detail)
        return int(message[len(prefix):])
    require(result.returncode == 0 and not result.stderr, detail)
    data = json.loads(result.stdout)
    require(data["schema"] == "atto.machine.graph.v1", detail)
    for record in data["states"] + data["edges"] + [f for s in data["states"] for f in s["fields"]]:
        token = record.get("name", record.get("from"))
        require(source.encode()[record["offset"]:].startswith(token.encode()), record)
    return data

def check(binary, path):
    order = Path(__file__).with_name("order.atto").read_text(encoding="utf-8")
    declaration = Path(__file__).with_name("branch.atto").read_text().split("fnc main",1)[0]
    operations = run(binary, path, declaration)["edges"]
    require([(edge["operation"],edge["from"],edge["to"]) for edge in operations] ==
            [("pay","Pending","Paid"),("cancel","Pending","Cancelled")], operations)
    guarded = Path(__file__).with_name("recover.atto").read_text().split("fnc main",1)[0]
    guarded_edges = run(binary, path, guarded)["edges"]
    require(guarded_edges[0]["nonzero"]=="receipt" and "nonzero" not in guarded_edges[1], guarded_edges)
    run(binary,path,guarded.replace("where receipt","where cart"),"GUARD_FIELD")
    typed = Path(__file__).with_name("error.atto").read_text().split("fnc main",1)[0]
    typed = typed[typed.index("define state_machine"):]
    edges = run(binary,path,typed)["edges"]
    require(edges[0]["failure"]=={"type":"PaymentError","variant":"Declined","source":"reason"}
            and "failure" not in edges[1],edges)
    run(binary,path,typed.replace("Declined(reason)","Declined(receipt)"),"ERROR_SOURCE")
    run(binary,path,typed.replace("where receipt neq 0 ",""),"ERROR_WITHOUT_GUARD")
    multi=Path(__file__).with_name("multi_error.atto").read_text().split("fnc main",1)[0]
    multi=multi[multi.index("define state_machine"):]
    edges=run(binary,path,multi)["edges"]
    require(edges[0]["failure"]=={"type":"PaymentError","variant":"Declined","sources":["reason","amount"]},edges)
    run(binary,path,multi.replace("Declined(reason, amount)", "Declined(reason, receipt)"),"ERROR_SOURCE")
    graph = run(binary, path, order)
    require(graph["machine"] == "Order", graph)
    require([(s["name"], s["kind"], [(f["type"], f["name"]) for f in s["fields"]])
             for s in graph["states"]] == [
        ("Pending","initial",[("Cart","cart")]),
        ("Paid","ordinary",[("Cart","cart"),("PaymentReceipt","receipt")]),
        ("Shipped","terminal",[("PaymentReceipt","receipt"),("TrackingNumber","tracking")]),
        ("Cancelled","terminal",[("CancellationReason","reason")])], graph)
    require([(e["from"], e["to"]) for e in graph["edges"]] ==
            [("Pending","Paid"),("Pending","Cancelled"),("Paid","Shipped")], graph)
    run(binary, path, "// línea\r\n" + order.replace("\n","\r\n"))
    run(binary, path, "define state_machine Loop as transition A->A; initial state A {} end")
    same=Path(__file__).with_name("join.atto").read_text().split("fnc main",1)[0]
    parallel=run(binary,path,same)["edges"]
    require([e["operation"] for e in parallel]==["pay_card","pay_cash","ship"],parallel)
    for op in ("pay_card","pay_cash"):
        run(binary,path,same.replace(op+": ",""),"DUPLICATE_EDGE")
        run(binary,path,same.replace(op+": Pending -> Paid;",op+": Pending -> Paid where receipt neq 0;"),"DUPLICATE_EDGE")
    for old, new, reason in [
        ("initial state", "state", "MISSING_INITIAL"),
        ("state Paid", "initial state Paid", "MULTIPLE_INITIAL"),
        ("state Paid", "state Pending", "DUPLICATE_STATE"),
        ("Cart cart;", "Cart cart; Other cart;", "DUPLICATE_FIELD"),
        ("-> Paid;", "-> Unknown;", "UNKNOWN_STATE"),
        ("transition Paid", "transition Unknown", "UNKNOWN_STATE"),
        ("transition Paid", "transition Pending -> Paid; transition Paid", "DUPLICATE_EDGE"),
        ("transition Paid", "transition Shipped -> Paid; transition Paid", "TERMINAL_EDGE"),
        ("terminal state Shipped", "state Shipped", "DEAD_END"),
        ("transition Pending -> Cancelled;", "", "UNREACHABLE"),
        ("->", "- >", "SYNTAX"),
        ("Cart cart;", "Cart cart", "SYNTAX"),
        ("Order", "_", "IDENTIFIER"),
        ("Order", "X"*129, "LIMIT"),
        ("Cart cart;", " ".join("T f%d;" % n for n in range(65)), "LIMIT"),
        ("\nend", "\nend trailing", "TRAILING"),
    ]:
        source = order.replace(old, new, 1)
        offset = run(binary, path, source, reason)
        if reason == "UNKNOWN_STATE":
            require(offset == source.index("Unknown"), offset)
    # All directed graphs over A (initial), B (ordinary), C (terminal).
    # Independent transitive closure, including self loops and disconnected cycles.
    pairs = list(itertools.product("ABC",repeat=2))
    accepted = 0
    for mask in range(512):
        edges = [pair for i,pair in enumerate(pairs) if mask & (1 << i)]
        source = "define state_machine M as initial state A {} state B {} terminal state C {} "
        source += "".join(f"transition {a}->{b};" for a,b in edges) + "end"
        reach = set(edges) | {(a,a) for a in "ABC"}
        for k in "ABC":
            reach |= {(a,b) for a,b in pairs if (a,k) in reach and (k,b) in reach}
        starts = {a for a,b in edges}
        reason = None
        if "C" in starts:
            reason = "TERMINAL_EDGE"
        elif any(("A",a) in reach and a not in starts for a in "AB"):
            reason = "DEAD_END"
        elif any(("A",a) not in reach for a in "BC"):
            reason = "UNREACHABLE"
        data = run(binary, path, source, reason)
        if not reason:
            require([(e["from"],e["to"]) for e in data["edges"]] == edges, data)
            accepted += 1
    print(f"8 positive fixtures, 24 diagnostic cases, 512 graphs ({accepted} accepted)")

if __name__ == "__main__":
    with tempfile.TemporaryDirectory() as tmp:
        check(str(Path(sys.argv[1]).resolve(strict=True)), Path(tmp)/"case.atto")
