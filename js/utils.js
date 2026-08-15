export const $ = id => document.getElementById(id);

export function hexToRgb(h){
  h = h.replace('#','');
  return [parseInt(h.slice(0,2),16), parseInt(h.slice(2,4),16), parseInt(h.slice(4,6),16)];
}
export function mixHex(a,b,t){
  const A=hexToRgb(a), B=hexToRgb(b);
  const r=Math.round(A[0]+(B[0]-A[0])*t), g=Math.round(A[1]+(B[1]-A[1])*t), bl=Math.round(A[2]+(B[2]-A[2])*t);
  return `rgb(${r},${g},${bl})`;
}
export function withAlpha(hex,a){
  const [r,g,b]=hexToRgb(hex);
  return `rgba(${r},${g},${b},${a})`;
}

// Rounded rect path (with fallback for browsers without ctx.roundRect)
export function rr(c,x,y,w,h,r){
  r = Math.min(r, w/2, h/2);
  if(c.roundRect){ c.beginPath(); c.roundRect(x,y,w,h,r); return; }
  c.beginPath();
  c.moveTo(x+r,y);
  c.arcTo(x+w,y,x+w,y+h,r); c.arcTo(x+w,y+h,x,y+h,r);
  c.arcTo(x,y+h,x,y,r); c.arcTo(x,y,x+w,y,r);
  c.closePath();
}

// Single-line ellipsis for canvas text
export function ellip(c,text,maxW){
  if(c.measureText(text).width<=maxW) return text;
  while(text.length && c.measureText(text+'…').width>maxW) text=text.slice(0,-1);
  return text+'…';
}

// Greedy word-wrap into at most maxRows rows. Returns null if the text
// still doesn't fit within that many rows (caller should shrink the font
// and retry) rather than ever truncating mid-word.
function greedyWrap(c,text,maxW,maxRows){
  const words=text.split(' ');
  const rows=[];
  let row='';
  for(const w of words){
    const test=row?row+' '+w:w;
    if(c.measureText(test).width>maxW && row){
      rows.push(row);
      if(rows.length>=maxRows) return null;
      row=w;
      if(c.measureText(row).width>maxW) return null; // single word too wide even alone
    }else{
      row=test;
    }
  }
  if(row) rows.push(row);
  return rows;
}

// Fits `text` into maxRows rows within maxW by shrinking the font from
// startPx down to minPx (2px steps) — full words survive at a smaller
// size instead of being cut off with an ellipsis. Only falls back to a
// single ellipsized row if it still won't fit at minPx. Leaves ctx.font
// set to the size it settled on.
export function wrapFit(c,text,maxW,weight,family,startPx,minPx,maxRows){
  for(let px=startPx; px>=minPx; px-=2){
    c.font=`${weight} ${px}px ${family}`;
    const rows=greedyWrap(c,text,maxW,maxRows);
    if(rows) return {rows,px};
  }
  c.font=`${weight} ${minPx}px ${family}`;
  return {rows:[ellip(c,text,maxW)], px:minPx};
}

// Draws img filling the x/y/w/h box, cropping the overflow instead of
// stretching it — cover art is often not square and squashing it looks awful.
// Callers clip to whatever shape they want first (rounded rect, circle…).
export function drawImageCover(c,img,x,y,w,h){
  const s=Math.max(w/img.width, h/img.height);
  const dw=img.width*s, dh=img.height*s;
  c.drawImage(img, x+(w-dw)/2, y+(h-dh)/2, dw, dh);
}

// Browsers leave file.type empty for plenty of legitimate audio files
// (.m4a, .flac, .opus on some platforms), so fall back to the extension.
const AUDIO_EXT=/\.(mp3|wav|m4a|aac|ogg|oga|opus|flac|weba|webm|aiff?)$/i;
export const isAudioFile = f => !!f && (f.type.startsWith('audio') || AUDIO_EXT.test(f.name));

export function fmtTime(s){
  if(!isFinite(s)) return '0:00';
  s=Math.max(0,Math.floor(s));
  return Math.floor(s/60)+':'+String(s%60).padStart(2,'0');
}

// "1:25", "85", "1:25.5" -> seconds. null when it isn't a time at all, so
// callers can reject typos instead of silently recording from 0:00.
// With a colon the seconds field must be 00–59; without one the whole value
// is seconds, so "85" and "45" behave the same way instead of one failing.
export function parseTime(s){
  const str=String(s).trim();
  let m=str.match(/^(\d+):([0-5]\d)(?:[.,](\d{1,2}))?$/);
  if(m) return (+m[1])*60 + (+m[2]) + (m[3]?+('0.'+m[3]):0);
  m=str.match(/^(\d+)(?:[.,](\d{1,2}))?$/);
  if(m) return (+m[1]) + (m[2]?+('0.'+m[2]):0);
  return null;
}

export const clamp = (v,lo,hi)=>Math.min(hi,Math.max(lo,v));
export const easeOut = t=>1-Math.pow(1-t,3);

// Generic image-file loader; revokes the object URL after decode
export function loadImageFile(file, cb){
  if(!file || !file.type.startsWith('image')) return;
  const url = URL.createObjectURL(file);
  const img = new Image();
  img.onload = ()=>{ cb(img); URL.revokeObjectURL(url); };
  img.onerror = ()=>URL.revokeObjectURL(url);
  img.src = url;
}
