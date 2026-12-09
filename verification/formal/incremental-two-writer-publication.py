"""Bounded two-writer atomic publication reference; not compiler/SQLite refinement."""
from collections import deque
from dataclasses import dataclass, replace

MAX_REV = 3
IDLE, BUILD, DONE, ABORT = range(4)

@dataclass(frozen=True)
class Writer:
    phase: int = IDLE
    base: int = -1
    roots: int = 0

@dataclass(frozen=True)
class State:
    revision: int
    root_a: int = -1
    root_b: int = -1
    writers: tuple[Writer, Writer] = (Writer(), Writer())

ACTIONS = ('start', 'root_a', 'root_b', 'publish', 'abort')
MUTANTS = ('stale_cas', 'partial_build', 'wrap_revision', 'split_roots', 'replay_done',
           'wrong_base', 'wrong_root', 'ignore_abort', 'root_before_start', 'lose_completed_roots')


def transition(s, who, action, mutant=None):
    w = s.writers[who]
    def changed(new, **kwargs):
        writers = list(s.writers)
        writers[who] = new
        return replace(s, writers=tuple(writers), **kwargs)
    if action == 'start' and w.phase == IDLE:
        return changed(Writer(BUILD, 0 if mutant == 'wrong_base' else s.revision, 0))
    if action in ('root_a', 'root_b') and (w.phase == BUILD or (mutant == 'root_before_start' and w.phase == IDLE)):
        bit = 1 if action == 'root_a' else 2
        if mutant == 'wrong_root':
            bit = 3 ^ bit
        return changed(replace(w, roots=w.roots | bit))
    if action == 'abort' and w.phase == BUILD:
        return s if mutant == 'ignore_abort' else changed(replace(w, phase=ABORT))
    if action == 'publish':
        phase_ok = w.phase == BUILD or (mutant == 'replay_done' and w.phase == DONE)
        base_ok = w.base == s.revision or mutant == 'stale_cas' or (mutant == 'replay_done' and w.phase == DONE)
        roots_ok = w.roots == 3 or (mutant == 'partial_build' and w.roots != 0)
        limit_ok = s.revision < MAX_REV or mutant == 'wrap_revision'
        if phase_ok and base_ok and roots_ok and limit_ok:
            return changed(replace(w, phase=DONE, roots=0 if mutant == 'lose_completed_roots' else w.roots), revision=(s.revision+1) % (MAX_REV+1),
                           root_a=who, root_b=s.root_b if mutant == 'split_roots' else who)
    return s


def oracle(s, who, action, t):
    w = s.writers[who]
    # Independent observable contract: one atomic revision/roots update iff all admission facts hold.
    admitted = (action == 'publish' and w.phase == BUILD and w.roots == 3
                and w.base == s.revision and s.revision < MAX_REV)
    old_pub = (s.revision, s.root_a, s.root_b)
    new_pub = (t.revision, t.root_a, t.root_b)
    if admitted:
        if new_pub != (s.revision+1, who, who) or t.writers[who].phase != DONE:
            return 'accepted publication not atomic'
    elif new_pub != old_pub:
        return 'unadmitted publication changed public state'
    if t.root_a != t.root_b:
        return 'mixed roots'
    if t.writers[1-who] != s.writers[1-who]:
        return 'peer writer changed'
    if action == 'publish' and not admitted and t != s:
        return 'denied publication changed private state'
    if w.phase in (DONE, ABORT) and t != s:
        return 'terminal writer changed'
    # Check all private transitions, not just publication and terminal stutter.
    expected = (w.phase, w.base, w.roots)
    if action == 'start' and w.phase == IDLE:
        expected = (BUILD, s.revision, 0)
    elif w.phase == BUILD:
        if action == 'root_a':
            expected = (BUILD, w.base, w.roots | 1)
        elif action == 'root_b':
            expected = (BUILD, w.base, w.roots | 2)
        elif action == 'abort':
            expected = (ABORT, w.base, w.roots)
        elif admitted:
            expected = (DONE, w.base, 3)
    actual = t.writers[who]
    if (actual.phase, actual.base, actual.roots) != expected:
        return 'private writer transition mismatch'
    return None


def explore(mutant=None):
    initial = [State(revision=i) for i in range(MAX_REV+1)]
    todo = deque((s, ()) for s in initial)
    seen = set(initial)
    transitions = published = stale = incomplete = exhausted = aborted = 0
    while todo:
        s, history = todo.popleft()
        for who in range(2):
            for action in ACTIONS:
                t = transition(s, who, action, mutant)
                transitions += 1
                trace = history + ((who, action),)
                error = oracle(s, who, action, t)
                if error:
                    return (error, trace, s.revision)
                if action == 'publish':
                    w = s.writers[who]
                    published += t.revision != s.revision
                    stale += w.phase == BUILD and w.roots == 3 and w.base != s.revision
                    incomplete += w.phase == BUILD and w.roots != 3
                    exhausted += w.phase == BUILD and w.roots == 3 and w.base == s.revision and s.revision == MAX_REV
                    aborted += w.phase == ABORT
                if t not in seen:
                    seen.add(t)
                    todo.append((t, trace))
    return (len(seen), transitions, published, stale, incomplete, exhausted, aborted)


def main():
    baseline = explore()
    if baseline != (430, 4300, 58, 6, 252, 20, 336):
        raise SystemExit(f'baseline failed or vacuous: {baseline}')
    print('TWO_WRITER_PUBLICATION_PASS', *baseline)
    for name in MUTANTS:
        result = explore(name)
        if not isinstance(result[0], str):
            raise SystemExit(f'undetected mutant: {name}: {result}')
        print('PUBLICATION_MUTANT', name, result)


if __name__ == '__main__':
    main()
