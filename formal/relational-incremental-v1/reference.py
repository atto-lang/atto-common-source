"""Synchronous bounded incremental index reference, not Atto runtime implementation."""
from bisect import bisect_left, bisect_right, insort
from dataclasses import dataclass
MIN, MAX = -(1 << 63), (1 << 63) - 1

class Rejected(ValueError): pass

def i64(x):
    if type(x) is not int or not MIN <= x <= MAX: raise Rejected('integer')
    return x

def row(p, k):
    return i64(p), i64(k)

@dataclass(frozen=True)
class State:
    generation: int
    next_id: int
    rows: tuple  # (id, prefix, key), in stable insertion order
    entries: tuple  # (prefix, key, id)

class Table:
    def __init__(self, capacity=4, limit=MAX):
        if type(capacity) is not int or not 0 <= capacity <= MAX: raise Rejected('capacity')
        if type(limit) is not int or not 0 <= limit <= MAX: raise Rejected('limit')
        self.capacity, self.limit = capacity, limit
        self._state = State(0, 0, (), ())
        self._snapshot = object()
    def snapshot(self):
        return self._snapshot
    def state(self):
        return self._state
    def query(self, token, p, lo, hi):
        if token is not self._snapshot: raise Rejected('snapshot')
        p, lo, hi = i64(p), i64(lo), i64(hi)
        if lo > hi: return ()
        entries = self._state.entries
        start = bisect_left(entries, (p, lo, 0))
        end = bisect_right(entries, (p, hi, MAX))
        return tuple(sorted(e[2] for e in entries[start:end]))
    def commit(self, token, operations):
        if token is not self._snapshot: raise Rejected('snapshot')
        if type(operations) is not tuple or not 1 <= len(operations) <= 8: raise Rejected('batch')
        old = self._state
        if old.generation >= self.limit: raise Rejected('generation exhausted')
        rows = {i:(p,k) for i,p,k in old.rows}
        entries = list(old.entries)
        next_id = old.next_id
        def remove_entry(rid):
            p, k = rows[rid]
            entry = (p, k, rid)
            pos = bisect_left(entries, entry)
            if pos == len(entries) or entries[pos] != entry:
                raise Rejected('index invariant')
            entries.pop(pos)
        for op in operations:
            if type(op) is not tuple or not op or type(op[0]) is not str: raise Rejected('operation')
            if op[0] == 'insert' and len(op) == 3:
                p,k = row(*op[1:])
                if len(rows) >= self.capacity or next_id >= self.limit: raise Rejected('capacity/id')
                rows[next_id] = p,k
                insort(entries, (p, k, next_id))
                next_id += 1
            elif op[0] == 'update' and len(op) == 4:
                rid = i64(op[1]); p,k = row(*op[2:])
                if rid not in rows: raise Rejected('absent')
                remove_entry(rid)
                rows[rid] = p,k
                insort(entries, (p, k, rid))
            elif op[0] == 'delete' and len(op) == 2:
                rid = i64(op[1])
                if rid not in rows: raise Rejected('absent')
                remove_entry(rid)
                del rows[rid]
            else: raise Rejected('operation')
        # All validation/allocation before publication. No external effects.
        new_rows = tuple((i,p,k) for i,(p,k) in sorted(rows.items()))
        new_entries = tuple(entries)
        new = State(old.generation+1, next_id, new_rows, new_entries)
        new_token = object()
        # Synchronous single owner; no interleaving between these assignments.
        self._state, self._snapshot = new, new_token
        return new_token
