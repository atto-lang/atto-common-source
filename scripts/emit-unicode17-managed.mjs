// Unicode data © 2025 Unicode, Inc.; see contracts/unicode/LICENSE.
// Generate bounded decision trees: no managed array or per-lookup allocation.
import {readFileSync,writeFileSync} from 'node:fs';
import {createHash} from 'node:crypto';
import {pathToFileURL} from 'node:url';
import {emit as validateNative} from './emit-unicode17-native.mjs';
const blob='e59b26ad07affc722d8eee352ce7aad93f420719';
export function emitManaged(data) {
  validateNative(data);
  const props=['XID_Start','XID_Continue'];
  const names=['xidStart','xidContinue'];
  const js=['// Generated Unicode 17.0.0 raw XID properties; see contracts/unicode/LICENSE.'];
  const java=['// Generated Unicode 17.0.0 raw XID properties; see contracts/unicode/LICENSE.','public final class Xid17 {','  private Xid17() {}'];
  const cs=['// Generated Unicode 17.0.0 raw XID properties; see contracts/unicode/LICENSE.','internal static class Xid17 {'];
  // A balanced binary tree with disjoint intervals; absent leaves are false.
  function tree(rows,lo,hi,indent) {
    if(lo===hi)return [indent+'return false;'];
    const mid=lo+Math.floor((hi-lo)/2),[a,b]=rows[mid];
    return [
      indent+'if (cp < '+a+') {',
      ...tree(rows,lo,mid,indent+'  '),
      indent+'} else if (cp <= '+b+') {',
      indent+'  return true;',
      indent+'} else {',
      ...tree(rows,mid+1,hi,indent+'  '),
      indent+'}'
    ];
  }
  for(const [i,p] of props.entries()){
    const n=names[i],rows=data.properties[p];
    js.push('export function '+n+'(cp) {','  if (!Number.isInteger(cp) || cp < 0 || cp > 1114111) return false;',...tree(rows,0,rows.length,'  '),'}');
    java.push('  public static boolean '+n+'(int cp) {','    if (cp < 0 || cp > 1114111) return false;',...tree(rows,0,rows.length,'    '),'  }');
    cs.push('  internal static bool '+n+'(int cp) {','    if (cp < 0 || cp > 1114111) return false;',...tree(rows,0,rows.length,'    '),'  }');
  }
  java.push('}');cs.push('}');
  return {js:js.join('\n')+'\n',java:java.join('\n')+'\n',cs:cs.join('\n')+'\n'};
}
if(process.argv[1]&&import.meta.url===pathToFileURL(process.argv[1]).href){
  if(process.argv.length!==6)throw Error('usage: node scripts/emit-unicode17-managed.mjs artifact.json output.mjs Xid17.java Xid17.cs');
  const bytes=readFileSync(process.argv[2]);
  const hash=createHash('sha1').update('blob '+bytes.length+'\0').update(bytes).digest('hex');
  if(hash!==blob)throw Error('unreviewed table artifact');
  const data=JSON.parse(new TextDecoder('utf-8',{fatal:true,ignoreBOM:true}).decode(bytes)),out=emitManaged(data);
  for(const [path,content] of [[process.argv[3],out.js],[process.argv[4],out.java],[process.argv[5],out.cs]])writeFileSync(path,content,{flag:'wx'});
}
