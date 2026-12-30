# Callable registry v1

Each Fnc entry describes a referenceable library operation. The final element is its result. P denotes an ordered parameter list, H the open slots in source order, and Product a tuple or exact labeled record. These are signature patterns. Compiler support for value types and escaping references varies by backend.

Selectors are compiler syntax. A selected operation cannot become a reference or a transformation operand. A terminal call or do may invoke it. Zero arguments require a bang except for the reference operator. Completed callable results can be transformed again.

Run `python3 project.py OUT` to generate both name tables under a staging directory. Copy the mjs file to atto-source.js and the rs file to atto-source.rs at their respective relative paths. Stage both compiler files under OUT and run `python3 project.py OUT --check` to detect drift. Signature validation and executable behavior remain compiler responsibilities.
