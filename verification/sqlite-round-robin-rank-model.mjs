function verifyFair(){
 let cases=0,assertions=0;
 const a=x=>{assertions++;if(!x)throw Error("invariant");};
 function pick(n,c,mask,m){for(let k=0;k<n;k++){let i=(c+k)%n;if(mask&(1<<i))return [i,m==="no-rotate"?c:(i+1)%n];if(m==="head-block")return [-1,c];}return [-1,c];}
 function proof(m,record){for(let n=1;n<=8;n++)for(let c=0;c<n;c++)for(let mask=0;mask<(1<<n);mask++){
  const [i,next]=pick(n,c,mask,m);if(record)cases++;
  a((i<0)===(mask===0));if(i<0)continue;
  a(Boolean(mask&(1<<i)));a(next===(i+1)%n);
  const dist=x=>(x-c+n)%n;
  for(let t=0;t<n;t++)if(mask&(1<<t)){a(dist(i)<=dist(t));if(i!==t)a((t-next+n)%n<dist(t));}
 }}
 proof(null,true);const originalAssertions=assertions;
 let rejected=0;for(const m of ["no-rotate","head-block"]){let bad=false;try{proof(m,false)}catch(e){bad=true;}if(!bad)throw Error(m);rejected++;}
 return {cases,assertions:originalAssertions,rejected,scope:"arbitrary changing eligibility masks; continuously eligible target served within N turns by decreasing circular distance"};
}
console.log(JSON.stringify(verifyFair()));
