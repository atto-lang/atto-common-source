import test from "node:test";
import assert from "node:assert/strict";
import {convertI64,encloseI64} from "./affine-conversions.mjs";
const unit=(kind,role,n=1n,d=1n,origin=[0n,1n])=>({kind,role,scale:[n,d],origin});
const kelvin=unit("Temperature","point"),celsius=unit("Temperature","point",1n,1n,[27315n,100n]);
const fahrenheit=unit("Temperature","point",5n,9n,[45967n,180n]);
const deltaC=unit("Temperature","delta"),deltaF=unit("Temperature","delta",5n,9n);
const volt=unit("Voltage","linear"),millivolt=unit("Voltage","linear",1n,1000n);
const max=(1n<<63n)-1n,min=-(1n<<63n);
test("exact point offsets, deltas and kind boundaries",()=>{
  assert.deepEqual(convertI64(32n,fahrenheit,celsius),{value:0n,inexact:false});
  assert.deepEqual(convertI64(212n,fahrenheit,celsius),{value:100n,inexact:false});
  assert.deepEqual(convertI64(-40n,celsius,fahrenheit),{value:-40n,inexact:false});
  assert.deepEqual(convertI64(9n,deltaF,deltaC),{value:5n,inexact:false});
  assert.deepEqual(convertI64(5n,deltaC,deltaF),{value:9n,inexact:false});
  assert.throws(()=>convertI64(0n,celsius,kelvin),{code:"E_UNIT_INEXACT"});
  assert.deepEqual(encloseI64(0n,celsius,kelvin),{lower:273n,upper:274n});
  assert.throws(()=>convertI64(1n,celsius,deltaC),{code:"E_UNIT_KIND"});
  assert.throws(()=>convertI64(1n,volt,unit("Current","linear")),{code:"E_UNIT_KIND"});
  assert.throws(()=>convertI64(1n,deltaC,unit("Temperature","delta",1n,1n,[1n,1n])),{code:"E_UNIT_ORIGIN"});
});
test("rounding, exactness and range at signed boundaries",()=>{
  assert.deepEqual(convertI64(12000n,millivolt,volt),{value:12n,inexact:false});
  assert.throws(()=>convertI64(max,volt,millivolt),{code:"E_UNIT_RANGE"});
  assert.throws(()=>convertI64(min,volt,millivolt),{code:"E_UNIT_RANGE"});
  for(const x of [min,max,0n])assert.equal(convertI64(x,volt,volt).value,x);
  assert.throws(()=>convertI64(max+1n,volt,volt),{code:"E_UNIT_RANGE"});
  const half=unit("Voltage","linear",1n,2n);
  for(const [x,expected] of [[1n,0n],[3n,2n],[-1n,0n],[-3n,-2n],[-5n,-2n]])
    assert.deepEqual(convertI64(x,half,volt,"nearest_even"),{value:expected,inexact:true});
  const offset=unit("Temperature","point",1n,1n,[1n,2n]);
  assert.throws(()=>convertI64(max,offset,kelvin,"nearest_even"),{code:"E_UNIT_RANGE"});
  assert.deepEqual(convertI64(max,offset,kelvin,"floor"),{value:max,inexact:true});
  assert.throws(()=>encloseI64(max,offset,kelvin),{code:"E_UNIT_RANGE"});
  assert.throws(()=>convertI64(1n,unit("Voltage","linear",0n,1n),volt),{code:"E_UNIT_SCALE"});
  assert.throws(()=>convertI64(1n,unit("Voltage","linear",1n,0n),volt),{code:"E_UNIT_SCALE"});
  assert.throws(()=>convertI64(1n,unit("Voltage","linear",1n<<256n,1n),volt),{code:"E_UNIT_LIMIT"});
  assert.throws(()=>convertI64(1,volt,volt),TypeError);
  assert.throws(()=>convertI64(1n,volt,volt,"implicit"),TypeError);
});
test("independent exhaustive small signed rounding and enclosure oracle",()=>{
  let count=0;
  for(let d=1n;d<=17n;d++)for(let n=-96n;n<=96n;n++){
    const scale=unit("Voltage","linear",1n,d);
    // Enumerate integer candidates around truncation; choose by distance and parity.
    const trunc=n/d, candidates=[trunc-1n,trunc,trunc+1n];
    const distance=x=>x*d>n?x*d-n:n-x*d;
    const sorted=candidates.slice().sort((a,b)=>distance(a)<distance(b)?-1:distance(a)>distance(b)?1:a%2n===0n?-1:b%2n===0n?1:0);
    const low=candidates.filter(x=>x*d<=n).reduce((a,b)=>a>b?a:b);
    const high=candidates.filter(x=>x*d>=n).reduce((a,b)=>a<b?a:b);
    const exact=n%d===0n;
    for(const [policy,value] of [["floor",low],["ceil",high],["toward_zero",trunc],["nearest_even",sorted[0]]])
      assert.deepEqual(convertI64(n,scale,volt,policy),{value,inexact:!exact});
    assert.deepEqual(encloseI64(n,scale,volt),{lower:low,upper:high});
    if(exact)assert.equal(convertI64(n,scale,volt).value,trunc);
    else assert.throws(()=>convertI64(n,scale,volt),{code:"E_UNIT_INEXACT"});
    count++;
  }
  assert.equal(count,3281);
});
