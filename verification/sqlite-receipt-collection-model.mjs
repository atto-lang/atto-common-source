function verify(){
 let cases=0,assertions=0;
 const a=x=>{assertions++;if(!x)throw Error("invariant")};
 function collect(n,start,mask,cap,m){let out=[],cursor=start;for(let k=0;k<(m==="duplicate"?2*n:n);k++){const i=(start+k)%n;if(!(mask&(1<<i))&&m!=="include-pending")continue;out.push(i);cursor=m==="no-rotate"?start:(i+1)%n;if(out.length===cap)break;}return {out,cursor,retained:m==="consume"?mask&~out.reduce((v,i)=>v|(1<<i),0):mask};}
 function run(m,record){for(let n=1;n<=8;n++)for(let start=0;start<n;start++)for(let mask=0;mask<(1<<n);mask++)for(let cap=1;cap<=n+1;cap++){const r=collect(n,start,mask,cap,m);if(record)cases++;const eligible=Array.from({length:n},(_,i)=>(start+i)%n).filter(i=>mask&(1<<i));a(r.out.length===Math.min(cap,eligible.length));a(new Set(r.out).size===r.out.length);a(r.out.every((x,i)=>x===eligible[i]));a(r.retained===mask);a(r.cursor===(r.out.length?(r.out.at(-1)+1)%n:start));for(const x of eligible)if(!r.out.includes(x)&&r.out.length)a((x-r.cursor+n)%n<(x-start+n)%n);}}
 run(null,true);let original=assertions,rejected=0;for(const m of ["duplicate","include-pending","no-rotate","consume"]){let fail=false;try{run(m,false)}catch(e){fail=true}if(!fail)throw Error(m);rejected++;}
 return {cases,assertions:original,rejected};
}
console.log(JSON.stringify(verify()));
