# Reverse dependency admission

A sequential reference engine keeps a reverse index of successful direct query
edges. Input changes mark exactly the reverse-reachable closure dirty; unrelated
cached queries need no revalidation. Red-green verification still compares
semantic fingerprints, so conservative dirtiness need not imply recomputation.
Only successful recomputations replace both edge directions. Failed computations
retain the old graph and remain dirty. Obsolete invalid edges may trigger a
recomputation of the current query; still-required invalid edges fail normally.
This is not a durable, concurrent or production compiler cache. Persistence must
validate forward/reverse consistency, bound graph size, authenticate the snapshot
and publish atomically with the corresponding compiler witnesses.
