# Compiler diagnostic bank v1

Run with Python 3.10+ from the repository root. Supply explicit, reviewed
backend manifests. Omit both arguments for a shared-only build.

```sh
python3 diagnostics/test_bank.py
python3 diagnostics/build.py out java=../atto-source.java/diagnostics/extensions.json rs=../atto-source.rs/diagnostics/extensions.json
```

The generator emits an offline JSON catalog for AttoIndex and source constants
for Rust, C++17, Java, C# and TypeScript. Generated constants identify codes.
Their existence says nothing about which checks a compiler implements.

The shared seed mirrors all 100 entries of atto-borrow-checker.rs
src/conformance_v1.rs REGISTRY at the recorded source_revision, including
the constant resolved in src/wire_v1.rs. Retain the checker's classifications.
Adapter, Budget and ModelLimit never establish a language violation.
Families are direct acceptable source verdicts, including a self-reference
for E_PIN_BOUNDARY_TRANSFER. Do not follow them transitively or collapse
them into aliases. Frontend entries are additional spellings observed in both
the Java ownership enum and Rust src/check.rs. This inventory does not change
the language specification or the checker's scoring rules.

Each atto-source.* repository owns diagnostics/extensions.json. Use this shape
with the full inspected compiler commit as source_revision.

```json
{"schema":"atto-diagnostic-catalog-v1","owner":"wasm","source_revision":"aaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaa","definitions":[
  {"code":"E_WASM_EXAMPLE","kind":"Backend","title":"Example limitation","families":[],"legacy":"E_EXAMPLE"}
]}
```

Reserve E_BACKEND_ for the indicated backend. Omit legacy for new codes.
Only the named backend may resolve its old spelling. When promoting a code,
coordinate updates to all manifests and keep old snapshots for historical
interpretation. Never recycle published identities. Review the sorted output
and test actual producer fixtures before claiming parity. The initial version
covers E_ identifiers only. Runtime Error subclasses are a separate domain.

## Multi-diagnostic proposal

The generator now derives severity from E_ (error), W_ (warning), N_ (note),
H_ (hint) and ICE_ (internal_error). These supersede the original E-only
restriction. New entries are proposed tooling vocabulary. Only E_ entries
can participate in checker families. For Rust, legacy.rs provides named
constants for original backend wire spellings during adoption.

observed.json records candidate tokens from selected sources at pinned
revisions. The keys identify atto-source.* repositories. Extract using the
regular expression below. Comments and strings may include examples.
No entry establishes execution, coverage or equivalence.

    \b(?:E|W|N|H|ICE)_[A-Z0-9_]+\b

atto-compiler-diagnostics-v3 retains v2 fields and validation and allows
0–128 items in source-reported order. Reject the compilation exactly when
at least one error or internal_error is present. Each code must match
its severity. No automated edits are authorized by hints. This profile is
opt-in for AttoIndex history only.

## JS and HDL source parity

Run with trusted local checkouts of atto-source.js and atto-source.hdl
and a built atto-index with this catalog. Use the tested revisions below.

```sh
node diagnostics/compiler-parity.mjs ../atto-source.js ../atto-source.hdl ../atto-index.rs/target/debug/atto-index \
  95e011835cbe8d7d121f0ad750926cc7ca070805 87e5ebbaa46f18e04ff5bb2dd292aa74401b913b
```

Ten inputs per compiler exercise accepted controls, removed rt fail and
missing whitespace. Compare structured error codes, never message text.
The adapter supplies v3 envelopes and forwards caller-declared commit IDs.
It does not verify checkout provenance. Positions remain unknown since HDL
reports an offset and JS lacks a structured span here. These checks establish
frontend outcomes and catalog resolution only. They do not execute guests.

The two compiler files embed a subset of diagnostics.mjs for standalone
use. Select the E_REMOVED_RT_FAIL and E_BANG_KEYWORD_WHITESPACE lines and
remove the export prefix when refreshing.

## Native v3 parity

With trusted compiler checkouts and a built AttoIndex, run

