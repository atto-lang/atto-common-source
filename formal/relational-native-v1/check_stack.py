"""Bounded host frame accounting for the capacity-64 profile, not whole-stack proof."""
import json
import pathlib
import subprocess
import sys

p = pathlib.Path(sys.argv[1])
obj = pathlib.Path(sys.argv[2])
rows = []
for line in p.read_text().splitlines():
    symbol, size, qualifier = line.rsplit('\t', 2)
    if qualifier not in ('static', 'dynamic,bounded') or not size.isdecimal():
        raise RuntimeError('unbounded or unknown frame: ' + line)
    rows.append((symbol, int(size), qualifier))
for name in ('bounded_commit_64', 'bounded_query_64', 'bounded_cursor_open_64', 'bounded_cursor_next_64'):
    if sum(name in symbol for symbol, _, _ in rows) != 1:
        raise RuntimeError('missing/ambiguous frame: ' + name)
if max(size for _, size, _ in rows) > 3584 or sum(size for _, size, _ in rows) > 4608:
    raise RuntimeError('capacity-64 compiler frame budget exceeded')
undefined = subprocess.check_output(['nm', '-u', str(obj)], text=True)
if any(line.split()[-1] not in ('memcpy', 'memset', 'memmove') for line in undefined.splitlines() if line.strip()):
    raise RuntimeError('unexpected external symbol: ' + undefined)
print(json.dumps({'frames': len(rows), 'largest_reported_frame': max(s for _, s, _ in rows),
                  'sum_reported_frames': sum(s for _, s, _ in rows),
                  'bounded_dynamic_frames': sum(q == 'dynamic,bounded' for _, _, q in rows),
                  'scope': 'HOST_COMPILER_REPORTED_FRAMES_ONLY'}, sort_keys=True))
