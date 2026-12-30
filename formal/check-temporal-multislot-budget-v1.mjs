// Bounded two-slot reference: exact loan authority, exclusive writer, logical byte/loan caps.
// Single owner/incarnation, 2 generations, 3 one-shot lease IDs per allocation; serialized steps.
function verify() {
    const check=(ok,m)=>{if(!ok)throw Error(m)};
    const bits=[1,2,4], pop=n=>bits.filter(b=>(b&n)!==0).length;
    const blank=g=>({g,phase:0,size:0,issued:0,active:0});
    const initial={open:true,retired:false,bytes:0,loans:0,slots:[blank(0),blank(0)]};
    const cap=2,budget=3,maxgen=2;
    const key=s=>JSON.stringify(s), clone=s=>JSON.parse(key(s));
    const valid=(s,t,omit="")=>t.auth&&(omit==="owner"||t.owner===1)&&t.slot>=0&&t.slot<2&&
      s.slots[t.slot].phase!==0&&(omit==="gen"||t.gen===s.slots[t.slot].g)&&
      (omit==="active"||(s.slots[t.slot].active&bits[t.id])!==0);
    const settle=(s,i)=>{
      const q=s.slots[i];
      if(q.phase===2&&q.active===0){s.bytes-=q.size;s.slots[i]=blank(q.g);}
      if(!s.open&&s.slots.every(v=>v.phase===0))s.retired=true;
    };
    const admission=(s,i,id,omit="")=>{
      const q=s.slots[i], b=bits[id];
      return s.open&&q.phase===1&&!(q.issued&b)&&(omit==="loanCap"||s.loans<cap)&&
        (omit==="exclusive"||(id===2?q.active===0:!(q.active&4)));
    };
    const release=(s,t)=>{
      if(!valid(s,t))return s;
      const n=clone(s);n.slots[t.slot].active&=~bits[t.id];n.loans--;settle(n,t.slot);return n;
    };
    const step=(s,a,i=0,v=0)=>{
      const q=s.slots[i]; let n;
      if(a==="alloc"){
        if(!s.open||q.phase||q.g===maxgen||v>budget-s.bytes)return s;
        n=clone(s);n.slots[i]={g:q.g+1,phase:1,size:v,issued:0,active:0};n.bytes+=v;
      }else if(a==="grant"){
        if(!admission(s,i,v))return s;
        n=clone(s);n.slots[i].issued|=bits[v];n.slots[i].active|=bits[v];n.loans++;
      }else if(a==="destroy"){
        if(!s.open||q.phase!==1)return s;
        n=clone(s);n.slots[i].phase=2;settle(n,i);
      }else if(a==="stop"){
        if(!s.open)return s;
        n=clone(s);n.open=false;
        for(let j=0;j<2;j++){if(n.slots[j].phase===1)n.slots[j].phase=2;settle(n,j);}
      }else throw Error(a);
      return n;
    };
    let states=0,edges=0,releaseChecks=0,rejected=0,dualSlot=0,drainChecks=0,deniedQuota=0;
    const mutants={owner:0,gen:0,active:0,loanCap:0,exclusive:0,budget:0,prematureReclaim:0};
    const seen=new Set([key(initial)]), queue=[initial];
    const enqueue=(s,n)=>{if(key(n)===key(s))return;edges++;const k=key(n);if(!seen.has(k)){seen.add(k);queue.push(n);}};
    while(queue.length){
      const s=queue.pop();states++;
      check(s.bytes===s.slots.reduce((a,q)=>a+q.size,0)&&s.bytes>=0&&s.bytes<=budget,"bytes");
      check(s.loans===s.slots.reduce((a,q)=>a+pop(q.active),0)&&s.loans>=0&&s.loans<=cap,"loan accounting");
      check(s.retired===(!s.open&&s.bytes===0)&&(!s.retired||s.loans===0),"retirement");
      if(s.slots.every(q=>q.active!==0))dualSlot++;
      for(let i=0;i<2;i++){
        const q=s.slots[i];
        check(q.phase!==0||(!q.size&&!q.active&&!q.issued),"free slot");
        check(q.phase!==2||q.active!==0,"unsettled slot");
        check((q.active&~q.issued)===0&&(!(q.active&4)||q.active===4),"writer alias");
        check(s.open||q.phase!==1,"post stop live");
        if(q.phase===2){drainChecks++;mutants.prematureReclaim++;}
        const oracle=new Set(bits.flatMap((b,id)=>(q.active&b)?[`${q.g}:${id}`]:[]));
        for(const owner of [1,2])for(const gen of [0,1,2])for(let id=0;id<3;id++)for(const auth of [false,true]){
          const t={owner,gen,id,auth,slot:i};const allowed=auth&&owner===1&&oracle.has(`${gen}:${id}`);
          check(valid(s,t)===allowed,"release authority");
          const n=release(s,t);releaseChecks++;
          if(!allowed){rejected++;check(key(n)===key(s),"rejected release changed state");}
          else{check(key(n.slots[1-i])===key(s.slots[1-i]),"sibling mutation");check(n.loans===s.loans-1,"release count");check(key(release(n,t))===key(n),"duplicate release");enqueue(s,n);}
          for(const m of ["owner","gen","active"])if(valid(s,t,m)!==allowed)mutants[m]++;
        }
        for(let id=0;id<3;id++){
          for(const m of ["loanCap","exclusive"])if(admission(s,i,id,m)&&!admission(s,i,id))mutants[m]++;
          if(admission(s,i,id,"loanCap")&&!admission(s,i,id))deniedQuota++;
          enqueue(s,step(s,"grant",i,id));
        }
        for(const size of [1,2]){
          if(s.open&&!q.phase&&q.g<maxgen&&size>budget-s.bytes)mutants.budget++;
          enqueue(s,step(s,"alloc",i,size));
        }
        enqueue(s,step(s,"destroy",i));
      }
      enqueue(s,step(s,"stop"));
      // Constructive finite drain path, not a fairness guarantee.
      let n=step(s,"stop");
      for(let i=0;i<2;i++)for(let id=0;id<3;id++)if(n.slots[i].active&bits[id])
        n=release(n,{owner:1,gen:n.slots[i].g,id,slot:i,auth:true});
      check(n.retired&&n.bytes===0&&n.loans===0,"drain path");
    }
    check(dualSlot&&drainChecks&&deniedQuota,"coverage");
    for(const [m,v] of Object.entries(mutants))check(v>0,"missing control "+m);
    return {states,edges,releaseChecks,rejected,dualSlot,drainChecks,deniedQuota,negativeControls:mutants};
}
console.log(JSON.stringify(verify()));
