# Coordination fixtures

scalar.atto exercises the proposed built-in selectors. It requires compiler
adoption of both modules. No execution result is implied by source checks.

quorum_margin.atto isolates the arithmetic for backends supporting only
signed integer functions. Its precondition is 0 <= votes <= members and
members > 0. Positive margin means a strict majority. Callers must verify
identity, membership, uniqueness and count bounds separately. The margin
cannot grant authority. This fixture does not import the standard library.

From this directory run either command with the matching backend checkout.

    node parity.mjs /path/to/atto-source.js --js-only
    node parity.mjs /path/to/atto-source.js /path/to/atto-mini

The second command also needs a native Linux C compiler. It compiles the
same input to an object and compares all outputs with generated ESM and a
widened integer oracle. The C driver only marshals values. No actor, storage
or consensus runtime is exercised here.
