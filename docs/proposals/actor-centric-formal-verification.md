# Verifying programs one actor at a time: libraries

AI-assisted draft. The proposal, what is already proved and what is not are in
[atto-spec](https://github.com/atto-lang/atto-spec/blob/main/docs/proposals/actor-centric-formal-verification.md).
This page covers library work only.

Libraries can offer these once the specification has agreed syntax and types:

- Types for actor invariants, message conditions and typed protocols.
- Data types for verification results and, later, proof receipts, with one
  canonical encoding and an interface for an independent checker.
- Example programs: a `serial` till, and an ordinary one that goes wrong because
  it trusts a value read before an `await`. Runnable versions are in
  [`fixtures/actor-turns`](https://github.com/atto-lang/atto-platform-conformance/tree/main/fixtures/actor-turns).

A runtime check is not a proof, and library types must say which one they are.
Enforcement belongs in the compiler, not here. Nothing on this page is built.