```sh
node diagnostics/native-parity.mjs ../atto-source.js ../atto-source.hdl ../atto-index.rs/target/debug/atto-index \
  "$(git -C ../atto-source.js rev-parse HEAD)" "$(git -C ../atto-source.hdl rev-parse HEAD)"
```

The compiler commands produce the reports. The test checks their source
hashes, declared identities, outcomes and code-specific positions with
CRLF and a supplementary Unicode character. It then checks catalog audit,
import and per-backend history, including an unregistered-code mutation.
Run on reviewed clean trees. A revision string alone does not attest a build.

## Check literal coverage

    python3 diagnostics/test_literals.py
    python3 diagnostics/check_literals.py ../atto-source.js ../atto-source.hdl ../atto-source.net ../atto-source.forge ../atto-source.cranelift

Run this command in a checkout containing the listed peer repositories.
Each compiler maintains diagnostics/sources.json as an array of relative
source paths alongside its extensions.json. Add new emitting files there.
The check reports the first file and line of each missing literal. It scans
whole words including comments and test fixtures in those files. Dynamic
codes and files outside the inventory need separate review. Pair this check
with AttoIndex diagnostics audit on actual reports.

## Negative lexical matrix

    python3 diagnostics/negative_gate.py ../atto-index.rs/target/debug/atto-index \
      --reporter js ../atto-source.js/bin/diagnostics-v3.mjs "$JS_REVISION" \
      --reporter rs ../atto-source.rs/target/debug/attoc "$RUST_REVISION" \
      --full --selected-only

Supply a trusted tool path and its independent 40-character revision per
profile. Use the v3 Node scripts for js and hdl, the scalar v3 executable
for forge, attoc for rs, the frontend diagnostics_v3 example for llvm-browser
and llvm-isolated, the native Lexer probe executable for llvm-lexer,
and a compiled LexerDiagnosticsV4 class directory for
java-lexer. For net-lexer use the LexicalProbe executable produced by
atto-source.net/tools/diagnostics-v4/build.py OUTPUT with .NET 10. For
cranelift-frontend use the diagnostics_v4 example built with cargo build
--example diagnostics_v4 in atto-source.cranelift. The runner does not authenticate the executable or revision.

V4 reports must match the expected category, phase and exact UTF-8 byte
span. The removed operation is highlighted as a pair by the .NET and
native LLVM lexers, at the fail identifier by Java and at the rt keyword
by Cranelift. These differences are checked explicitly. Each bang range
includes the adjacent exclamation mark. A source scan with no supported
rejection exits 2 and does not establish successful compilation.

Default smoke mode checks ten lexical errors. Full mode varies leading
and trailing trivia to generate 1,000 distinct source strings across two
codes. The runner checks rejection, identity, catalog membership and files
left in a fresh working directory. It cannot detect writes outside that
directory or exercise guest execution. Run only trusted reporters.

The default exit is nonzero until all profiles are implemented and pass
the full matrix. Use --selected-only for a local or per-profile check.
Missing profiles remain not_run. Full compiler qualification for Java,
native LLVM, .NET and Cranelift remains pending. Passing a lexical probe alone never
certifies a complete compiler.

### Semantic diagnostics on WebAssembly

Run from this directory with trusted local builds and their actual Git revisions.

```sh
python3 semantic_gate.py "$INDEX" --rs "$ATTOC" "$RS_SHA" --llvm "$LLVM_V3" "$LLVM_SHA"
```

Use the Rust attoc CLI and the LLVM frontend diagnostics_v3 example. Each
revision is caller-supplied. The check binds each report to its source and
declared compiler identity, but cannot attest how the executable was built.
Eight programs cover return types, unresolved names, immutable reassignment,
class ownership transfer, warning order and accepted controls. Rust browser,
LLVM browser and LLVM isolated must all pass. The combined atto-index audit
must count 24 reports and 22 diagnostics. The valid class transfer is accepted on both
browser profiles. Isolated core forbids heap allocation and must report
`E_ISOLATED_CORE_PROFILE` there, while a moved read still fails earlier with
`E_MOVED`. This checks class moves by binding.
Explicit scalar take, native targets and other backends remain outside this suite.
