// Bounded abstract streaming admission model. Not a lexer or compiler.
// Counters are logical resources; a backend must prove measurement refinement.
const CAP={bytes:3,tokens:3,decls:2,window:1,perDecl:2};
const initial={phase:'open',bytes:0,tokens:0,decls:0,window:0,perDecl:0,active:false,staged:0};
const ops=['byte','begin','token','consume','stage','invalid','seal','publish','abort'];
const mutations=['refund_token','over_window','stage_unchecked','publish_early','retain_aborted','retry_aborted'];
function abort(s,mutation) {
  return {...s,phase:'aborted',active:false,window:0,perDecl:0,staged:mutation==='retain_aborted'?s.staged:0};
}
function step(s,op,mutation='') {
  if(s.phase==='published')return s;
  if(s.phase==='aborted')return mutation==='retry_aborted'&&op==='begin'?{...initial}:s;
  if(op==='abort')return abort(s,mutation);
  if(op==='publish')return s.phase==='sealed'||mutation==='publish_early'?{...s,phase:'published'}:abort(s,mutation);
  if(s.phase!=='open')return abort(s,mutation);
  if(op==='byte'&&s.bytes<CAP.bytes)return {...s,bytes:s.bytes+1};
  if(op==='begin'&&!s.active&&s.decls<CAP.decls)return {...s,active:true,decls:s.decls+1};
  if(op==='token'&&s.active&&s.tokens<CAP.tokens&&s.perDecl<CAP.perDecl&&(s.window<CAP.window||mutation==='over_window'))
    return {...s,tokens:s.tokens+1,perDecl:s.perDecl+1,window:s.window+1};
  if(op==='consume'&&s.active&&s.window>0)return {...s,window:s.window-1,tokens:s.tokens-(mutation==='refund_token'?1:0)};
  if((op==='stage'||(op==='invalid'&&mutation==='stage_unchecked'))&&s.active&&s.window===0&&s.perDecl>0)
    return {...s,active:false,perDecl:0,staged:s.staged+1};
  if(op==='seal'&&!s.active&&s.staged>0&&s.staged===s.decls)return {...s,phase:'sealed'};
  return abort(s,mutation);
}
function invariant(s,t,op) {
  for(const k of Object.keys(CAP))if(!Number.isSafeInteger(t[k])||t[k]<0||t[k]>CAP[k])return 'cap:'+k;
  for(const k of ['bytes','tokens','decls'])if(t[k]<s[k])return 'refund:'+k;
  if(t.window>t.perDecl||t.perDecl>t.tokens)return 'live accounting';
  if(t.staged>t.decls)return 'staged accounting';
  if(!t.active&&(t.window!==0||t.perDecl!==0))return 'live after close';
  if(t.phase==='aborted'&&(t.active||t.staged!==0))return 'abort retained staging';
  if((s.phase==='published'||s.phase==='aborted')&&JSON.stringify(t)!==JSON.stringify(s))return 'terminal mutation';
  if(t.phase==='open'&&t.decls!==t.staged+Number(t.active))return 'declaration accounting';
  if(t.phase==='sealed'&&(t.active||t.staged===0||t.staged!==t.decls))return 'incomplete seal';
  if(t.phase==='published'&&s.phase!=='published'&&(s.phase!=='sealed'||op!=='publish'))return 'early publication';
  if(t.staged>s.staged&&op!=='stage')return 'unverified stage';
  return null;
}
function explore(mutation='') {
  const queue=[{s:initial,history:[]}],seen=new Set([JSON.stringify(initial)]);
  let transitions=0,published=0,aborted=0;
  for(let i=0;i<queue.length;i++){
    const {s,history}=queue[i];
    if(s.phase==='published')published++;
    if(s.phase==='aborted')aborted++;
    for(const op of ops){
      const t=step(s,op,mutation);transitions++;
      const error=invariant(s,t,op);
      if(error)return {mutation,error,history:[...history,op]};
      const key=JSON.stringify(t);
      if(!seen.has(key)){seen.add(key);queue.push({s:t,history:[...history,op]});}
    }
  }
  return {states:seen.size,transitions,published,aborted};
}
const baseline=explore();
if(baseline.error||!baseline.published||!baseline.aborted)throw Error(JSON.stringify(baseline));
const controls=mutations.map(m=>explore(m));
if(controls.some(c=>!c.error))throw Error('mutation survived');
console.log(JSON.stringify({baseline,controls},null,2));
