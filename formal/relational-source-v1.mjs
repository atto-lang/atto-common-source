// Restricted host interpreter for exact scalar candidate sources, NOT an Atto compiler or guest receipt.
import {readFileSync} from 'node:fs';
function qualify(files){
 const check=(ok,m)=>{if(!ok)throw Error(m)};
 const min=-(2n**63n),max=2n**63n-1n,defs=new Map();
 const bounded=x=>{check(typeof x==="bigint"&&x>=min&&x<=max,"E_I64");return x};
 const truth=x=>{check(typeof x==="boolean","E_BOOL");return x};
 function parse(source,ns){
  const re=/\s+|\/\/[^\r\n]*|"[A-Za-z0-9_./-]+"|[A-Za-z_][A-Za-z0-9_]*|[0-9]+|->|<=|>=|==|!=|&&|\|\||[{}(),;.!+\-<>]/gy;
  const ts=[];let at=0;
  while(at<source.length){re.lastIndex=at;const m=re.exec(source);check(m&&m.index===at,"E_LEX");at=re.lastIndex;if(!/^\s|^\/\//.test(m[0]))ts.push(m[0]);}
  let i=0;const peek=()=>ts[i],take=()=>{check(i<ts.length,"E_EOF");return ts[i++]},need=s=>check(take()===s,"E_EXPECT_"+s);
  const id=()=>{const t=take();check(/^[A-Za-z_][A-Za-z0-9_]*$/.test(t),"E_ID");return t};
  const type=()=>{const t=take();check(t==="int"||t==="bool","E_TYPE");return t};
  const aliases=new Map(),prec={"||":1,"&&":2,"==":3,"!=":3,"<":4,">":4,"<=":4,">=":4,"+":5,"-":5};
  function expr(level=1){
   const t=take();let v;
   if(t==="!"||t==="-")v=["un",t,expr(6)];
   else if(t==="("){v=expr();need(")");}
   else if(/^[0-9]+$/.test(t))v=["lit",BigInt(t)];
   else if(t==="true"||t==="false")v=["lit",t==="true"];
   else{check(/^[A-Za-z_][A-Za-z0-9_]*$/.test(t),"E_EXPR");let scope=ns,name=t;
    if(peek()==="."){take();check(aliases.has(t),"E_ALIAS");scope=aliases.get(t);name=id();check(peek()==="(","E_QUALIFIED");}
    if(peek()==="("){take();const a=[];if(peek()!==")"){while(true){a.push(expr());if(peek()!==",")break;take();}}need(")");v=["call",scope+":"+name,a];}else v=["var",name];}
   while(Object.hasOwn(prec,peek())&&prec[peek()]>=level){const op=take();v=["bin",op,v,expr(prec[op]+1)];}return v;
  }
  function ret(){need("return");const x=expr();need(";");return x;}
  while(peek()==="import"){take();need("module");const a=id();need("from");const p=take();need(";");const path=p.slice(1,-1);check(/^"stdlib\/core\/query_[a-z]+\.atto"$/.test(p)&&Object.hasOwn(files,path)&&!aliases.has(a),"E_IMPORT");aliases.set(a,path);}
  while(i<ts.length){need("pub");need("fnc");const name=id();need("(");const args=[];
   if(peek()!==")"){while(true){const t=type(),n=id();check(!args.some(a=>a.n===n),"E_DUP_ARG");args.push({t,n});if(peek()!==",")break;take();}}
   need(")");need("->");const result=type();need("{");const branches=[];
   while(peek()==="if"){take();const cond=expr();need("then");const value=ret();need("fi");branches.push([cond,value]);}
   const end=ret();need("}");const key=ns+":"+name;check(!defs.has(key),"E_DUP_FN");defs.set(key,{args,result,branches,end});}
 }
 const checked=(t,v)=>t==="int"?bounded(v):truth(v);
 function call(name,args,depth=0){check(depth<32,"E_RECURSION");const f=defs.get(name);check(f&&args.length===f.args.length,"E_CALL");const env=new Map(f.args.map((a,i)=>[a.n,checked(a.t,args[i])]));
  function ev(x){const [kind,a,b,c]=x;
   if(kind==="lit")return typeof a==="bigint"?bounded(a):a;
   if(kind==="var"){check(env.has(a),"E_VAR");return env.get(a);}
   if(kind==="call")return call(a,b.map(ev),depth+1);
   if(kind==="un"){if(a==="-"){if(b[0]==="lit"&&typeof b[1]==="bigint")return bounded(-b[1]);return bounded(-bounded(ev(b)));}return !truth(ev(b));}
   const l=ev(b);if(a==="&&")return truth(l)&&truth(ev(c));if(a==="||")return truth(l)||truth(ev(c));const r=ev(c);
   if(a==="=="||a==="!="){check(typeof l===typeof r,"E_EQ_TYPE");return a==="=="?l===r:l!==r;}
   bounded(l);bounded(r);switch(a){case "<":return l<r;case ">":return l>r;case "<=":return l<=r;case ">=":return l>=r;case "+":return bounded(l+r);case "-":return bounded(l-r);default:throw Error("E_OPERATOR");}
  }
  for(const [cond,v] of f.branches)if(truth(ev(cond)))return checked(f.result,ev(v));return checked(f.result,ev(f.end));
 }
 for(const [p,s] of Object.entries(files))parse(s,p);
 const B="stdlib/core/query_bounds.atto:",T="stdlib/core/query_truth.atto:",R="stdlib/core/query_range.atto:";
 let guests=0,bounds=0,algebra=0,ranges=0,controls=0;
 for(const n of ["query_bounds","query_truth","query_range","query_key","query_index"]){check(call("conformance/relational/"+n+".atto:main",[])===0n,"guest reference "+n);guests++;}
 const domain=[min,min+1n,-2n,-1n,0n,1n,2n,max-1n,max];
 for(const n of domain)for(const i of domain){check(call(B+"query_row_valid",[n,i])===(n>=0n&&i>=0n&&i<n),"bounds");bounds++;}
 for(const n of domain)for(const i of domain)for(const s of domain){check(call(B+"query_count_can_advance",[s,i,n])===(s>=0n&&s<=i&&i<n),"advance");bounds++;}
 for(const v of [false,true]){check(call(B+"query_flag",[v])===(v?1n:0n),"flag");bounds++;}
 const flags=[min,-1n,0n,1n,2n,3n,max],valid=x=>x>=0n&&x<=2n;
 const and=[[0n,0n,0n],[0n,1n,2n],[0n,2n,2n]],or=[[0n,1n,2n],[1n,1n,1n],[2n,1n,2n]];
 for(const a of flags){check(call(B+"query_flag_valid",[a])===(a===0n||a===1n),"flag validity");bounds++;
  check(call(T+"query_truth_valid",[a])===valid(a),"truth valid");check(call(T+"query_truth_not",[a])===(valid(a)?[1n,0n,2n][Number(a)]:-1n),"not");check(call(T+"query_truth_keep",[a])===(valid(a)?a===1n?1n:0n:-1n),"keep");algebra+=3;
  for(const b of flags){const ok=valid(a)&&valid(b);check(call(T+"query_truth_and",[a,b])===(ok?and[Number(a)][Number(b)]:-1n),"and");check(call(T+"query_truth_or",[a,b])===(ok?or[Number(a)][Number(b)]:-1n),"or");algebra+=2;}}
 for(const a of domain)for(const b of domain)for(const c of domain)for(const d of domain){check(call(R+"query_range_intersects",[a,b,c,d])===(a<=b&&c<=d&&a<=d&&c<=b),"overlap");ranges++;
  for(const x of domain){check(call(R+"query_range_matches_both",[a,b,c,d,x])===(a<=x&&x<=b&&c<=x&&x<=d),"range");ranges++;}}
 for(const [src,err] of [["pub fnc x() -> int { return @; }","E_LEX"],["pub fnc x() int { return 1; }","E_EXPECT_"]]){
  let e;try{parse(src,"negative:"+controls)}catch(x){e=x.message;}check(e?.startsWith(err),"negative syntax");controls++;}
 let e;try{call(B+"query_row_valid",[true,0n])}catch(x){e=x.message;}check(e==="E_I64","type rejection");controls++;
 const original=files["stdlib/core/query_bounds.atto"],mutant=original.replace("ordinal < count","ordinal <= count");check(original!==mutant,"mutation missing");parse(mutant,"mutant");
 check(call("mutant:query_row_valid",[3n,3n])!==false,"boundary mutant not detected");controls++;
 const K="stdlib/core/query_key.atto:",keys=[];
 for(const a of [min,-1n,0n,1n,max])for(const b of [min,-1n,0n,1n,max])for(const c of [min,-1n,0n,1n,max])keys.push([a,b,c]);
 let keyPairs=0;
 for(let i=0;i<keys.length;i++)for(let j=0;j<keys.length;j++){check(call(K+"query_key_less",[...keys[i],...keys[j]])===(i<j),"key order");check(call(K+"query_key_equal",[...keys[i],...keys[j]])===(i===j),"key equality");keyPairs++;}
 const I="stdlib/core/query_index.atto:";
 let indexChecks=0;
 for(const a of domain)for(const b of domain)for(const c of domain){
  check(call(I+"query_index_insert_valid",[a,b,c])===(0n<=c&&c<=b&&b<a),"insert admission");
  check(call(I+"query_index_erase_valid",[a,b,c])===(0n<=c&&c<b&&b<=a),"erase admission");
  check(call(I+"query_index_cursor_valid",[a,b,c])===(0n<=b&&b<=c&&c<=a),"cursor interval");
  check(call(I+"query_index_cursor_next_valid",[a,b,c])===(0n<=b&&b<c&&c<=a),"cursor advancement");
  indexChecks+=4;
 }
 return {guests,bounds,algebra,ranges,controls,keyPairs,indexChecks,evidence:"RESTRICTED_SOURCE_INTERPRETER_ONLY"};
}
const names=['query_bounds','query_truth','query_range','query_key','query_index'];
const paths=names.flatMap(n=>[`stdlib/core/${n}.atto`,`conformance/relational/${n}.atto`]);
const files=Object.fromEntries(paths.map(p=>[p,readFileSync(new URL('../'+p,import.meta.url),'utf8')]));
console.log(JSON.stringify(qualify(files)));
