// Experimental candidate-only bridge to atto-formal-verification#1. Requires the existing semantic MIR verifier before trusted use. No production backend admission.
import {readFileSync} from 'node:fs';
import {pathToFileURL} from 'node:url';
function extractCheckedAddObligations(mir){
 // This is a candidate census over a narrow local slice of already verified MIR.
 // No source authentication, CFG dominance, path-sensitive inference or proof admission.
 const min=-(1n<<63n),max=(1n<<63n)-1n,unknown={lo:String(min),hi:String(max)};
 const id=x=>typeof x==="string"&&/^[A-Za-z_][A-Za-z_0-9]{0,127}$/.test(x);
 const blockId=x=>typeof x==="string"&&/^b[0-9]{1,16}$/.test(x);
 const int=s=>{if(typeof s!=="string"||s.length>20||! /^(0|-?[1-9][0-9]*)$/.test(s))throw Error("noncanonical i64");const v=BigInt(s);if(v<min||v>max)throw Error("i64 range");return s};
 const exact=(x,keys)=>x&&typeof x==="object"&&!Array.isArray(x)&&Object.keys(x).length===keys.length&&keys.every(k=>Object.hasOwn(x,k));
 if(!mir||mir.ir_family!=="ores-mir"||mir.schema_version!=="1.0.0-experimental"||JSON.stringify(mir.required_features)!==JSON.stringify(["bool.v1","checked-i64.v1","control-flow.v1","functions.v1"])||!Array.isArray(mir.functions)||mir.functions.length<1||mir.functions.length>32)throw Error("MIR envelope");
 const funcs=new Set(),obligations=[],unsupported=[];let count=0;
 for(const f of mir.functions){
  if(!f||!id(f.name)||funcs.has(f.name)||!Array.isArray(f.blocks)||f.blocks.length<1||f.blocks.length>128)throw Error("function");
  funcs.add(f.name);const blocks=new Set(),defs=new Set();
  for(const b of f.blocks){
   if(!b||!blockId(b.id)||blocks.has(b.id)||!Array.isArray(b.params)||b.params.length>32||!Array.isArray(b.instructions)||b.instructions.length>2048)throw Error("block");
   blocks.add(b.id);const local=new Map();
   const bind=(name,type,value)=>{if(!id(name)||!["i64","bool"].includes(type)||defs.has(name))throw Error("definition");defs.add(name);local.set(name,{type,value})};
   for(const p of b.params){if(!exact(p,["name","type"]))throw Error("param");bind(p.name,p.type,null)}
   for(const i of b.instructions){
    if(++count>8192||!i||!id(i.id)||!["i64","bool"].includes(i.type))throw Error("instruction");
    if(i.op==="const_i64"){
     if(!exact(i,["op","id","type","value"])||i.type!=="i64")throw Error("const");
     bind(i.id,i.type,int(i.value));continue;
    }
    if(i.op==="add_i64"){
     if(!exact(i,["op","id","type","lhs","rhs"])||i.type!=="i64"||!id(i.lhs)||!id(i.rhs))throw Error("add shape");
     const site=f.name+"."+b.id+"."+i.id;if(site.length>128)throw Error("site");
     const l=local.get(i.lhs),r=local.get(i.rhs);
     if((l&&l.type!=="i64")||(r&&r.type!=="i64"))throw Error("add operand type");
     if(!l||!r)unsupported.push({site,reason:"nonlocal_operand"});
     else if(l.value===null&&r.value===null)unsupported.push({site,reason:"no_constant_operand"});
     else {const delta=r.value!==null?r.value:l.value,operand=r.value!==null?l:r;const bounds=operand.value===null?unknown:{lo:operand.value,hi:operand.value};
      obligations.push({version:1,kind:"checked_signed_add",site,bits:64,...bounds,delta});}
    }
    if(!["const_bool","add_i64","sub_i64","mul_i64","lt_i64","eq_i64","call"].includes(i.op))throw Error("unknown op");
    // No value facts are inferred from unmodelled ops, even if their declared type is i64.
    bind(i.id,i.type,null);
   }
  }
 }
 return {evidence:"CANDIDATE_OBLIGATIONS_ONLY",obligations,unsupported};
}
function sidecarTests(fixture){
 const check=(x,m)=>{if(!x)throw Error(m)},clone=x=>JSON.parse(JSON.stringify(x)),r=extractCheckedAddObligations(fixture);
 check(r.obligations.length===1&&r.obligations[0].site==="main.b0.v4"&&r.obligations[0].delta==="1"&&r.obligations[0].lo==="-9223372036854775808"&&r.obligations[0].hi==="9223372036854775807","fixture full-range candidate");
 const v=clone(fixture),main=v.functions.find(x=>x.name==="main"),b=main.blocks[0];b.instructions=[{op:"const_i64",id:"a",type:"i64",value:"41"},{op:"const_i64",id:"b",type:"i64",value:"1"},{op:"add_i64",id:"c",type:"i64",lhs:"a",rhs:"b"}];b.term={op:"return",value:"c"};
 let a=extractCheckedAddObligations(v).obligations[0];check(a.lo==="41"&&a.hi==="41"&&a.delta==="1","constant interval");
 const w=clone(v);w.functions.find(x=>x.name==="main").blocks[0].instructions[2].lhs="absent";check(extractCheckedAddObligations(w).unsupported[0].reason==="nonlocal_operand","unknown operand not guessed");
 let rejects=0;for(const edit of [x=>x.ir_family="other",x=>x.required_features.pop(),x=>x.functions.push(x.functions[0]),x=>x.functions.at(-1).blocks[0].instructions[0].value="9223372036854775808",x=>x.functions.at(-1).blocks[0].instructions[0].value="-0",x=>x.functions.at(-1).blocks[0].instructions[2].type="bool",x=>x.functions.at(-1).blocks[0].instructions[2].id="a",x=>x.functions.at(-1).blocks[0].instructions[2].op="fake"]){const m=clone(v);edit(m);try{extractCheckedAddObligations(m)}catch{rejects++}}
 check(rejects===8,"malformed candidate inputs");return {cases:11,scope:"candidate checked-add obligations; no proof admission"};
}
export {extractCheckedAddObligations,sidecarTests};
if(process.argv[1]&&import.meta.url===pathToFileURL(process.argv[1]).href){const p=process.argv[2]??'fixtures/ir-v1/arithmetic.mir.json';const raw=readFileSync(p);if(raw.length>1048576)throw Error('input budget');const m=JSON.parse(raw.toString('utf8'));console.log(JSON.stringify({selfTest:process.argv[2]?null:sidecarTests(m),result:extractCheckedAddObligations(m)}));}
