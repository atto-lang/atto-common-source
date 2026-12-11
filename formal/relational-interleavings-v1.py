"""Bounded publication schedules and deterministic tests of the host reference."""
from itertools import permutations
from threading import Barrier, Event, Thread, current_thread
import importlib.util
import json
from pathlib import Path
import sys

spec = importlib.util.spec_from_file_location('relational_publication', Path(__file__).with_name('relational-publication-v1.py'))
mod = importlib.util.module_from_spec(spec)
sys.modules[spec.name] = mod
spec.loader.exec_module(mod)
Table, Rejected = mod.Table, mod.Rejected

# Five operations, each with capture then finish. Every legal order exactly once.
def schedules(prefix=(), begun=0, ended=0):
    if ended == 31:
        yield prefix
        return
    for i in range(5):
        bit = 1 << i
        if not begun & bit:
            yield from schedules(prefix + (2*i,), begun | bit, ended)
        elif not ended & bit:
            yield from schedules(prefix + (2*i+1,), begun, ended | bit)


def model(events, valid, recheck=True):
    publication = -1
    captured = [False]*5
    outcomes = [None]*5
    for event in events:
        i, phase = divmod(event, 2)
        if phase == 0:
            captured[i] = publication == -1
        elif i < 3:
            if captured[i] and valid & (1 << i) and (publication == -1 or not recheck):
                publication = i
                outcomes[i] = 'commit'
            else:
                outcomes[i] = 'reject'
        else:
            outcomes[i] = 'old' if captured[i] else 'reject'
    return publication, outcomes


def oracle(events, valid):
    # Earliest valid writer's finish is the only possible publication.
    positions = {event: n for n, event in enumerate(events)}
    candidates = [i for i in range(3) if valid & (1 << i)]
    winner = min(candidates, key=lambda i: positions[2*i+1]) if candidates else -1
    cutoff = positions[2*winner+1] if winner >= 0 else len(events)
    return winner, ['commit' if i == winner else 'reject' for i in range(3)] + [
        'old' if positions[2*i] < cutoff else 'reject' for i in (3, 4)]


def bounded():
    count = histories = mutant = 0
    for events in schedules():
        count += 1
        for valid in (0, 1, 3, 7):
            expected = oracle(events, valid)
            assert model(events, valid) == expected
            mutant += model(events, valid, False) != expected
            histories += 1
    assert count == 113400 and histories == 453600 and mutant > 0
    return count, histories, mutant


class GatedTable(Table):
    def __init__(self):
        super().__init__(capacity=4)
        self.captured = Barrier(6)
        self.release = [Event() for _ in range(5)]
    def read(self, token):
        state = super().read(token)
        name = current_thread().name
        if name.startswith('relational-test-'):
            i = int(name.rsplit('-', 1)[1])
            self.captured.wait(timeout=5)
            if not self.release[i].wait(timeout=5):
                raise RuntimeError('release timeout')
        return state


def deterministic():
    rounds = stale = readers = commits = failures = 0
    for order in permutations(range(5)):
        for valid in (0, 1, 7):
            t = GatedTable()
            token = t.snapshot()
            initial = t.read(token)
            outcomes = [None]*5
            done = [Event() for _ in range(5)]
            def operation(i):
                try:
                    if i < 3:
                        batch = (('insert', 0, i),) if valid & (1 << i) else (('delete', 99),)
                        t.commit(token, batch)
                        outcomes[i] = 'commit'
                    else:
                        assert t.query(token, 0, -10, 10) == ()
                        outcomes[i] = 'old'
                except Rejected:
                    outcomes[i] = 'reject'
                except BaseException as exc:
                    outcomes[i] = exc
                finally:
                    done[i].set()
            threads = [Thread(target=operation, args=(i,), name=f'relational-test-{i}', daemon=True) for i in range(5)]
            for thread in threads: thread.start()
            t.captured.wait(timeout=5)
            for i in order:
                t.release[i].set()
                assert done[i].wait(timeout=5)
            for thread in threads:
                thread.join(timeout=5)
                assert not thread.is_alive()
            winner = next((i for i in order if i < 3 and valid & (1 << i)), -1)
            expected = ['commit' if i == winner else 'reject' for i in range(3)] + ['old', 'old']
            assert outcomes == expected, (order, valid, outcomes)
            state = t.read(t.snapshot())
            if winner < 0:
                assert state is initial and t.snapshot() is token
                failures += 1
            else:
                assert state.generation == state.next_id == 1 and state.rows == ((0, 0, winner),)
                try: t.read(token)
                except Rejected: stale += 1
                else: raise AssertionError('old token admitted')
                commits += 1
            readers += 2
            rounds += 1
    assert rounds == 360 and commits == 240 and failures == 120
    return dict(thread_rounds=rounds, operations=rounds*5, successful_publications=commits,
                all_invalid_rounds=failures, retained_readers=readers, stale_rejections=stale)


if __name__ == '__main__':
    count, histories, mutant = bounded()
    print(json.dumps(dict(schedules=count, histories=histories, missing_recheck_mutant_divergences=mutant,
                          **deterministic()), sort_keys=True))
