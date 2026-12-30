# Shared library layering and systems API inventory

Status: proposal, NOT_EXECUTED.

Audit existing core/alloc/std APIs before introducing duplicates. Core: fixed-size arrays, borrowed spans, multidimensional views, checked arithmetic, alignment/layout queries, atomics, portable SIMD and allocation-free algorithms where supported. Alloc: allocator-aware containers, arenas, dynamic views, lazy pipelines and expression fusion. Std: OS resources, FFI adapters, NUMA and profiling. Preserve ownership and isolated actor boundaries. Mini scope requires explicit profile decisions. Produce API inventory, allocation and destruction tests, and target availability matrix.

Tracking: https://github.com/atto-lang/atto-common-source/issues/447
