import { THEMES } from '../core/config.js';
import { state } from '../core/state.js';

/*
  Auto palette: pull a usable three-accent theme out of the cover art.

  The naive version — take the most common pixels — reliably produces mud.
  Album art is mostly dark backgrounds, near-black shadows and blown-out
  highlights, none of which read as an accent on a dark stage. So:

  - downscale hard first; we want the impression of the image, not its detail
  - cover-fit, so a letterboxed cover doesn't vote with its black bars
  - throw away near-black, near-white and near-grey pixels before counting
  - bucket what's left by hue and rank by how much of the image it occupies
  - force the winners into a light band, because every accent is drawn on a
    dark background and an extracted navy would simply be invisible

  A genuinely monochrome cover has no hue to find, so it falls back to a
  neutral ramp rather than inventing colour that isn't there.
*/

const SIZE=44;        // sample resolution
const BUCKETS=18;     // 20° of hue each

// Saturation first, brightness as a floor. Forcing every hue to one perceived
// brightness is physically impossible without bleaching: a fully saturated red
// tops out around 0.30 luminance, so matching it to a yellow turns it pink.
// Instead each accent sits at its own lightness and is only lifted if it would
// be too dim to carry on a near-black stage.
const ACCENT_L  =[0.58,0.50,0.43];   // HSL lightness, brightest first
const ACCENT_MIN=[0.42,0.34,0.28];   // perceived-luminance floor
const MONO_L    =[0.85,0.62,0.45];   // greys need a wider spread to read apart

const hooks=[];
export function onPaletteChange(fn){ hooks.push(fn); }

function rgbToHsl(r,g,b){
  r/=255; g/=255; b/=255;
  const mx=Math.max(r,g,b), mn=Math.min(r,g,b), l=(mx+mn)/2;
  if(mx===mn) return [0,0,l];
  const d=mx-mn;
  const s=l>0.5 ? d/(2-mx-mn) : d/(mx+mn);
  let h;
  if(mx===r) h=((g-b)/d+(g<b?6:0))/6;
  else if(mx===g) h=((b-r)/d+2)/6;
  else h=((r-g)/d+4)/6;
  return [h,s,l];
}

function hslToHex(h,s,l){
  const f=n=>{
    const k=(n+h*12)%12;
    const a=s*Math.min(l,1-l);
    const v=l-a*Math.max(-1,Math.min(k-3,Math.min(9-k,1)));
    return Math.round(v*255).toString(16).padStart(2,'0');
  };
  return `#${f(0)}${f(8)}${f(4)}`;
}

const clamp01=(v,lo,hi)=>Math.min(hi,Math.max(lo,v));

function relLum(hex){
  const n=parseInt(hex.slice(1),16);
  return ((n>>16&255)*0.299 + (n>>8&255)*0.587 + (n&255)*0.114)/255;
}

// Colour at the wanted lightness, lifted only as far as it takes to clear the
// brightness floor — so hues that are naturally bright keep their punch and
// only the dark ones (blues, deep purples) get raised.
function accentAt(h,s,l,floor){
  let hex=hslToHex(h,s,l);
  if(relLum(hex)>=floor) return hex;
  let lo=l, hi=0.98;
  for(let i=0;i<12;i++){
    const mid=(lo+hi)/2;
    hex=hslToHex(h,s,mid);
    if(relLum(hex)<floor) lo=mid; else hi=mid;
  }
  return hex;
}

