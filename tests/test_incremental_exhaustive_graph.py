"""Finite exhaustive differential over three ordered declarations.

This tests actual reference-engine evaluation, not a production frontend.
Each of three possible edges is absent, ordinary, or inlined.
"""
import itertools
import unittest
from experiments.incremental_query import QueryEngine
from experiments.incremental_snapshot import encode_snapshot, restore_snapshot

NAMES=("a","b","c")
EDGES=(("b","a"),("c","a"),("c","b"))
GRAPHS=tuple(itertools.product(range(3),repeat=len(EDGES)))
TARGETS=("llvm","wasm")
AUTH=dict(secret=b"e"*32,context="exhaustive-three-declarations")

def facts(graph):
    result={"registry":list(NAMES),**{"toolchain:"+t:t+"@pinned" for t in TARGETS}}
    for n in NAMES:
        result.update({"signature:"+n:"fn() -> int","body:"+n:"return 1",
                       "effects:"+n:[],
                       "calls:"+n:[v for (u,v),mode in zip(EDGES,graph) if u==n and mode],
                       "inlines:"+n:[v for (u,v),mode in zip(EDGES,graph) if u==n and mode==2]})
    return result

def engine(inventory):
    q=QueryEngine()
    for k,v in inventory.items():
        q.set_input(k,v)
    return q

def outputs(q):
    return tuple(q.result("link",t) for t in TARGETS)

def inline_closure(graph, changed):
    result=set(changed)
    while True:
        next_set=result|{u for (u,v),mode in zip(EDGES,graph) if mode==2 and v in result}
        if next_set==result:
            return result
        result=next_set

class ExhaustiveGraphTests(unittest.TestCase):
    def test_all_ordered_graph_transitions_and_semantic_edits(self):
        transitions=edits=0
        for graph in GRAPHS:
            initial=facts(graph)
            q=engine(initial)
            outputs(q)
            data=encode_snapshot(q,**AUTH)
            for next_graph in GRAPHS:
                updated=facts(next_graph)
                # In-memory mutation and restart paths must both match cold.
                warm=engine(initial)
                outputs(warm)
                for k,v in updated.items():
                    warm.set_input(k,v)
                restored=restore_snapshot(data,current_inputs=updated,**AUTH)
                expected=outputs(engine(updated))
                self.assertEqual(outputs(warm),expected,(graph,next_graph,"memory"))
                self.assertEqual(outputs(restored),expected,(graph,next_graph,"restart"))
                transitions+=1
            for name,kind in itertools.product(NAMES,("body","signature","effects")):
                updated=dict(initial)
                updated[kind+":"+name]={"body":"return 2","signature":"fn(int) -> int","effects":["suspends"]}[kind]
                warm=restore_snapshot(data,current_inputs=updated,**AUTH)
                expected=outputs(engine(updated))
                self.assertEqual(outputs(warm),expected,(graph,name,kind))
                typed={name}
                if kind!="body":
                    typed.update(u for (u,v),mode in zip(EDGES,graph) if mode and v==name)
                objects=inline_closure(graph,typed)
                self.assertEqual({n for n in NAMES if warm.computations["typed",n]},typed)
                for target in TARGETS:
                    self.assertEqual({n for n in NAMES if warm.computations["object",target+"\0"+n]},objects)
                edits+=1
        self.assertEqual((transitions,edits),(729,243))
        print("EXHAUSTIVE_REFERENCE|graph_transitions=729|semantic_edits=243|targets=2")
