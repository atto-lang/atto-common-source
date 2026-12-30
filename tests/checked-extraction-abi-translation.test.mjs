// Bounded candidate translation reference, not a runtime or wire implementation.
import test from 'node:test';
import assert from 'node:assert/strict';
import {readFileSync} from 'node:fs';
const read=path=>JSON.parse(readFileSync(new URL(path,import.meta.url),'utf8'));
const registry=read('../contracts/v1/trap-optional-error-abi.json');
const numeric=read('../contracts/library/v1/numeric-errors.json');
const native=read('../contracts/v1/numeric-error-abi.json');

function translate(v, registry, mutation="") {
  // trusted denotes an already authenticated compiler/runtime producer in this model;
  // it is NOT a user-provided flag or a production authentication mechanism.
  if ((!v.trusted && mutation!=="omit_trust") || (v.effect!=="throw" && mutation!=="omit_effect")) return null;
  const kinds=registry.checked_extraction_candidate.errors;
  const option=kinds.find(e=>e.type==="OptionUnwrapError"), result=kinds.find(e=>e.type==="ResultUnwrapError");
  let row;
  if (v.profile==="java_compat" || v.profile==="llvm_closed_option" || v.profile==="forge_closed_option") {
    if(v.code===65539&&(v.kind===option.type||mutation==="code_only"))row=option;
    else if(v.profile==="java_compat"&&v.code===65540&&v.kind===result.type)row=result;
  }
  if(!row)return null;
  if(row===option && v.hasPayload && mutation!=="allow_option_payload")return null;
  if(row===result && (!v.hasPayload || (!v.owned && mutation!=="omit_ownership")))return null;
  return {kind:row.type,code:row.code,effect:"throw",payload:row===result?(mutation==="lose_identity"?{}:v.payload):null,status:"CANDIDATE_ONLY"};
}

function verify(registry, mutation="") {
  const acceptedRows=[
    ["java_compat","OptionUnwrapError",65539,196609,false],
    ["java_compat","ResultUnwrapError",65540,196610,true],
    ["llvm_closed_option","OptionUnwrapError",65539,196609,false],
    ["forge_closed_option","OptionUnwrapError",65539,196609,false]];
  let cases=0,accepted=0,failures=0,first=null;
  for(const profile of ["java_compat","llvm_closed_option","forge_closed_option","numeric","wire","unknown"])
  for(const kind of ["OptionUnwrapError","ResultUnwrapError","NoneError","InexactConversionError","NumericRangeError","Unknown"])
  for(const code of [0,65537,65539,65540,131073,196609,196610,4294967295])
  for(const effect of ["throw","raise","panic","none"])
  for(const trusted of [false,true])
  for(const hasPayload of [false,true])
  for(const owned of [false,true]){
    const payload=Object.freeze({token:42});
    const v={profile,kind,code,effect,trusted,hasPayload,owned,payload};
    const row=acceptedRows.find(r=>r[0]===profile&&r[1]===kind&&r[2]===code&&r[4]===hasPayload);
    const allow=Boolean(row&&trusted&&effect==="throw"&&(!hasPayload||owned));
    const got=translate(v,registry,mutation);
    cases++;if(allow)accepted++;
    const ok=allow?got!==null&&got.kind===kind&&got.code===row[3]&&got.effect==="throw"&&got.payload===(hasPayload?payload:null)&&got.status==="CANDIDATE_ONLY":got===null;
    if(!ok){failures++;first??={profile,kind,code,effect,trusted,hasPayload,owned,allow};}
  }
  return {cases,accepted,failures,first};
}

test('candidate checked extraction range and identities remain disjoint and unregistered',()=>{
 const x=registry.checked_extraction_candidate;
 assert.equal(x.status,'CANDIDATE_UNREGISTERED');
 assert.equal(x.wire_catalog,'not_registered_in_std_error_v1');
 assert.equal(x.publication,'blocked_pending_independent_registry_review_and_backend_qualification');
 assert.deepEqual(x.errors.map(e=>[e.type,e.code,e.effect,e.payload]),[['OptionUnwrapError',196609,'throw','none'],['ResultUnwrapError',196610,'throw','original_E_identity']]);
 const all=[...registry.errors,...x.errors];
 assert.equal(new Set(all.map(e=>e.code)).size,all.length);
 assert.equal(new Set(all.map(e=>e.type)).size,all.length);
 for(const e of x.errors){assert.equal(Number(e.hex),e.code);assert.ok(e.code>=x.proposed_range.start&&e.code<=x.proposed_range.end);}
 for(const r of [...native.ranges,registry.proposed_range])assert.ok(x.proposed_range.end<r.start||x.proposed_range.start>r.end);
 for(const e of all){assert.ok(!Object.values(numeric.error_abi_v1.codes).includes(e.code));assert.ok(!native.errors.some(n=>n.code===e.code));}
});
test('exhaustive finite profile translation contract',()=>assert.deepEqual(verify(registry),{"cases":9216,"accepted":7,"failures":0,"first":null}));
for(const m of ["omit_trust","omit_effect","code_only","allow_option_payload","omit_ownership","lose_identity"])test('reject weakened translation: '+m,()=>assert.ok(verify(registry,m).failures>0));