// Returns {bg, accents:[3]} or null if the image can't be sampled.
export function extractPalette(img){
  let data;
  try{
    const c=document.createElement('canvas');
    c.width=SIZE; c.height=SIZE;
    const x=c.getContext('2d',{willReadFrequently:true});
    const k=Math.max(SIZE/img.width, SIZE/img.height);
    const dw=img.width*k, dh=img.height*k;
    x.drawImage(img,(SIZE-dw)/2,(SIZE-dh)/2,dw,dh);
    data=x.getImageData(0,0,SIZE,SIZE).data;
  }catch(_){
    return null;   // tainted canvas — nothing we can do, keep the old theme
  }

  const bins=Array.from({length:BUCKETS},()=>({n:0,h:0,s:0,l:0}));
  let darkH=0, darkS=0, darkL=1, midL=0, midN=0;

  for(let i=0;i<data.length;i+=4){
    const [h,s,l]=rgbToHsl(data[i],data[i+1],data[i+2]);
    if(l<0.10||l>0.94) continue;          // shadows and blowouts vote for nothing
    midL+=l; midN++;
    if(l<darkL && s>0.08){ darkL=l; darkH=h; darkS=s; }
    if(s<0.16) continue;                  // greys make muddy accents
    const b=bins[Math.min(BUCKETS-1,Math.floor(h*BUCKETS))];
    b.n++; b.h+=h; b.s+=s; b.l+=l;
  }

  const ranked=bins
    .map((b,i)=>({i, n:b.n, h:b.n?b.h/b.n:0, s:b.n?b.s/b.n:0, l:b.n?b.l/b.n:0}))
    .filter(b=>b.n>0)
    .sort((a,b)=>b.n-a.n);

  // A monochrome cover: no hue worth extracting, so don't invent one.
  if(!ranked.length || ranked[0].n < midN*0.02){
    return {
      bg:'#0D0D0F',
      accents:MONO_L.map(l=>hslToHex(0,0,l)),
      mono:true
    };
  }

  // Pick up to three hues that are actually distinguishable from each other.
  const picked=[];
  for(const b of ranked){
    if(picked.length>=3) break;
    if(picked.every(p=>Math.min(Math.abs(p.i-b.i),BUCKETS-Math.abs(p.i-b.i))>=2)) picked.push(b);
  }
  // Short of three, fan out from the dominant hue rather than repeating it.
  const base=picked[0];
  while(picked.length<3){
    const spin=picked.length===1?0.09:-0.11;
    picked.push({h:(base.h+spin+1)%1, s:base.s, i:-1});
  }

  const accents=picked.map((p,k)=>
    accentAt(p.h, clamp01(p.s,0.45,0.95), ACCENT_L[k], ACCENT_MIN[k]));
  // Background borrows the artwork's darkest tinted colour, crushed almost to
  // black — a tinted stage sits under the art far better than flat charcoal.
  const bg=hslToHex(darkL<1?darkH:base.h, clamp01(darkL<1?darkS:base.s,0.15,0.5), 0.055);
  return {bg, accents, mono:false};
}

// Recomputes THEMES.auto from `img` (or resets it when there's no art) and
// notifies listeners so the active theme and swatches can refresh.
export function applyAutoPalette(img){
  const t=THEMES.auto;
  const before=t.accents.join()+t.bg;
  if(!img){
    t.bg=AUTO_FALLBACK.bg;
    t.accents=AUTO_FALLBACK.accents.slice();
    t.ready=false;
  }else{
    const p=extractPalette(img);
    if(p){ t.bg=p.bg; t.accents=p.accents; t.mono=p.mono; t.ready=true; }
  }
  if(before!==t.accents.join()+t.bg) for(const fn of hooks) fn();
}

const AUTO_FALLBACK={bg:'#0F1012', accents:['#F1EEE6','#D9A44A','#6B7078']};

/* The Image theme comes from the project's background photo, never the cover.
   `stored` is the palette the project kept, for when the photo can't be read;
   `from` says which of the three it is. */
export function imageTheme(img, stored){
  const p=img && extractPalette(img);
  if(p) return {bg:p.bg, accents:p.accents, mono:p.mono, ready:true, from:'photo'};
  if(stored?.length)
    return {bg:stored[0], accents:stored.slice(1), mono:false, ready:true, from:'saved'};
  const {bg,accents}=THEMES.studio;
  return {bg, accents:[...accents], mono:false, ready:false, from:'none'};
}

/* Recomputes THEMES.image and notifies. The project keeps the colours of a new
   photo (`keep`), or once the theme is in use: merely opening older work must
   not change it. */
export function applyImagePalette(img, keep=state.theme==='image'){
  const t=THEMES.image, before=[t.from,t.bg,...t.accents].join();
  const next=imageTheme(img, state.imagePalette);
  const colours=[next.bg,...next.accents];
  if(next.from==='photo' && (keep || state.imagePalette.length) &&
     colours.join()!==state.imagePalette.join()) state.imagePalette=colours;
  Object.assign(t,next);
  if(before!==[t.from,t.bg,...t.accents].join()) for(const fn of hooks) fn();
}
