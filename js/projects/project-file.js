import {validateSettings} from '../core/prefs.js';
import {validCuts} from '../edit/looks.js';

// 4-byte signature, little-endian manifest length and CRC32, UTF-8 JSON,
// then the original media bytes in manifest order. No base64 or full video buffers.
const signature='VBP1', headerSize=12, maxManifest=32*1024*1024;
const encoder=new TextEncoder(), decoder=new TextDecoder('utf-8',{fatal:true});
const table=Uint32Array.from({length:256},(_,i)=>{
  for(let n=0;n<8;n++) i=(i>>>1)^((i&1)?0xedb88320:0);
  return i;
});
async function checksum(blob){
  let crc=-1;
  for(let start=0;start<blob.size;start+=4194304){
    const bytes=new Uint8Array(await blob.slice(start,start+4194304).arrayBuffer());
    for(let i=0;i<bytes.length;i++) crc=table[(crc^bytes[i])&255]^(crc>>>8);
  }
  return ~crc>>>0;
}
function check(ok){
  if(!ok) throw Error('Invalid or damaged .vbproject file. Choose another backup.');
}
const text=v=>typeof v==='string', finite=Number.isFinite;
const timed=v=>text(v?.text) && (v.time===null || finite(v.time));

function validateEntry(entry,ids){
  check(text(entry?.name) && finite(entry.duration) && entry.duration>0 && finite(entry.position));
  validateSettings(entry.prefs);
  const o=entry.options, l=entry.lyrics;
  check(text(o?.title) && text(o.artist) && finite(o.recFrom) && finite(o.recTo) &&
    [.25,.5,1].includes(o.vidRate) &&
    ['recRange','customBg','useCustomArt','videoBg'].every(k=>typeof o[k]==='boolean'));
  for(const p of ['bg','cover','vid']){
    check(['cover','contain'].includes(o[p+'Fit']) && finite(o[p+'Zoom']) &&
      o[p+'Zoom']>=100 && o[p+'Zoom']<=400 &&
      ['X','Y'].every(k=>finite(o[p+k]) && Math.abs(o[p+k])<=100));
  }
  check(text(l?.source) && finite(l.offsetMs) && typeof l.edited==='boolean' &&
    typeof l.plain==='boolean' && Array.isArray(l.lines) &&
    l.lines.every(line=>timed(line) && (line.words==null ||
      (Array.isArray(line.words) && line.words.every(timed)))));
  check(Array.isArray(entry.cuts) && validCuts(entry.cuts,entry.duration).length===entry.cuts.length);
  check(text(entry.files?.audio) && Object.entries(entry.files).every(([kind,key])=>
    ['audio','cover','background','video'].includes(kind) && ids.has(key)));
}

export async function packProject({current,history},media){
  const files=[];
  for(const [key,file] of media){
    check(file instanceof Blob);
    files.push({key,name:file.name||'media',type:file.type,size:file.size,crc:await checksum(file)});
  }
  const manifest=new Blob([JSON.stringify({current,history,files})]);
  if(manifest.size>maxManifest) throw Error('Project metadata exceeds 32 MiB.');
  const header=new DataView(new ArrayBuffer(headerSize));
  new Uint8Array(header.buffer).set(encoder.encode(signature));
  header.setUint32(4,manifest.size,true);
  header.setUint32(8,await checksum(manifest),true);
  return new Blob([header,manifest,...media.values()],{type:'application/octet-stream'});
}

export async function unpackProject(file,uid){
  const header=new DataView(await file.slice(0,headerSize).arrayBuffer());
  if(header.byteLength!==headerSize || decoder.decode(new Uint8Array(header.buffer,0,4))!==signature)
    throw Error('Unsupported file. Choose a VB Studio .vbproject backup.');
  const length=header.getUint32(4,true);
  let offset=headerSize+length;
  check(length<=maxManifest && offset<=file.size);
  const manifest=file.slice(headerSize,offset);
  check(await checksum(manifest)===header.getUint32(8,true));
  const {current,history,files}=JSON.parse(await manifest.text());
  check(Array.isArray(history) && history.length<=12 && Array.isArray(files) && files.length<=52);
  const ids=new Map(), media=new Map();
  for(const item of files){
    check(text(item?.key) && !ids.has(item.key) && text(item.name) && text(item.type) &&
      Number.isSafeInteger(item.size) && item.size>0 && offset+item.size<=file.size);
    const key=uid();
    ids.set(item.key,key);
    const bytes=file.slice(offset,offset+item.size);
    media.set(key,new File([bytes],item.name,{type:item.type}));
    offset+=item.size;
  }
  check(offset===file.size);
  const used=new Set();
  for(const entry of [current,...history]){
    validateEntry(entry,ids);
    if(entry!==current) check(finite(entry.savedAt));
    for(const kind of Object.keys(entry.files)){
      const key=ids.get(entry.files[kind]);
      entry.files[kind]=key;
      used.add(key);
    }
  }
  check(used.size===media.size);
  for(const {key,crc} of files) check(await checksum(media.get(ids.get(key)))===crc);
  return {current,history,media};
}
