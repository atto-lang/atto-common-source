// Mathematical host oracle only. Not Atto source admission or allocation-free core.
// Exact rational affine coordinates and signed-i64 destination rounding.
const MIN=-(1n<<63n),MAX=(1n<<63n)-1n,LIMIT=(1n<<256n)-1n;
const fail=(code,message)=>{throw Object.assign(new RangeError(message),{code});};
const abs=x=>x<0n?-x:x;
function gcd(a,b){a=abs(a);b=abs(b);while(b){[a,b]=[b,a%b];}return a;}
function rational(n,d){
  if(d<=0n)fail("E_UNIT_SCALE","positive denominator required");
  const g=gcd(n,d);
  return [n/g,d/g];
}
function component(pair,positive=false){
  if(!Array.isArray(pair)||pair.length!==2||pair.some(x=>typeof x!=="bigint"))
    throw new TypeError("exact rational pair required");
  const [n,d]=pair;
  if(abs(n)>LIMIT||d>LIMIT)fail("E_UNIT_LIMIT","descriptor exceeds 256 bits");
  if(d<=0n||(positive&&n<=0n))fail("E_UNIT_SCALE","invalid positive scale or denominator");
  return rational(n,d);
}
function descriptor(unit){
  if(!unit||typeof unit.kind!=="string"||unit.kind.length===0||
     !["linear","point","delta"].includes(unit.role))throw new TypeError("quantity kind and role required");
  const scale=component(unit.scale,true),origin=component(unit.origin??[0n,1n]);
  if(unit.role!=="point"&&origin[0]!==0n)fail("E_UNIT_ORIGIN","only points have origins");
  return {kind:unit.kind,role:unit.role,scale,origin};
}
const add=(a,b)=>rational(a[0]*b[1]+b[0]*a[1],a[1]*b[1]);
const sub=(a,b)=>add(a,[-b[0],b[1]]);
const mul=(a,b)=>rational(a[0]*b[0],a[1]*b[1]);
const div=(a,b)=>rational(a[0]*b[1],a[1]*b[0]);
const checked=value=>{if(value<MIN||value>MAX)fail("E_UNIT_RANGE","outside signed i64");return value;};
function coordinate(value,source,target){
  const s=descriptor(source),t=descriptor(target);
  if(s.kind!==t.kind||s.role!==t.role)fail("E_UNIT_KIND","incompatible quantity kind or point/delta role");
  if(typeof value!=="bigint")throw new TypeError("i64 carrier must be bigint");
  checked(value);
  return div(sub(add(mul([value,1n],s.scale),s.origin),t.origin),t.scale);
}
function floorParts(n,d){
  let q=n/d,r=n%d;
  if(r<0n){q--;r+=d;}
  return [q,r];
}
// Exact conversion is default. No implicit rounding or intermediate float.
// The inexact flag records whether destination representation lost information.
export function convertI64(value,source,target,policy="exact"){
  if(!["exact","floor","ceil","toward_zero","nearest_even"].includes(policy))
    throw new TypeError("explicit supported rounding policy required");
  const [n,d]=coordinate(value,source,target);
  const [q,r]=floorParts(n,d),inexact=r!==0n;
  if(policy==="exact"&&inexact)fail("E_UNIT_INEXACT","nonintegral destination");
  let out=q;
  if(inexact){
    if(policy==="ceil"||(policy==="toward_zero"&&n<0n))out=q+1n;
    if(policy==="nearest_even"&&(2n*r>d||(2n*r===d&&q%2n!==0n)))out=q+1n;
  }
  return {value:checked(out),inexact};
}
export function encloseI64(value,source,target){
  const [n,d]=coordinate(value,source,target),[q,r]=floorParts(n,d);
  return {lower:checked(q),upper:checked(q+(r===0n?0n:1n))};
}
