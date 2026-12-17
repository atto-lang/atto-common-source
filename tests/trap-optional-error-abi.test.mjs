import test from 'node:test';
import assert from 'node:assert/strict';
import {readFileSync} from 'node:fs';
const read = path => JSON.parse(readFileSync(new URL(path,import.meta.url),'utf8'));
const c = read('../contracts/v1/trap-optional-error-abi.json');
const numeric = read('../contracts/library/v1/numeric-errors.json');
const native = read('../contracts/v1/numeric-error-abi.json');
test('proposed nominal identity is disjoint from pinned numeric identities and ranges',()=>{
  assert.equal(c.status,'PROPOSED_NOT_BACKEND_PROOF');
  assert.equal(c.errors.length,1);
  const e=c.errors[0];
  assert.equal(e.type,'NoneError'); assert.equal(e.parent,'Error');
  assert.equal(e.code,131073); assert.equal(Number(e.hex),e.code);
  assert.ok(e.code>=c.proposed_range.start&&e.code<=c.proposed_range.end);
  assert.ok(!Object.values(numeric.error_abi_v1.codes).includes(e.code));
  for(const r of native.ranges) assert.ok(c.proposed_range.end<r.start||c.proposed_range.start>r.end);
  assert.ok(!native.errors.some(n=>n.code===e.code));
});
test('None normalization is returned data, not an exceptional slot or trace',()=>{
  const e=c.errors[0];
  assert.equal(e.representation,'Result.Err'); assert.equal(e.effect_slot_action,'none');
  assert.equal(e.implicit_trace,false); assert.equal(e.implicit_payload,false);
  assert.equal(e.identity,'fresh_guest_error_per_absence');
  assert.equal(c.rules.preserve_form,'trap!?'); assert.equal(c.rules.preserve_none,'Ok(None)');
  assert.equal(c.rules.default_none,'Err(NoneError)');
  assert.equal(c.rules.terminal_effects,'bypass');
  assert.equal(c.rules.existing_err,'retain_original_identity');
  assert.equal(c.rules.throw,'retain_original_identity');
  assert.ok(c.rules.distinct_from.includes('OptionUnwrapError'));
  assert.equal(c.rules.wire_catalog,'not_registered_in_std_error_v1');
});

// Reference publication classifier, not a production runtime or wire-code allocator.
function classifyPublication(name, code, registry, candidate) {
  if (typeof name !== "string" || !Number.isInteger(code) || code <= 0 || code > 0xffffffff) return "INVALID";
  const entries=Object.entries(registry);
  if (new Set(entries.map(e=>e[1])).size!==entries.length) return "INVALID_REGISTRY";
  const owner=entries.find(e=>e[1]===code);
  if (owner) return owner[0]===name?"REGISTERED_IDENTITY_ONLY":"COLLISION";
  if (Object.hasOwn(registry,name)) return "REASSIGNMENT";
  if (candidate.some(e=>e.code===code&&e.type!==name)) return "CANDIDATE_COLLISION";
  return "UNREGISTERED";
}

test('unwrap compatibility codes collide with reserved numeric identities',()=>{
  const codes=numeric.error_abi_v1.codes;
  const proposed=c.errors;
  const vectors=[
  [
    "OptionUnwrapError",
    65539,
    "COLLISION"
  ],
  [
    "ResultUnwrapError",
    65540,
    "COLLISION"
  ],
  [
    "InexactConversionError",
    65539,
    "REGISTERED_IDENTITY_ONLY"
  ],
  [
    "NumericRangeError",
    65540,
    "REGISTERED_IDENTITY_ONLY"
  ],
  [
    "NoneError",
    131073,
    "UNREGISTERED"
  ],
  [
    "OptionUnwrapError",
    131073,
    "CANDIDATE_COLLISION"
  ],
  [
    "NumericRangeError",
    131074,
    "REASSIGNMENT"
  ],
  [
    "OptionUnwrapError",
    131074,
    "UNREGISTERED"
  ],
  [
    "Error",
    0,
    "INVALID"
  ],
  [
    "Error",
    4294967296,
    "INVALID"
  ],
  [
    "Error",
    1.5,
    "INVALID"
  ]
];
  for(const [name,code,expected] of vectors) assert.equal(classifyPublication(name,code,codes,proposed),expected,`${name}:${code}`);
  assert.equal(classifyPublication('Other',42,{...codes,Duplicate:65539},proposed),'INVALID_REGISTRY');
});
