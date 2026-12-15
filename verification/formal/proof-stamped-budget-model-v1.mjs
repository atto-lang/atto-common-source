// MODEL_ONLY: independent bounded graph and epoch/budget model.
function check(){
 let comparisons=0,denied=0,accepted=0,invalid=0,wraps=0;
 for(let bits=0;bits<512;bits++){
 const reverse=Array.from({length:3},(_,j)=>[0,1,2].filter(i=>bits&(1<<(3*i+j))));
 const closure=Array.from({length:3},(_,i)=>[0,1,2].map(j=>i===j||!!(bits&(1<<(3*i+j)))));
 for(let k=0;k<3;k++)for(let i=0;i<3;i++)for(let j=0;j<3;j++)closure[i][j] ||= closure[i][k]&&closure[k][j];
 for(const limit of [1,2,3,4294967295]){
 let epoch=0;const marks=[0,0,0];
 function cone(seeds,budget){
 if(seeds.length>3||budget>3||seeds.some(v=>v<0||v>=3))return "invalid";
 if(!seeds.length)return [];
 if(epoch===limit){marks.fill(0);epoch=0;wraps++;}
 epoch++;const work=[];
 function visit(v){if(marks[v]===epoch)return true;if(work.length===budget)return false;work.push(v);marks[v]=epoch;return true;}
 for(const v of seeds)if(!visit(v))return "budget";
 for(let i=0;i<work.length;i++)for(const v of reverse[work[i]])if(!visit(v))return "budget";
 return work.sort((a,b)=>a-b);
 }
 for(let round=0;round<8;round++)for(let mask=0;mask<8;mask++){
 const seeds=[0,1,2].filter(i=>mask&(1<<i));
 const expected=[0,1,2].filter(i=>seeds.some(j=>closure[i][j]));
 for(let budget=0;budget<=3;budget++){
 const result=cone(seeds,budget);
 if(expected.length>budget){if(result!=="budget")throw Error("budget");denied++;}
 else{if(JSON.stringify(result)!==JSON.stringify(expected))throw Error("oracle");accepted++;}
 comparisons++;
 const before=JSON.stringify([epoch,marks]);if(cone([0,3],3)!=="invalid"||JSON.stringify([epoch,marks])!==before)throw Error("invalid mutation");invalid++;
 }
 if(JSON.stringify(cone(seeds,3))!==JSON.stringify(expected))throw Error("recovery");comparisons++;accepted++;
 }
 }
 }
 return {comparisons,accepted,denied,invalid,wraps};
}
console.log(JSON.stringify(check()));
