// Serialized lifecycle history replay, proposal v1. No scheduler or weak-memory proof.
// Each input event records a successfully linearized operation, not an invocation.
// Completion acknowledgements and finish must be observed at real ownership boundaries.
// Prefixes are permitted; callers must independently require zero debt at terminal checkpoints.
// Scope: globally unique image IDs, monotonic per-slot generations, one wake per park,
// multiple callbacks per park, no migration, no republishing an old image, no route shutdown.
// cleanup_failed is a conservative sticky quarantine after physical finish; no recovery protocol.
// Does not model rejected operations or prove instrumentation completeness.
import {readFileSync} from "node:fs";
import {pathToFileURL} from "node:url";
export function validateEvent(e) {
  const id=x=>typeof x==="string"&&x.length>0;
  const nat=x=>Number.isSafeInteger(x)&&x>0;
  const keys={publish:["image"],retire:["image"],unload:["image"],begin:["slot","generation","image"],park:["slot","generation","epoch"],register:["slot","generation","epoch","callback"],wake:["slot","generation","epoch","callback"],ack:["slot","generation","epoch","callback"],cancel:["slot","generation"],finish:["slot","generation"],cleanup_failed:["slot","generation"],release:["slot","generation"]};
  if(!e||typeof e!=="object"||Array.isArray(e)||!Object.hasOwn(e,"op")||typeof e.op!=="string"||!Object.hasOwn(keys,e.op))return "unknown event";
  if(Object.keys(e).length!==keys[e.op].length+1||keys[e.op].some(k=>!Object.hasOwn(e,k)))return "event fields";
  if(keys[e.op].includes("image")&&!id(e.image))return "image identity";
  if(keys[e.op].includes("slot")&&(!id(e.slot)||!nat(e.generation)))return "frame identity";
  if(keys[e.op].includes("epoch")&&!nat(e.epoch))return "wake epoch";
  if(keys[e.op].includes("callback")&&!id(e.callback))return "callback identity";
  return null;
}
export function replay(events) {
  if (!Array.isArray(events)) throw Error("expected event array");
  const images=new Map(), frames=new Map(), generations=new Map();
  let route=null;
  for(let i=0;i<events.length;i++){
    const e=events[i], fail=why=>{throw Error(`event ${i}: ${why}`)};
    const malformed=validateEvent(e);if(malformed)fail(malformed);
    if(e.op==="publish"){
      if(images.has(e.image))fail("image identity reused");
      images.set(e.image,{retired:false,unloaded:false,pins:0});route=e.image;continue;
    }
    if(e.op==="retire"||e.op==="unload"){
      const im=images.get(e.image);
      if(!im||im.unloaded||route===e.image)fail("image not eligible");
      if(e.op==="retire"){if(im.retired)fail("duplicate retirement");im.retired=true;}
      else {if(!im.retired||im.pins!==0)fail("image still retained");im.unloaded=true;}
      continue;
    }
    if(e.op==="begin"){
      const im=images.get(e.image);
      if(frames.has(e.slot)||e.generation<=(generations.get(e.slot)??0)||route!==e.image||!im||im.retired||im.unloaded)fail("invalid admission");
      generations.set(e.slot,e.generation);
      frames.set(e.slot,{generation:e.generation,image:e.image,phase:"running",epoch:0,cancel:false,callbacks:new Map(),used:new Set()});im.pins++;continue;
    }
    const f=frames.get(e.slot);
    if(!f||f.generation!==e.generation)fail("stale frame");
    switch(e.op){
      case "park":
        if(f.phase!=="running"||f.cancel||f.callbacks.size||e.epoch!==f.epoch+1)fail("invalid park");
        f.phase="parked";f.epoch=e.epoch;f.used.clear();break;
      case "register":
        if(f.phase!=="parked"||f.cancel||e.epoch!==f.epoch||f.used.has(e.callback))fail("invalid registration");
        f.used.add(e.callback);f.callbacks.set(e.callback,e.epoch);break;
      case "wake":
        if(f.phase!=="parked"||f.cancel||e.epoch!==f.epoch||f.callbacks.get(e.callback)!==e.epoch)fail("invalid wake");
        f.phase="running";break;
      case "ack":
        if(e.epoch!==f.epoch||f.callbacks.get(e.callback)!==e.epoch)fail("invalid acknowledgement");
        f.callbacks.delete(e.callback);break;
      case "cancel":
        if(f.cancel||f.phase==="done"||f.phase==="quarantined")fail("invalid cancellation");
        f.cancel=true;break;
      case "finish":
        if(f.phase==="done"||f.phase==="quarantined"||(f.phase==="parked"&&!f.cancel))fail("invalid finish");
        f.phase="done";break;
      case "cleanup_failed":
        if(f.phase!=="done")fail("invalid cleanup failure");
        f.phase="quarantined";break;
      case "release":
        if(f.phase!=="done"||f.callbacks.size)fail("frame still retained");
        images.get(f.image).pins--;frames.delete(e.slot);break;
      default:fail("unknown transition");
    }
  }
  return {frames:frames.size,callbacks:[...frames.values()].reduce((n,f)=>n+f.callbacks.size,0),pins:[...images.values()].reduce((n,i)=>n+i.pins,0),unloaded:[...images.values()].filter(i=>i.unloaded).length};
}
export function selfTest(){
  const p=image=>({op:"publish",image}), im=(op,image)=>({op,image});
  const f=(op,slot="s",generation=1,extra={})=>({op,slot,generation,...extra});
  const cb=(op,callback,epoch=1)=>f(op,"s",1,{epoch,callback});
  const pre=[p("g1"),f("begin","s",1,{image:"g1"}),f("park","s",1,{epoch:1}),cb("register","a"),cb("register","b"),p("g2"),im("retire","g1")];
  const tail=[f("release"),im("unload","g1")];
  const check=(v,msg)=>{if(!v)throw Error(msg)};
  const deny=(trace,expected)=>{let error;try{replay(trace)}catch(e){error=e}check(error?.message.endsWith(expected),`wanted ${expected}, got ${error?.message}`);};
  const permutations=a=>a.length===0?[[]]:a.flatMap((v,i)=>permutations(a.filter((_,j)=>i!==j)).map(t=>[v,...t]));
  let accepted=0,rejected=0;
  for(const order of permutations([f("cancel"),f("finish"),cb("ack","a"),cb("ack","b"),...tail])){
    const pos=(op,c)=>order.findIndex(e=>e.op===op&&(c===undefined||e.callback===c));
    const legal=pos("cancel")<pos("finish")&&pos("finish")<pos("release")&&pos("ack","a")<pos("release")&&pos("ack","b")<pos("release")&&pos("release")<pos("unload");
    let result,error;try{result=replay([...pre,...order])}catch(e){error=e}
    check(legal===!error,"permutation oracle disagreement");
    if(legal){check(result.pins===0&&result.frames===0&&result.callbacks===0&&result.unloaded===1,"final debt");accepted++;}else rejected++;
  }
  const awake=[...pre,cb("wake","a"),cb("ack","a"),cb("ack","b"),f("park","s",1,{epoch:2}),cb("register","a",2)];
  deny([...awake,cb("ack","a",1)],"invalid acknowledgement");
  deny([...awake,cb("wake","a",1)],"invalid wake");
  deny([...pre,f("cancel"),cb("wake","a")],"invalid wake");
  deny([...pre,f("cancel"),f("finish"),cb("ack","a"),f("release")],"frame still retained");
  deny([...pre,im("unload","g1")],"image still retained");
  deny([...pre,cb("ack","a"),cb("ack","a")],"invalid acknowledgement");
  deny([...pre,cb("ack","a"),cb("register","a")],"invalid registration");
  deny([...pre,f("cancel"),cb("register","c")],"invalid registration");
  deny([...pre,f("cancel"),f("finish"),cb("ack","a"),cb("ack","b"),...tail,f("begin","s",1,{image:"g2"})],"invalid admission");
  deny([...pre,f("cancel"),f("finish"),cb("ack","a"),cb("ack","b"),...tail,f("begin","s",2,{image:"g2"}),f("cancel")],"stale frame");
  deny([...pre,p("g1")],"image identity reused");
  deny([...pre,{op:"cancel",slot:"s",generation:1,extra:true}],"event fields");
  const prefix=replay([...pre,f("cancel"),f("finish"),cb("ack","a")]);
  check(prefix.pins===1&&prefix.callbacks===1,"partial history debt");
  const final=replay([...awake,cb("wake","a",2),cb("ack","a",2),f("finish"),...tail]);
  check(final.pins===0&&final.unloaded===1,"repeat wake completion");
  const finished=[...pre,f("cancel"),f("finish")];
  const quarantined=[...finished,f("cleanup_failed")];
  const drained=[...quarantined,cb("ack","a"),cb("ack","b")];
  deny([...pre,f("cleanup_failed")],"invalid cleanup failure");
  deny([...finished,f("cleanup_failed","s",2)],"stale frame");
  deny([...quarantined,f("cleanup_failed")],"invalid cleanup failure");
  deny([...quarantined,f("finish")],"invalid finish");
  deny([...drained,f("release")],"frame still retained");
  deny([...drained,im("unload","g1")],"image still retained");
  deny([...drained,f("begin","s",2,{image:"g2"})],"invalid admission");
  const debt=replay(drained);
  check(debt.pins===1&&debt.frames===1&&debt.callbacks===0,"quarantine debt lost");
  const peer=[...drained,f("begin","peer",1,{image:"g2"}),f("finish","peer"),f("release","peer")];
  check(replay(peer).pins===1&&replay(peer).frames===1,"quarantine blocks independent peer");
  return {permutations:accepted+rejected,accepted,rejected,negativeControls:19,positiveAdditional:4};
}
if(process.argv[1] && import.meta.url===pathToFileURL(process.argv[1]).href){
  if(process.argv.length!==3)throw Error("usage: node deployment-continuation-history-v1.mjs --self-test|history.json");
  console.log(JSON.stringify(process.argv[2]==="--self-test"?selfTest():replay(JSON.parse(readFileSync(process.argv[2],"utf8")))));
}
