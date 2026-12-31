// Synthetic cursor authority/lifecycle model, not production Atto storage.
function verifyCursor(){
  const assert=(v,m)=>{if(!v)throw Error(m);};
  const owners=new WeakSet(), snapshots=new WeakMap(), cursors=new WeakMap();
  function owner(){const o=Object.freeze({});owners.add(o);return o;}
  function snapshot(o,flags){
    if(!owners.has(o)||!Array.isArray(flags)||flags.some(f=>f!==0&&f!==1))throw Error("E_ADMISSION");
    const s=Object.freeze({});snapshots.set(s,{o,flags:Object.freeze([...flags]),live:true});return s;
  }
  function get(o,s){const a=snapshots.get(s);if(!a||a.o!==o||!a.live)throw Error("E_SNAPSHOT");return a;}
  function open(o,s){get(o,s);const c=Object.freeze({});cursors.set(c,{s,p:0,closed:false});return c;}
  function bound(o,s,c){const a=get(o,s), b=cursors.get(c);if(!b||b.s!==s||b.closed)throw Error("E_CURSOR");return [a,b];}
  function next(o,s,c){
    const [a,b]=bound(o,s,c);
    let p=b.p;while(p<a.flags.length&&a.flags[p]===0)p++;
    if(p===a.flags.length){b.p=p;return null;}
    b.p=p+1;return p;
  }
  function close(o,s,c){const [,b]=bound(o,s,c);b.closed=true;}
  function retire(o,s){get(o,s).live=false;}
  function inspect(c){return {...cursors.get(c)};}
  let histories=0,operations=0,rejected=0,controls=0;
  const actions=["next","close","retire","foreign","wrongSnapshot","forged"];
  const o=owner(),foreign=owner();
  for(let n=0;n<=4;n++)for(let bits=0;bits<2**n;bits++){
    const flags=Array.from({length:n},(_,i)=>(bits>>i)&1);
    const ordinals=flags.flatMap((v,i)=>v?[i]:[]);
    for(let code=0;code<6**5;code++){
      const s=snapshot(o,flags),t=snapshot(o,flags),c=open(o,s);
      let live=true,closed=false,k=0;
      histories++;
      for(let step=0;step<5;step++){
        const action=actions[Math.floor(code/6**step)%6]; const old=inspect(c);
        let expected=null,err=null;
        if(action==="wrongSnapshot")err="E_CURSOR";
        else if(action==="foreign"||!live)err="E_SNAPSHOT";
        else if(action==="retire")live=false;
        else if(action==="forged"||closed)err="E_CURSOR";
        else if(action==="close")closed=true;
        else if(k<ordinals.length)expected=ordinals[k++];
        let observed=null,actual=null;
        try{switch(action){
          case "next":observed=next(o,s,c);break;
          case "close":close(o,s,c);break;
          case "retire":retire(o,s);break;
          case "foreign":observed=next(foreign,s,c);break;
          case "wrongSnapshot":observed=next(o,t,c);break;
          case "forged":observed=next(o,s,{});break;
        }}catch(e){actual=e.message;}
        assert(actual===err&&observed===expected,"oracle disagreement");
        const now=inspect(c);
        if(err){assert(now.p===old.p&&now.closed===old.closed,"failure mutated cursor");rejected++;}
        assert(now.p>=old.p&&now.p<=n&&now.closed===closed,"cursor invariant");
        operations++;
      }
    }
  }
  const s=snapshot(o,[1,0,1]),c=open(o,s),d=open(o,s);
  assert(next(o,s,c)===0&&next(o,s,d)===0,"independent positions");controls++;
  assert(next(o,s,c)===2&&next(o,s,c)===null&&next(o,s,c)===null,"stable exhaustion");controls++;
  function reject(f,code){let e;try{f();}catch(x){e=x.message;}assert(e===code,"control did not reject");controls++;}
  reject(()=>snapshot({},[1]),"E_ADMISSION");
  reject(()=>snapshot(o,[2]),"E_ADMISSION");
  reject(()=>open(o,{}),"E_SNAPSHOT");
  retire(o,s);reject(()=>next(o,s,d),"E_SNAPSHOT");reject(()=>open(o,s),"E_SNAPSHOT");
  const fresh=snapshot(o,[1,0,1]);reject(()=>next(o,fresh,d),"E_CURSOR");
  return {histories,operations,rejected,controls,evidence:"BOUNDED_HOST_MODEL_ONLY"};
}
console.log(JSON.stringify(verifyCursor()));
