import assert from "node:assert/strict";
import test from "node:test";
import { elaborateQuantityDeclarations, evaluateQuantityMain } from "./quantities.mjs";
import { elaborateProtocol, SerialProtocolReference } from "./protocols.mjs";

const dimension = name => ({kind:"dimension",name});
const unit = (name, dimension, extra = {}) => ({kind:"unit",name,dimension,...extra});
const literal = (value, unit) => ({op:"literal",value:String(value),unit});
const binary = (op,left,right) => ({op,left,right});
const convert = (value,unit) => ({op:"convert",value,unit});
const base = [dimension("Time"),dimension("Length"),unit("Second","Time"),unit("Meter","Length")];
const max = (1n << 63n)-1n, min = -(1n << 63n);

test("v1 declaration oracle rejects unsupported shapes rather than inventing base dimensions", () => {
  assert.throws(() => elaborateQuantityDeclarations([...base,{...dimension("Velocity"),expression:"Length / Time"}]), TypeError);
  assert.throws(() => elaborateQuantityDeclarations([dimension("Time"),unit("Wrong","Time",{factor:"2"})]), TypeError);
  assert.throws(() => elaborateQuantityDeclarations([...base,unit("Wrong","Time",{relativeTo:"Second",factor:true})]), {code:"E_UNIT_SCALE"});
  assert.throws(() => elaborateQuantityDeclarations([...base,unit("Wrong","Time",{relativeTo:"Second",factor:"0x10"})]), {code:"E_UNIT_SCALE"});
  assert.throws(() => elaborateQuantityDeclarations([...base,unit("Wrong","Time",{relativeTo:"Second",factor:9007199254740992})]), {code:"E_UNIT_SCALE"});
  assert.throws(() => elaborateQuantityDeclarations([...base,unit("Wrong","Time",{relativeTo:"Second",divide:"false"})]), TypeError);
  assert.throws(() => elaborateQuantityDeclarations([...base,unit("Wrong","Time",{relativeTo:"Meter"})]), {code:"E_UNIT_DIMENSION"});
  assert.throws(() => elaborateQuantityDeclarations([...base,unit("Wrong","Time",{relativeTo:"Later"})]), {code:"E_UNIT_NAME"});
  assert.throws(() => elaborateQuantityDeclarations([...base,unit("OtherSecond","Time")]), {code:"E_UNIT_DUPLICATE"});
});

test("bounded exact conversion agrees with independent integer ratio equations", () => {
  const factors = [2n,3n,5n,7n,8n,10n,1000n,1000000n];
  const values = [...Array.from({length:129},(_,i)=>BigInt(i-64)), min, max];
  let checks=0;
  for (const factor of factors) {
    const declarations=[...base,unit("Small","Time",{relativeTo:"Second",factor:String(factor),divide:true})];
    for (const value of values) for (const down of [false,true]) {
      const source=down?"Small":"Second", destination=down?"Second":"Small";
      const numerator=down?value:value*factor, denominator=down?factor:1n;
      const expression=binary("divide",convert(literal(value,source),destination),literal(1,destination));
      const run=()=>evaluateQuantityMain(declarations,expression);
      if(numerator%denominator!==0n) assert.throws(run,{code:"E_UNIT_INEXACT"});
      else if(numerator/denominator<min||numerator/denominator>max) assert.throws(run,{code:"E_UNIT_RANGE"});
      else assert.equal(run(),numerator/denominator);
      checks++;
    }
  }
  assert.equal(checks,2096);
});

test("dimension exponent bounds apply to intermediate normalized products", () => {
  const product = n => n===1?literal(1,"Meter"):binary("multiply",product(Math.floor(n/2)),product(Math.ceil(n/2)));
  const ratio = n => binary("divide",product(n),product(n));
  assert.equal(evaluateQuantityMain(base,ratio(64)),1n);
  assert.throws(()=>evaluateQuantityMain(base,ratio(65)),{code:"E_UNIT_LIMIT"});
  assert.throws(()=>evaluateQuantityMain(base,binary("divide",literal(1,"Meter"),literal(1,"Second"))),{code:"E_UNIT_ERASURE"});
});

test("unit-bearing protocol messages preserve dimension, scale and carrier range", () => {
  const declarations=[...base,unit("Millis","Time",{relativeTo:"Second",factor:"1000",divide:true}),unit("Tick","Time",{relativeTo:"Millis"})];
  const aliases=new Map([
    ["Timeout",{carrier:"i32",range:[1n,60n],unit:"Millis"}],
    ["Alias",{carrier:"i32",range:[1n,60n],unit:"Tick"}],
    ["Seconds",{carrier:"i32",range:[1n,60n],unit:"Second"}],
    ["Distance",{carrier:"i32",range:[1n,60n],unit:"Meter"}],
    ["Wide",{carrier:"int",range:[1n,60n],unit:"Millis"}],
  ]);
  const decl=type=>({name:"Connection",initial:"Ready",terminals:["Done"],edges:[
    {source:"Ready",target:"Ready",message:"wait",payload:[{name:"duration",type:"Timeout"}]},
    {source:"Ready",target:"Other",message:"next"},
    {source:"Other",target:"Other",message:"wait",payload:[{name:"duration",type}]},
    {source:"Other",target:"Done",message:"close"}
  ]});
  for(const type of ["Seconds","Distance","Wide"]) assert.throws(()=>elaborateProtocol(decl(type),aliases,declarations),{code:"E_PROTOCOL_PAYLOAD"});
  const protocol=elaborateProtocol(decl("Alias"),aliases,declarations);
  let count=0;
  for(const name of ["Millis","Tick","Second","Meter"]) for(const value of [-1n,0n,1n,42n,60n,61n]) {
    const runtime=new SerialProtocolReference(protocol,0n,x=>x>=0n);
    const expected=(name==="Millis"||name==="Tick")&&value>=1n&&value<=60n;
    const before=runtime.snapshot;
    const actual=runtime.dispatch({incarnation:1n,message:"wait",payload:[{value,unit:protocol.unit(name)}]},(_,values)=>({target:"Ready",value:values[0]}));
    assert.equal(actual,expected?"committed":"invalid-payload");
    if(expected) assert.equal(runtime.snapshot.value,value);
    else assert.equal(runtime.snapshot,before);
    count++;
  }
  assert.equal(count,24);
});
