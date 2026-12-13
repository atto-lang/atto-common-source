// Single-owner guest buffer reference only; not compiled Atto execution.
import assert from 'node:assert/strict';
const MAX=3;
let histories=0, checks=0, early=0, disabled=0;
for(let cap=1;cap<=3;cap++)for(let seed=0;seed<=MAX;seed++)for(let seq=0;seq<3**7;seq++){
 let retained=0, count=seed, bound=false, truth=seed, accepted=0, badDisabled=seed, n=seq;
 for(let i=0;i<7;i++){
  const op=n%3;n=Math.floor(n/3); // disabled, invalid, valid
  if(op===2){
   if(retained<cap)retained++;
   else if(count<MAX)count++;
   else bound=true;
   if(accepted<cap)accepted++;else truth++;
  }
  if(op===2&&accepted===cap&&truth>seed)badDisabled=Math.min(MAX,truth);
  if(op===0&&retained===cap)badDisabled=Math.min(MAX,badDisabled+1);
  assert.equal(retained,accepted);
  assert.equal(count,Math.min(MAX,truth));
  assert.equal(bound,truth>MAX);
  checks+=3;
  if((count===MAX)!==bound)early++;
  if(badDisabled!==count)disabled++;
 }
 histories++;
}
assert.ok(early>0&&disabled>0);
console.log(JSON.stringify({histories,checks,prematureSaturationDifferences:early,disabledDropDifferences:disabled}));
