# Bound hierarchical turns and propagate committed changes into sparse Boolean networks

The transition core uses fixed arrays and returns staged exit/entry records. The caller serializes commits per machine and authenticates the actor, chart and snapshot before restore. The two-region wire profile stores schema and timer flag, then five little-endian u64 fields (actor, epoch, version, time, deadline or zero), then two little-endian u16 leaves. Schema 0 maps the retired Idle 99 to 2. The host must fence the old writer atomically. The allocating graph layer scans dirty flags in topological order, recomputes affected gates and rejects stale batches. Rebuild derived state from the committed image if delivery fails. Tests enumerate 8,192 traces of length six, including the guard boundary. Sorting schedules specialize up to 64 lanes.

Run from this directory with Rust 1.85.1 or newer.

```sh
rustc --edition=2021 -Dwarnings --test suite.rs -o /tmp/transition-suite
/tmp/transition-suite
```
