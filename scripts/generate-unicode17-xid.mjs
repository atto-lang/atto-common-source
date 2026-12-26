// Unicode data © 2025 Unicode, Inc. https://www.unicode.org/license.txt
// Candidate generator: raw properties only; not lexer admission or NFC.
import { readFileSync, writeFileSync } from 'node:fs';
import { createHash } from 'node:crypto';
import { pathToFileURL } from 'node:url';
const SOURCE={
  "version": "17.0.0",
  "url": "https://www.unicode.org/Public/17.0.0/ucd/DerivedCoreProperties.txt",
  "mirrorBlob": "f327784bf3956436efeb85e213fc637d7b3c0207",
  "sha256": "24c7fed1195c482faaefd5c1e7eb821c5ee1fb6de07ecdbaa64b56a99da22c08",
  "copyright": "© 2025 Unicode, Inc.",
  "license": "https://www.unicode.org/license.txt"
};
export function generate(text) {
  if(!text.startsWith("# DerivedCoreProperties-17.0.0.txt\n")) throw Error("wrong UCD version/header");
  const properties={XID_Start:[],XID_Continue:[]};
  for(const raw of text.split(/\r?\n/)){
    const line=raw.split("#",1)[0].trim();
    if(!line)continue;
    const parts=line.split(";").map(s=>s.trim()), name=parts[1];
    if(!Object.hasOwn(properties,name))continue;
    if(parts.length!==2)throw Error("invalid property row");
    const m=/^([0-9A-F]{4,6})(?:\.\.([0-9A-F]{4,6}))?$/.exec(parts[0]);
    if(!m)throw Error("invalid code point range");
    const lo=parseInt(m[1],16),hi=parseInt(m[2]??m[1],16),rows=properties[name],last=rows.at(-1);
    if(lo>hi||hi>0x10ffff||(lo<=0xdfff&&hi>=0xd800)||last&&lo<=last[1])throw Error("invalid/overlapping/unordered scalar range");
    if(last&&lo===last[1]+1)last[1]=hi;else rows.push([lo,hi]);
  }
  const expected={XID_Start:145893,XID_Continue:149221};
  for(const name of Object.keys(expected))if(properties[name].reduce((n,[a,b])=>n+b-a+1,0)!==expected[name])throw Error("wrong property cardinality: "+name);
  for(const [lo,hi] of properties.XID_Start)if(!contains(properties.XID_Continue,lo)||!properties.XID_Continue.some(([a,b])=>a<=lo&&hi<=b))throw Error("XID_Start not subset of XID_Continue");
  return {schema:"atto.unicode.xid-ranges/v1",source:SOURCE,counts:expected,properties};
}
export function contains(ranges,cp) {
  if(!Number.isInteger(cp)||cp<0||cp>0x10ffff||(cp>=0xd800&&cp<=0xdfff))return false;
  let lo=0,hi=ranges.length;
  while(lo<hi){const mid=lo+Math.floor((hi-lo)/2),[a,b]=ranges[mid];if(cp<a)hi=mid;else if(cp>b)lo=mid+1;else return true;}
  return false;
}
export function render(data) {
  return JSON.stringify(data)+"\n";
}
if(process.argv[1] && import.meta.url===pathToFileURL(process.argv[1]).href){
  if(process.argv.length!==4)throw Error('usage: node scripts/generate-unicode17-xid.mjs DerivedCoreProperties.txt output.json');
  const bytes=readFileSync(process.argv[2]);
  if(createHash('sha256').update(bytes).digest('hex')!==SOURCE.sha256)throw Error('UCD input digest mismatch');
  const text=new TextDecoder('utf-8',{fatal:true,ignoreBOM:true}).decode(bytes);
  writeFileSync(process.argv[3],render(generate(text)),{flag:'wx'});
}
