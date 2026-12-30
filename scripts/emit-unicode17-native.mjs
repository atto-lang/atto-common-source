// Unicode data © 2025 Unicode, Inc.; see contracts/unicode/LICENSE.
import { readFileSync, writeFileSync } from 'node:fs';
import { createHash } from 'node:crypto';
import { pathToFileURL } from 'node:url';
const expectedBlob='e59b26ad07affc722d8eee352ce7aad93f420719';
export function emit(data) {
  if(data.schema!=='atto.unicode.xid-ranges/v1'||data.source.version!=='17.0.0')throw Error('wrong profile');
  const names=['XID_Start','XID_Continue'];
  for(const [i,name] of names.entries()){
    const rows=data.properties[name];let last=-2,count=0;
    if(rows.length!==[691,806][i])throw Error('wrong range count');
    for(const [a,b] of rows){
      if(!Number.isInteger(a)||!Number.isInteger(b)||a<=last+1||a<0||b<a||b>0x10ffff||(a<=0xdfff&&b>=0xd800))throw Error('invalid range');
      count+=b-a+1;last=b;
    }
    if(count!==[145893,149221][i])throw Error('wrong cardinality');
  }
  const cpp=['// Generated from Unicode 17.0.0; do not edit. See contracts/unicode/LICENSE.','#pragma once','#include <array>','#include <cstdint>','#include <cstddef>','namespace atto::unicode17 {','struct Range { std::uint32_t lo, hi; };','static_assert(sizeof(Range) == 8);'];
  const rs=['// Generated from Unicode 17.0.0; do not edit. See contracts/unicode/LICENSE.'];
  for(const [i,p] of names.entries()){
    const name=['start_ranges','continue_ranges'][i], rows=data.properties[p];
    cpp.push('inline constexpr std::array<Range, '+rows.length+'> '+name+' = {{');
    rs.push('pub static '+name.toUpperCase()+': [(u32, u32); '+rows.length+'] = [');
    for(const [a,b] of rows){cpp.push('    {'+a+'u, '+b+'u},');rs.push('    ('+a+', '+b+'),');}
    cpp.push('}};');rs.push('];');
  }
  cpp.push('template<std::size_t N> constexpr bool contains(const std::array<Range,N>& ranges, std::uint32_t cp) noexcept {','    if (cp > 0x10ffffu || (cp >= 0xd800u && cp <= 0xdfffu)) return false;','    std::size_t lo=0, hi=N;','    while(lo<hi) {','        const auto mid=lo+(hi-lo)/2;','        if(cp<ranges[mid].lo) hi=mid;','        else if(cp>ranges[mid].hi) lo=mid+1;','        else return true;','    }','    return false;','}','constexpr bool xid_start(std::uint32_t cp) noexcept { return contains(start_ranges,cp); }','constexpr bool xid_continue(std::uint32_t cp) noexcept { return contains(continue_ranges,cp); }','}'); 
  rs.push('fn contains(ranges: &[(u32,u32)], cp: u32) -> bool {','    if cp > 0x10ffff || (0xd800..=0xdfff).contains(&cp) { return false; }','    let (mut lo, mut hi) = (0, ranges.len());','    while lo < hi {','        let mid = lo + (hi-lo)/2;','        let (a,b) = ranges[mid];','        if cp < a { hi=mid; } else if cp > b { lo=mid+1; } else { return true; }','    }','    false','}','pub fn xid_start(cp:u32)->bool { contains(&START_RANGES,cp) }','pub fn xid_continue(cp:u32)->bool { contains(&CONTINUE_RANGES,cp) }');
  return {cpp:cpp.join('\n')+'\n',rust:rs.join('\n')+'\n'};
}
if(process.argv[1]&&import.meta.url===pathToFileURL(process.argv[1]).href){
  if(process.argv.length!==5)throw Error('usage: node scripts/emit-unicode17-native.mjs artifact.json output.hpp output.rs');
  const bytes=readFileSync(process.argv[2]);
  const hash=createHash('sha1').update('blob '+bytes.length+'\0').update(bytes).digest('hex');
  if(hash!==expectedBlob)throw Error('unreviewed table artifact');
  const out=emit(JSON.parse(new TextDecoder('utf-8',{fatal:true,ignoreBOM:true}).decode(bytes)));
  writeFileSync(process.argv[3],out.cpp,{flag:'wx'});
  writeFileSync(process.argv[4],out.rust,{flag:'wx'});
}
