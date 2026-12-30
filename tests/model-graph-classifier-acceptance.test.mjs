// Acceptance evidence for the Classifier snippet in
// contracts/v1/model-graph/fixtures/accept_classifier.ores:
//   define model Classifier as Dense(784, 512) ReLU() Dense(512, 10) end
// Host-only typed-graph admission via the source-free oracle; nothing here
// demonstrates a working compiler or runtime (executedGuest/executable stay
// false). The graph is the honest typed form of the syntax: the weight
// matrices are explicit input nodes so the gradient targets are real
// stop-grad leaves, and the Dense dimensions are also carried as canonical
// i64 constArgs matching the written syntax.
//
// Ops are registered per shape because the oracle matches a parent's output
// port against the consuming op's declared input port: one shared `input` op
// cannot serve [784], [784, 512] and [512, 10], and one shared `dense` op
// cannot serve both Dense layers.
import test from "node:test";
import assert from "node:assert/strict";
import { admitModelGraph as admit, ModelAdmissionError } from "../experiments/model_graph_admission.mjs";

const F64 = Object.freeze({ dtype: "f64", layout: "contiguous" });
const PURE_STATIC = Object.freeze({ freestanding: true, allocation: "none", deterministic: true });
const DIGEST = "a".repeat(64);

const shape = (...dims) => Object.freeze([...dims]);

function op(inputs, output, extra = {}) {
  return Object.freeze({
    inputs: Object.freeze(inputs.map((x) => Object.freeze(x))),
    output: Object.freeze(output),
    effect: "pure",
    vjp: false,
    scratchBytes: 0,
    abi: "v1",
    implDigest: DIGEST,
    provenance: "verified-ores",
    constKinds: Object.freeze([]),
    profile: PURE_STATIC,
    ...extra,
  });
}

// Dense(rows, cols): activation [rows] and weight matrix [rows, cols] in,
// [cols] out, two canonical i64 dimension constArgs, VJP-able.
const denseOp = (rows, cols) =>
  op(
    [
      { ...F64, shape: shape(rows) },
      { ...F64, shape: shape(rows, cols) },
    ],
    { ...F64, shape: shape(cols) },
    { vjp: true, constKinds: Object.freeze(["i64", "i64"]) }
  );

const reluOp = (dim) => op([{ ...F64, shape: shape(dim) }], { ...F64, shape: shape(dim) }, { vjp: true });

// Per-shape input ops: sample [784], w1 [784, 512], w2 [512, 10].
const inputSample = () => op([], { ...F64, shape: shape(784) });
const inputW1 = () => op([], { ...F64, shape: shape(784, 512) });
const inputW2 = () => op([], { ...F64, shape: shape(512, 10) });

const BASE_OPS = Object.freeze({
  input784: inputSample(),
  input784x512: inputW1(),
  input512x10: inputW2(),
  dense784x512: denseOp(784, 512),
  relu512: reluOp(512),
  dense512x10: denseOp(512, 10),
});

// The oracle requires a plain Map instance for the registry.
const registry = (overrides = {}) => new Map(Object.entries({ ...BASE_OPS, ...overrides }));

const i64 = (v) => Object.freeze({ kind: "i64", value: v });

const NODES = Object.freeze([
  Object.freeze({ id: "sample", op: "input784", inputs: Object.freeze([]), constArgs: Object.freeze([]) }),
  Object.freeze({ id: "w1", op: "input784x512", inputs: Object.freeze([]), constArgs: Object.freeze([]) }),
  Object.freeze({ id: "w2", op: "input512x10", inputs: Object.freeze([]), constArgs: Object.freeze([]) }),
  Object.freeze({ id: "dense1", op: "dense784x512", inputs: Object.freeze(["sample", "w1"]), constArgs: Object.freeze([i64("784"), i64("512")]) }),
  Object.freeze({ id: "relu1", op: "relu512", inputs: Object.freeze(["dense1"]), constArgs: Object.freeze([]) }),
  Object.freeze({ id: "logits", op: "dense512x10", inputs: Object.freeze(["relu1", "w2"]), constArgs: Object.freeze([i64("512"), i64("10")]) }),
]);

const GRAPH = Object.freeze({ name: "Classifier", nodes: NODES, outputs: Object.freeze(["logits"]) });

const GRADIENT = Object.freeze({ outputs: Object.freeze(["logits"]), targets: Object.freeze(["sample", "w1", "w2"]) });

// Byte accounting (per node: outputBytes + scratchBytes):
//   dense1: 512*8 = 4096; relu1: 512*8 = 4096; logits: 10*8 = 80;
//   inputs: 784*8 + 784*512*8 + 512*10*8 = 6272 + 3211264 + 40960 = 3222496.
// Total upperBoundBytes = 3222496 + 4096 + 4096 + 80 = 3266768.
const EXACT_BUDGET = 3_266_768;

