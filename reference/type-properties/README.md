# Representation evidence v1

Run `node --test reference/type-properties/properties.test.mjs` with Node 22+.
Host model for atto-spec #966. Only pass trusted resolved IR. The compiler
must have checked target size, alignment and array lengths and classified
plain records as free of identity, invariants, hooks and pinning. Primitive
names here are reserved resolved IDs. No source declarations are accepted.
The semantic flag requires an independently verified plan for this exact
operation. A semantic result retains that plan without substituting memcpy.
No guest frontend, layout engine, executable lowering or backend parity is
claimed. Assertions and generic obligations both call check after substitution.
