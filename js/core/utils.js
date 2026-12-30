import {whenFree} from './take.js';

export const $ = id => document.getElementById(id);

// Safari on iPhone and iPad. An iPad passes for a Mac, but no Mac has a touch screen.
export const appleTouch = /iP(hone|ad|od)/.test(navigator.userAgent) ||
  /Macintosh/.test(navigator.userAgent) && navigator.maxTouchPoints>1;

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

// wrapFit() that gives a long text more rows, up to three, rather than settle on
// a size below `readable`. Text that reaches it in maxRows is fitted as before.
export function wrapReadable(c,text,maxW,weight,family,startPx,minPx,maxRows,readable){
  const floor=Math.min(readable,startPx);
  let fit=wrapFit(c,text,maxW,weight,family,startPx,minPx,maxRows);
  for(let rows=maxRows+1; fit.px<floor && rows<=maxRows+3; rows++)
    fit=wrapFit(c,text,maxW,weight,family,startPx,minPx,rows);
  return fit;
}

// How far centred text reaches to the side of its anchor. textAlign must be set.
export function inkReach(c,text){
  const m=c.measureText(text);
  return Math.max(m.actualBoundingBoxLeft,m.actualBoundingBoxRight);
}

// wrapFit() accepts a lone word that is too wide. This shrinks what it settled
// on, `fit`, until the widest row is no more than maxW.
export function squeeze(c,fit,maxW,weight,family){
  const widest=Math.max(...fit.rows.map(row=>c.measureText(row).width));
  if(widest>maxW) fit.px*=maxW/widest;
  c.font=`${weight} ${fit.px}px ${family}`;
  return fit;
}

// Draws img into the x/y/w/h box under an explicit framing, never stretching:
//   fit   'cover'   fill the box, crop what overflows
//         'contain' fit the whole image in, leaving gaps
//   zoom  1 = exactly that fit, higher crops in further
//   ox/oy -1..1 pan, 0 = centred. Positive moves the *view* toward the right
//         and bottom of the picture — i.e. +1 shows its right/bottom edge,
//         which is what dragging a slider rightwards is expected to do.
// Panning is limited to the overflow on each axis, so you can't drag the image
// off its own edge and open a gap you didn't ask for.
export function drawImageFramed(c,img,x,y,w,h,frame){
  // A <video>'s .width/.height are its *attributes* — usually 0 — so the
  // intrinsic size has to come from videoWidth/naturalWidth first or every
  // video would be framed against a zero-sized source.
  const iw=img.videoWidth || img.naturalWidth || img.width;
  const ih=img.videoHeight || img.naturalHeight || img.height;
  if(!iw || !ih) return;
  const f=frame||{};
  const fit=f.fit==='contain'
    ? Math.min(w/iw, h/ih)
    : Math.max(w/iw, h/ih);
  const s=fit*(f.zoom||1);
  const dw=iw*s, dh=ih*s;
  const slackX=Math.max(0,(dw-w)/2), slackY=Math.max(0,(dh-h)/2);
  c.drawImage(img,
    x+(w-dw)/2 - (f.ox||0)*slackX,
    y+(h-dh)/2 - (f.oy||0)*slackY,
    dw, dh);
}

// Plain centred cover-fit — the default framing.
export function drawImageCover(c,img,x,y,w,h){
  drawImageFramed(c,img,x,y,w,h,null);
}

// Browsers leave file.type empty for plenty of legitimate audio files
// (.m4a, .flac, .opus on some platforms), so fall back to the extension.
const AUDIO_EXT=/\.(mp3|wav|m4a|aac|ogg|oga|opus|flac|weba|webm|aiff?)$/i;
export const isAudioFile = f => !!f && (f.type.startsWith('audio') || AUDIO_EXT.test(f.name));

// .webm and .ogg are both containers — they can hold either. Trust the MIME
// type when the browser gives us one, and only guess from the extension when
// it doesn't. Callers test video first, since that's the ambiguous direction.
const VIDEO_EXT=/\.(mp4|mov|m4v|webm|mkv|ogv)$/i;
export const isVideoFile = f => !!f &&
  (f.type ? f.type.startsWith('video') : VIDEO_EXT.test(f.name));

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

// When the page has a moment to spare.
export const idle=fn=>window.requestIdleCallback ? requestIdleCallback(fn,{timeout:120}) : setTimeout(fn,30);

/* Generic image-file loader; revokes the object URL after decode. `use` says what the
   picture is for: a large one that is ready late must not replace the one chosen for the
   same after it. `failed(name)` if this browser can't read it, a HEIC say. */
const chosen = {};
export function loadImageFile(file, use, cb, failed){
  if(!file) return;
  const url = URL.createObjectURL(file);
  const img = chosen[use] = new Image(), latest = ()=>chosen[use]===img;
  img.onload = ()=>{ img.sourceFile=file; whenFree(()=>{ if(latest()) cb(img); },{asked:true}); URL.revokeObjectURL(url); };
  img.onerror = ()=>{ URL.revokeObjectURL(url); if(latest()) failed(file.name); };
  img.src = url;
}