function expectCode(fn, code) {
  assert.throws(fn, (err) => {
    assert.ok(err instanceof ModelAdmissionError, `expected ModelAdmissionError, got ${err}`);
    assert.equal(err.code, code);
    return true;
  });
}

test("Classifier forward graph is admitted", () => {
  const result = admit(GRAPH, registry(), { maxBytes: EXACT_BUDGET });
  assert.equal(result.graphName, "Classifier");
  assert.equal(result.nodes, 6);
  assert.equal(result.edges, 5);
  assert.equal(result.staticArgs, 4);
  assert.equal(result.maxPathDepth, 4);
  assert.equal(result.upperBoundBytes, EXACT_BUDGET);
  assert.equal(result.executedGuest, false);
  assert.equal(result.executable, false);
  assert.deepEqual(result.capabilities, {
    freestandingEligible: true,
    noDynamicAllocation: true,
    deterministic: true,
  });
  assert.deepEqual(result.implementationTrace, [
    "input784@v1#" + DIGEST + ":verified-ores",
    "input784x512@v1#" + DIGEST + ":verified-ores",
    "input512x10@v1#" + DIGEST + ":verified-ores",
    "dense784x512@v1#" + DIGEST + ":verified-ores",
    "relu512@v1#" + DIGEST + ":verified-ores",
    "dense512x10@v1#" + DIGEST + ":verified-ores",
  ]);
});

test("default byte budget rejects the Classifier graph", () => {
  // Default maxBytes is 65536; w1 alone is 784*512*8 = 3,211,264 bytes.
  expectCode(() => admit(GRAPH, registry()), "MODEL_MEMORY_BUDGET");
});

test("exact byte budget is the tightest admissible bound", () => {
  expectCode(() => admit(GRAPH, registry(), { maxBytes: EXACT_BUDGET - 1 }), "MODEL_MEMORY_BUDGET");
  const result = admit(GRAPH, registry(), { maxBytes: EXACT_BUDGET });
  assert.equal(result.upperBoundBytes, EXACT_BUDGET);
});

test("one-forward-one-backward gradient path is admitted", () => {
  const result = admit(GRAPH, registry(), { maxBytes: EXACT_BUDGET, gradient: GRADIENT });
  assert.equal(result.graphName, "Classifier");
  // Reverse traversal touches: logits->(relu1, w2), relu1->dense1,
  // dense1->(sample, w1). Leaf targets w2/sample/w1 stop the walk.
  assert.equal(result.gradientEdges, 5);
});

test("gradient traversal fails closed without a VJP", () => {
  const noReluVjp = registry({ relu512: reluOpNoVjp() });
  expectCode(
    () => admit(GRAPH, noReluVjp, { maxBytes: EXACT_BUDGET, gradient: GRADIENT }),
    "MODEL_MISSING_VJP"
  );
  // Forward-only admission is unaffected by the missing VJP.
  assert.doesNotThrow(() => admit(GRAPH, noReluVjp, { maxBytes: EXACT_BUDGET }));
});

function reluOpNoVjp() {
  return op([{ ...F64, shape: shape(512) }], { ...F64, shape: shape(512) }, { vjp: false });
}

test("Dense dimension constArgs must match the op signature arity", () => {
  const badArity = Object.freeze([
    ...NODES.slice(0, 3),
    Object.freeze({ id: "dense1", op: "dense784x512", inputs: Object.freeze(["sample", "w1"]), constArgs: Object.freeze(["784"]) }),
    ...NODES.slice(4),
  ]);
  const graph = Object.freeze({ name: "Classifier", nodes: badArity, outputs: Object.freeze(["logits"]) });
  expectCode(() => admit(graph, registry(), { maxBytes: EXACT_BUDGET }), "MODEL_CONST_ARITY_MISMATCH");
});

test("swapped weight matrices fail the port shape check", () => {
  // dense784x512 expects activation [784] then weight [784, 512]; feeding
  // w1 first and sample second must fail closed.
  const swapped = Object.freeze([
    ...NODES.slice(0, 3),
    Object.freeze({ id: "dense1", op: "dense784x512", inputs: Object.freeze(["w1", "sample"]), constArgs: Object.freeze([i64("784"), i64("512")]) }),
    ...NODES.slice(4),
  ]);
  const graph = Object.freeze({ name: "Classifier", nodes: swapped, outputs: Object.freeze(["logits"]) });
  expectCode(() => admit(graph, registry(), { maxBytes: EXACT_BUDGET }), "MODEL_PORT_SHAPE_MISMATCH");
});