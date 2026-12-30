import {transitionAt,composite,smooth,lendBuffer} from './transitions.js';
import {poseAt,cameraRoom,cameraRect,pulseAt,pulseRect,STILL} from './camera.js';
import {photoShown,photoDirected,photoOnly,photoCut,photoCueAt,resolvePhoto,drawSweep,defocus} from './photo-cuts.js';
import {depthCue,depthPass} from './depth-type.js';
import {ART_MODES} from '../core/config.js';
import {W,H,G,OW,OH,OVERSCAN,FORMATS,setFrame,inFrame,placeKey,shadeKey} from '../core/format.js';
import {artScene,artLyrics,artAnimations} from './art.js';
import { THEMES, LYRIC_FONTS, LYRIC_ANIMS, DEPTH_MODES, reduceMotion } from '../core/config.js';
import { state } from '../core/state.js';
import {activeCut,trackCuts,presets,cutStyle,STYLE_KEYS} from '../edit/looks.js';
import { sculpture } from './sculpture.js';
import { optics } from './optics.js';
import {depthScene} from './depth.js';
import { currentShot, depthMotion } from '../audio/director.js';
import { $, hexToRgb, mixHex, withAlpha, rr, ellip, wrapFit, wrapReadable, inkReach, squeeze, fmtTime, easeOut, clamp, drawImageFramed } from '../core/utils.js';
import { coverFrame, vidFrame, fitted, cameraLayers, lendLayers } from './assets.js';
import { videoFrame } from './videobg.js';
import { audio, graph } from '../audio/audio.js';
import { isRecording, isExporting } from '../export/recorder.js';
import { dyn, detectBeat, resetBeat } from '../audio/beat.js';
import { spawnBurst, stepParticles, drawParticles, clearParticles } from './particles.js';
import { getDisplay, lyr, resetLyricAnim } from '../lyrics/lyrics.js';
import {createGate,moving,redraw} from '../core/pace.js';
import {holding} from '../core/take.js';
import { clock, mulberry32, mediaTime, mediaPaused, wallMs, rand, analyser } from '../core/clock.js';

// Where the frame goes: the stage, or for the length of a renderView() call the
// canvas of that view.
let cv = $('cv'), ctx = cv.getContext('2d');
cv.addEventListener('contextrestored',redraw);

/* Set only inside renderView(). A view reads what the frame loop keeps from one
   frame to the next but never writes it, see there. */
let view=null;
// Shadows ignore the transform, so on a scaled-down canvas they would come out
// that much wider than on the stage.
const blurPx=(c,px)=>!view ? px : c===ctx ? px*view.k : c===view.echo?.c ? px*view.echo.w/halfWidth() : px;

/* The overscan rect everything behind the visual is painted into, so screen
   shake can never expose an edge. assets.js prerenders the still backgrounds
   at exactly this size and this file blits them at it: the two numbers must
   agree or every background is drawn stretched — a bug that has been fixed
   here once already. So it's imported and derived rather than restated as a
   literal in each of the seven places below. */
const OX=-OVERSCAN, OY=-OVERSCAN;

/* ---------------- format ----------------
   The stage has the format of the project, except while withFormat() borrows it. */
let borrowed=null;
function fitStage(){
  const name=borrowed??state.format;
  if(name===G.name) return;
  setFrame(name);
  cv.width=W; cv.height=H;
  // Everything still on its way across the frame was going somewhere else.
  trail=null;
  clearParticles();
  document.documentElement.dataset.frame=name;      // the page's layout follows
  redraw();
}
// Gives the stage the format in state. Refused, returning false, while a take
// or a file is using it, or is about to: call again afterwards.
export function applyFormat(){
  if(borrowed || clock.offline || isExporting()) return false;
  fitStage();
  return true;
}
/* Runs the async `work` (makeMP4, say) with the stage in another format, and
   puts it back however that ends. state.format is left alone, so neither undo
   nor the autosave nor the previews see any of it. Canvases made for a format
   that isn't the project's go when it does. */
export async function withFormat(name,work){
  if(!Object.hasOwn(FORMATS,name)) throw Error('Unknown format: '+name);
  if(borrowed || clock.offline || isRecording()) throw Error('The renderer is busy');
  borrowed=name;
  const own=name===state.format, letGo=own ? [] : [lendLayers(name),lendBuffer(name)];
  const had=own || typeLayers[name];
  try{
    fitStage();
    return await work();
  }finally{
    borrowed=null;
    fitStage();
    letGo.forEach(run=>run());
    if(!had) delete typeLayers[name];
  }
}

/* ---------------- theme-derived caches ---------------- */

// Precomputed spoke colors (Orbit) — circular gradient a0→a1→a2→a0. Keyed by the
// accents themselves, since a scene or a view can bring its own for one drawing.
let spokeColors=[], spokesFor='';
export function buildSpokeColors(){
  const a=THEMES[state.theme].accents, n=110, key=a.join();
  if(spokesFor===key) return;
  spokesFor=key;
  spokeColors=[];
  for(let i=0;i<n;i++){
    const t=(i/n)*3, seg=Math.floor(t)%3, f=t-Math.floor(t);
    spokeColors.push(mixHex(a[seg], a[(seg+1)%3], f));
  }
}
buildSpokeColors();

// The theme colours of a style that isn't applied at the moment.
const palette=style=>style.theme==='custom'
  ? {bg:style.customBgColor,accents:style.customAccents} : THEMES[style.theme];

/* ---------------- spectrum sampling ----------------

   Three states, and every mode answers to the same three, which they used not
   to: the spectrum read the analyser whenever a track was loaded while the
   waveform also required it to be playing. Pausing therefore flattened Bars,
   Orbit and Type to a dead line — the analyser's own data decays to silence
   within a few frames of the source stopping — while Ring and Wave carried on
   dancing to the synthetic idle signal.

     playing            real analyser data
     paused, loaded     hold the last frame drawn — a still of where you
                        paused. Reading the analyser gives silence and the
                        synthetic fallback would animate to music that isn't
                        playing; neither is true of a paused track.
     no track           synthetic idle motion, so the stage looks alive
                        before a file is dropped.
     loaded, unheard    one pose of that idle motion, standing still: a project
                        just opened, or the stage after an export.

   Each size keeps its own buffer, which is what makes "hold" possible at all
   (and incidentally stops the per-frame allocation). `held` tracks whether a
   buffer has ever been filled for real, so a track that's loaded but not yet
   played gets the idle pose rather than a frame of zeroes. */
const idleTime=()=>state.hasTrack ? 2 : wallMs()/1000;
const specBufs=new Map(), waveBufs=new Map();
function bufFor(bufs,n){
  let b=bufs.get(n);
  if(!b){ b={out:new Float32Array(n), held:false}; bufs.set(n,b); }
  return b;
}
// A new track's first frames must not show the previous one frozen.
function dropHeld(){
  for(const b of specBufs.values()) b.held=false;
  for(const b of waveBufs.values()) b.held=false;
}
audio.addEventListener('emptied',dropHeld);

const playing = () => state.hasTrack && !mediaPaused();

// Paused, the last frame is also held by a view or by a mode switched to since,
// which may ask for a size that was never drawn. All sizes sample the same
// curve, so stretch one of them.
function stretched(bufs,n){
  const out=new Float32Array(n);
  const from=bufs.get(n)?.held ? bufs.get(n) : [...bufs.values()].find(b=>b.held);
  if(from) for(let i=0;i<n;i++) out[i]=from.out[Math.round(i/(n-1)*(from.out.length-1))];
  return {out,held:!!from};
}
function bufNow(bufs,n){
  if(view) return stretched(bufs,n);
  const b=bufFor(bufs,n);
  return b.held || !state.hasTrack || playing() ? b : Object.assign(b,stretched(bufs,n));
}

function getSpectrum(n){
  if(view?.spectrum) return view.spectrum(n);
  const b=bufNow(specBufs,n), out=b.out;
  const an=analyser();
  if(an && playing()){
    an.getByteFrequencyData(graph.freqData);
    const fd=graph.freqData;
    const usable=Math.floor(fd.length*0.62);
    for(let i=0;i<n;i++){
      const idx=Math.floor(Math.pow(i/(n-1),1.6)*(usable-1));
      let s=0,c=0;
      for(let j=idx;j<Math.min(idx+3,usable);j++){s+=fd[j];c++;}
      out[i]=Math.max(s/c/255, 0.02);
    }
    b.held=true;
  }else if(!b.held || !state.hasTrack){
    const t=idleTime();
    for(let i=0;i<n;i++){
      const a=Math.sin(t*1.4+i*0.55)*0.5+0.5;
      const bb=Math.sin(t*0.53+i*0.21+1.7)*0.5+0.5;
      out[i]=(a*0.6+bb*0.4)*(1-(i/n)*0.55)*0.45+0.04;
    }
    b.held=false;
    if(!state.hasTrack) moving();
  }
  return out;                     // paused on a loaded track: last live frame
}
function getWave(n){
  if(view?.wave) return view.wave(n);
  const b=bufNow(waveBufs,n), out=b.out;
  const an=analyser();
  if(an && playing()){
    an.getByteTimeDomainData(graph.timeData);
    const td=graph.timeData;
    for(let i=0;i<n;i++){
      out[i]=(td[Math.floor(i/n*td.length)]-128)/128;
    }
    b.held=true;
  }else if(!b.held || !state.hasTrack){
    const t=idleTime();
    for(let i=0;i<n;i++){
      out[i]=Math.sin(i/n*Math.PI*6+t*2)*0.18*Math.sin(t*0.8+i*0.02);
    }
    b.held=false;
    if(!state.hasTrack) moving();
  }
  return out;
}

/* ---------------- visual modes ---------------- */

function drawBars(g,c=ctx){
  const n=G.bars, spec=getSpectrum(n);
  const x0=90, x1=W-90, span=x1-x0;
  const cy=g.cy;
  const bw=span/n*0.6, gap=span/n;
  const acc=THEMES[state.theme].accents;
  const grad=c.createLinearGradient(0,cy-g.amp-20,0,cy+g.amp+20);
  grad.addColorStop(0,acc[0]);
  grad.addColorStop(0.5,acc[1]);
  grad.addColorStop(1,acc[2]);
  c.fillStyle=grad;
  for(let i=0;i<n;i++){
    const h=spec[i]*g.amp*(1+dyn.pulse*0.15)+8;
    const x=x0+i*gap+(gap-bw)/2;
    rr(c,x,cy-h,bw,h*2,bw/2);
    c.fill();
  }
}

function drawArtDisc(cx,cy,r,c){
  c.save();
  c.translate(cx,cy);
  c.rotate(dyn.rotA);
  c.beginPath(); c.arc(0,0,r,0,Math.PI*2); c.clip();
  if(state.art){
    drawImageFramed(c,state.art,-r,-r,r*2,r*2,coverFrame());
  }else{
    // vinyl placeholder
    c.fillStyle='#15161C'; c.fillRect(-r,-r,r*2,r*2);
    c.strokeStyle='rgba(255,255,255,0.07)';
    c.lineWidth=2;
    for(let g=r*0.35;g<r;g+=14){
      c.beginPath(); c.arc(0,0,g,0,Math.PI*2); c.stroke();
    }
    c.fillStyle=THEMES[state.theme].accents[1];
    c.beginPath(); c.arc(0,0,r*0.24,0,Math.PI*2); c.fill();
    c.fillStyle='#0B0D12';
    c.beginPath(); c.arc(0,0,r*0.05,0,Math.PI*2); c.fill();
  }
  c.restore();
  c.strokeStyle='rgba(255,255,255,0.22)';
  c.lineWidth=4;
  c.beginPath(); c.arc(cx,cy,r,0,Math.PI*2); c.stroke();
}

function drawOrbit(g,c=ctx){
  buildSpokeColors();
  const n=110, spec=getSpectrum(n);
  const cx=W/2, cy=g.cy;
  const r0=g.r0*(1+dyn.pulse*0.05);
  c.lineCap='round';
  c.lineWidth=6;
  for(let i=0;i<n;i++){
    const a=(i/n)*Math.PI*2 - Math.PI/2 + dyn.rotA*0.35;
    const len=spec[i]*g.len*(1+dyn.pulse*0.35)+6;
    c.strokeStyle=spokeColors[i];
    c.beginPath();
    c.moveTo(cx+Math.cos(a)*r0,        cy+Math.sin(a)*r0);
    c.lineTo(cx+Math.cos(a)*(r0+len),  cy+Math.sin(a)*(r0+len));
    c.stroke();
  }
  drawArtDisc(cx,cy,g.disc*(1+dyn.pulse*0.03),c);
}

function drawRing(g,c=ctx){
  const n=200, wave=getWave(n);
  const cx=W/2, cy=g.cy;
  const base=g.base;
  const acc=THEMES[state.theme].accents;

  const sm=new Float32Array(n);
  for(let i=0;i<n;i++){
    sm[i]=(wave[(i-1+n)%n]+wave[i]+wave[(i+1)%n])/3;
  }
  function ringPath(scale,amp){
    c.beginPath();
    for(let i=0;i<=n;i++){
      const k=i%n;
      const a=(k/n)*Math.PI*2 - Math.PI/2;
      const r=(base+sm[k]*amp)*scale*(1+dyn.pulse*0.12);
      const x=cx+Math.cos(a)*r, y=cy+Math.sin(a)*r;
      i===0?c.moveTo(x,y):c.lineTo(x,y);
    }
    c.closePath();
  }
  const rg=c.createRadialGradient(cx,cy,0,cx,cy,base+160);
  rg.addColorStop(0,withAlpha(acc[2],0.16));
  rg.addColorStop(1,'rgba(0,0,0,0)');
  c.fillStyle=rg;
  ringPath(1,g.amp); c.fill();

  c.strokeStyle=withAlpha(acc[2],0.35);
  c.lineWidth=3;
  ringPath(0.72,g.amp*0.73); c.stroke();

  c.save();
  if(!state.safe){
    c.shadowColor=acc[0];
    c.shadowBlur=blurPx(c,24);
  }
  const lg=c.createLinearGradient(cx-base,cy,cx+base,cy);
  lg.addColorStop(0,acc[0]); lg.addColorStop(1,acc[1]);
  c.strokeStyle=lg;
  c.lineWidth=6;
  ringPath(1,g.amp); c.stroke();
  c.restore();
}

/* ---------------- scrolling waveform ---------------- */
/* A DAW-style history: peaks enter at the right and scroll left past a
   playhead. Reads as a completely different silhouette to the three centred
   modes — time runs along the frame instead of everything radiating from a
   point.

   Columns are pushed on a clock, not per frame. Pushing per frame would tie
   the scroll speed to the frame rate, which would make a 30 fps export and a
   60 fps export of the same song scroll at different speeds. */
export const WAVE_COLS=270;
export const WAVE_HOP=1000/30;          // columns per second, so ~9 s of history
const wavePeak=new Float32Array(WAVE_COLS);
const waveRms =new Float32Array(WAVE_COLS);
let waveHead=0, waveLastPush=0, wavePaused=false;

function resetWave(){ wavePeak.fill(0); waveRms.fill(0); }
// A seek would otherwise leave several seconds of the wrong audio on screen.
// Not offline: a late media event must not alter a take that isn't playing.
const onTransport=()=>{ if(!clock.offline) resetWave(); };
audio.addEventListener('seeked',onTransport);
audio.addEventListener('emptied',onTransport);

function pushWaveColumn(now){
  // A paused track holds its history rather than scrolling on. getWave returns
  // the frozen last frame now, so pushing would smear that one column across
  // the whole view; before it returned the synthetic idle signal, which wrote
  // invented peaks into a history a seek is careful to clear. Resetting the
  // clock stops a burst of catch-up columns on resume; it's done then, because
  // a paused picture that stands still isn't drawn. With no track at all the
  // idle signal keeps scrolling, which is the point of it.
  if(state.hasTrack && mediaPaused()){ wavePaused=true; return; }
  if(wavePaused){ wavePaused=false; waveLastPush=now; }
  let due=Math.floor((now-waveLastPush)/WAVE_HOP);
  if(due<=0) return;
  // First frame, or a long stall: restart the clock rather than pushing
  // thousands of columns to catch up.
  if(due>WAVE_COLS){ waveLastPush=now; due=1; }
  else waveLastPush+=due*WAVE_HOP;   // whole hops, so the rate can't drift

  const n=256, w=getWave(n);
  let peak=0, sum=0;
  for(let i=0;i<n;i++){ const v=Math.abs(w[i]); if(v>peak) peak=v; sum+=w[i]*w[i]; }
  const rms=Math.sqrt(sum/n);
  // Advancing waveLastPush to `now` instead would quantise the hop to the
  // frame interval — 48 ms at 60 fps but 64 ms at 30 fps — and the waveform
  // would visibly scroll a quarter slower in a 30 fps export than a 60 fps one.
  for(let k=0;k<due;k++){
    wavePeak[waveHead]=peak;
    waveRms[waveHead]=rms;
    waveHead=(waveHead+1)%WAVE_COLS;
  }
}

function drawWave(g,c=ctx){
  const acc=THEMES[state.theme].accents;
  const {peak,rms,head}=view?.history??{peak:wavePeak,rms:waveRms,head:waveHead};
  const x0=60, x1=W-60, span=x1-x0;
  const colW=span/WAVE_COLS, barW=Math.max(1,colW-1);
  const cy=g.cy, amp=g.amp*(1+dyn.pulse*0.10);

  const grad=c.createLinearGradient(x0,0,x1,0);
  grad.addColorStop(0,acc[2]);
  grad.addColorStop(0.55,acc[0]);
  grad.addColorStop(1,acc[1]);
  c.fillStyle=grad;

  // Peak envelope behind, louder RMS core in front — the usual two-tone
  // waveform, and it keeps quiet passages legible instead of a flat line.
  c.save();
  c.globalAlpha=0.38;
  for(let i=0;i<WAVE_COLS;i++){
    const h=peak[(head+i)%WAVE_COLS]*amp;
    if(h<0.6) continue;
    c.fillRect(x0+i*colW, cy-h, barW, h*2);
  }
  c.globalAlpha=1;
  for(let i=0;i<WAVE_COLS;i++){
    const h=rms[(head+i)%WAVE_COLS]*amp*1.7;
    if(h<0.6) continue;
    c.fillRect(x0+i*colW, cy-h, barW, h*2);
  }
  c.restore();

  // centre line and the leading edge where new audio arrives
  c.fillStyle=withAlpha(acc[0],0.16);
  c.fillRect(x0,cy-1,span,2);
  c.fillStyle=withAlpha(acc[0],0.55);
  c.fillRect(x1-2,cy-amp*0.6,3,amp*1.2);
}

/* ---------------- typography mode ---------------- */
/* The type *is* the visualiser: big letters cut out of a live spectrum, so
   the bars only exist inside the glyphs.

   It deliberately spells out the title/artist rather than the current lyric
   line. Reacting the lyrics themselves would mean two copies of the same words
   on screen at once — this one and the lyric stack below it — and suppressing
   the stack would cost the word animations, which are the better feature. */
let typeLayers={};
function typeLayer(){
  if(!typeLayers[G.name]){
    const cv=document.createElement('canvas');
    cv.width=W; cv.height=H;
    typeLayers[G.name]=cv.getContext('2d');
  }
  return typeLayers[G.name];
}

function typeText(){
  const src=state.typeSource;
  const pick = src==='artist' ? state.artist
             : src==='watermark' ? state.wmText
             : state.title;
  // Always something to draw: an empty stage would make the mode look broken
  // before a track is loaded.
  return (pick && pick!=='Unknown artist' ? pick : (state.title||state.wmText||'VB')).trim();
}

function drawType(g,c=ctx){
  const text=typeText();
  if(!text) return;
  const font=LYRIC_FONTS[state.lyrFont]||LYRIC_FONTS.grotesk;
  const acc=THEMES[state.theme].accents;
  const t=typeLayer();
  t.setTransform(1,0,0,1,0,0);
  t.clearRect(0,0,W,H);

  // 1. the glyphs, as a mask
  t.textAlign='center';
  t.textBaseline='middle';
  const scale=1+dyn.pulse*0.04;
  const {rows,px}=wrapFit(t, text, W-140, font.active, font.stack,
                          g.size*(font.scale||1), g.size*0.35, 2);
  const lineH=px*1.12;
  const top=g.cy-((rows.length-1)/2)*lineH;
  t.fillStyle='#fff';
  rows.forEach((r,i)=>t.fillText(r, W/2, top+i*lineH));

  /* 2. Everything after this lands only inside the glyphs.

     source-atop rather than source-in: source-in erases the destination
     wherever the new draw *isn't*, so with one fill per bar each column would
     wipe out the one before it and only the last would survive. source-atop
     paints into the existing shape and leaves the rest of it alone. */
  t.globalCompositeOperation='source-atop';

  // An opaque muted base first — it has to cover the white mask completely,
  // or the mask shows through anything drawn at partial alpha and the letters
  // come out washed out. Then the spectrum rises from the bottom of the band,
  // so the type fills and empties with the music instead of just recolouring.
  const bandTop=g.cy-g.band/2, bandH=g.band;
  t.fillStyle=mixHex(THEMES[state.theme].bg, acc[2], 0.42);
  t.fillRect(0,0,W,H);

  const n=64, spec=getSpectrum(n);
  const colW=W/n;
  const grad=t.createLinearGradient(0,bandTop+bandH,0,bandTop);
  grad.addColorStop(0,acc[2]);
  grad.addColorStop(0.5,acc[1]);
  grad.addColorStop(1,acc[0]);
  t.fillStyle=grad;
  for(let i=0;i<n;i++){
    const h=spec[i]*bandH*(1+dyn.pulse*0.25);
    t.fillRect(i*colW, bandTop+bandH-h, colW+1, h);
  }
  t.globalCompositeOperation='source-over';

  if(scale===1){ c.drawImage(t.canvas,0,0); }
  else{
    c.save();
    c.translate(W/2,g.cy); c.scale(scale,scale); c.translate(-W/2,-g.cy);
    c.drawImage(t.canvas,0,0);
    c.restore();
  }
}

/* ---------------- lyrics layer ---------------- */
/* 3-line stack: previous and next ghosted, active line centered.
   Line changes slide the stack up with a fade. Optional karaoke
   sweep fills the active line over its duration (line-based). */
// Uppercasing can change a string's length (ß → SS), which would desync the
// sweep's character offsets from the text actually drawn. Leave those alone.
function lyricCase(t){
  if(!state.lyrCaps || !t) return t;
  const u=t.toUpperCase();
  return u.length===t.length ? u : t;
}

// The size below which a long line takes another row. A condensed face reads
// smaller than its pixels, which is what its `scale` makes up for.
const readable=font=>G.text.readable*(font.scale||1);

/* Lyric ink stays G.edge inside the sides of the frame. What it is drawn under
   enlarges it about the middle: the beat zoom the whole picture, the camera of
   the Director the lyrics. drawFrame() sets both. */
let beatZoom=1, cameraZoom=1;
/* The lyrics composed beside the photo (`blocks` in format.js), or null for the
   format's own stack; drawFrame() sets it. `y` includes lyrPos. `beat`,
   `camera` and `lift` are the most the zooms and the Director ever do, so that
   a block doesn't change size or place with the music. */
let block=null;
const middle=()=>block ? block.cx : W/2;
// The room from the middle of the text to that line, for something drawn at
// scale `k`. The beat zooms about W/2, which carries a middle off it outwards.
const lyricRoom=(k=1)=>block
  ? (W/2-G.edge-Math.abs(block.cx-W/2)*block.beat)/(block.beat*block.camera*k)
  : (W/2-G.edge)/(beatZoom*cameraZoom*k);
// Half the width of the dark stroke of outlineText().
const outlineReach=px=>state.lyrOutline>1 ? px*.08*state.lyrOutline/100 : 0;
// Shrinks a wrapFit() result of which a row would cross that line. `grow` is how
// much an effect enlarges each word about its own middle.
function keepInside(fit,weight,family,grow=1){
  ctx.font=`${weight} ${fit.px}px ${family}`;
  const reach=Math.max(...fit.rows.map(row=>{
    const words=row.split(' ');
    const end=grow>1 ? Math.max(ctx.measureText(words[0]).width,ctx.measureText(words.at(-1)).width) : 0;
    return inkReach(ctx,row)+(grow-1)*end/2+outlineReach(fit.px);
  }));
  // A block may not run on across the photo's subject either.
  const room=block
    ? Math.min(lyricRoom(),block.w/2/block.camera+outlineReach(fit.px)) : lyricRoom();
  if(reach>room){
    fit.px*=room/reach;
    ctx.font=`${weight} ${fit.px}px ${family}`;
  }
  return fit;
}

/* Moves a block whose ink, from `up` above its baseline `y` to `down` below it,
   would leave the space between the watermark and the card, and shrinks it if
   it is taller than that space. */
function fitBlock(y,up,down){
  const margin=24, {beat,camera,lift}=block, pivot=block.y;
  // The card and the watermark zoom with the beat, as the text does; the edges
  // of the frame don't.
  let top=Math.max(state.wm ? G.mark.text[1]+margin : G.edge, H/2-(H/2-G.edge)/beat)+lift;
  let bottom=Math.min(G.text.floor(state.card), state.card ? G.card.y-margin : H-G.edge,
    H/2+(H/2-G.edge)/beat);
  // The Director zooms about the block's own anchor.
  top=Math.max(top,pivot+(top-pivot)/camera);
  bottom=Math.min(bottom,pivot+(bottom-pivot)/camera);
  const f=Math.min(1,(bottom-top)/(up+down));
  ctx.translate(block.cx,clamp(y,top+f*up,bottom-f*down));
  ctx.scale(f,f);
  ctx.translate(-block.cx,-y);
}

// Darkens the side of the photo the block is on, for as long as the song lasts.
function drawShade(){
  const {place,cx,w,y}=block, past=w/2+W*.06, drop=H*.22;
  ctx.save();
  let g, rect=[OX,OY,OW,OH];
  if(place==='center'){
    const rx=w*.65, ry=drop*1.2;
    ctx.translate(cx,y); ctx.scale(rx,ry);
    g=ctx.createRadialGradient(0,0,0,0,0,1);
    rect=[(OX-cx)/rx,(OY-y)/ry,OW/rx,OH/ry];
  }else{
    g=ctx.createLinearGradient(...{
      left:[OX,0,cx+past,0], right:[OX+OW,0,cx-past,0],
      top:[0,OY,0,y+drop], bottom:[0,OY+OH,0,y-drop]
    }[place]);
  }
  g.addColorStop(0,'rgba(0,0,0,0.6)');
  g.addColorStop(.6,'rgba(0,0,0,0.45)');
  g.addColorStop(1,'rgba(0,0,0,0)');
  ctx.fillStyle=g;
  ctx.fillRect(...rect);
  ctx.restore();
}

// Dark stroke behind the glyphs. Not decoration: the album-art background can
// be bright, and the beat flash deliberately punches through the dimming —
// which is exactly the moment plain white text would disappear.
function outlineText(text,x,y,px){
  const o=state.lyrOutline/100;
  if(o<=0.01) return;
  ctx.save();
  ctx.lineJoin='round';
  ctx.miterLimit=2;
  ctx.lineWidth=Math.max(1,px*0.16*o);
  ctx.strokeStyle=`rgba(0,0,0,${(0.55+0.35*o).toFixed(3)})`;
  if(!state.safe){
    ctx.shadowColor=`rgba(0,0,0,${(0.5*o).toFixed(3)})`;
    ctx.shadowBlur=blurPx(ctx,px*0.35*o);
  }
  ctx.strokeText(text,x,y);
  ctx.restore();
}

/* ---- per-word rendering ----
   wrapFit hands back rows as plain strings, so to animate individual words we
   have to walk the line's word segments back onto them. Segments carry their
   trailing space and greedyWrap drops the space it broke on, which is the only
   fiddly part. Returns null if the two don't reconcile (an ellipsized line,
   say) so the caller can fall back to drawing whole rows. */
function rowsToWords(rows, words){
  const out=[];
  let wi=0, off=0;
  for(const row of rows){
    const items=[];
    let need=row.length;
    while(need>0){
      if(wi>=words.length) return null;
      const seg=words[wi].text;
      const take=Math.min(seg.length-off, need);
      if(take<=0) return null;
      items.push({time:words[wi].time, text:seg.substr(off,take)});
      off+=take; need-=take;
      if(off>=seg.length){ wi++; off=0; }
    }
    if(wi<words.length && words[wi].text[off]===' '){
      off++;
      if(off>=words[wi].text.length){ wi++; off=0; }
    }
    out.push(items);
  }
  return out;
}

// Draws one glyph run centred on cx, with its own scale/offset/alpha.
function paintWord(text,cx,y,px,scale,dyOff,a,color){
  if(a<=0.004 || !text) return;
  ctx.save();
  ctx.translate(cx,y+dyOff);
  if(scale!==1) ctx.scale(scale,scale);
  outlineText(text,0,0,px);
  ctx.fillStyle=withAlpha(color,a);
  ctx.fillText(text,0,0);
  ctx.restore();
}

// Lays a row of word segments out left to right and hands each to `fx`.
// Advances by the segment width (space included) but centres the glyphs on
// their visible part, so trailing spaces don't drag the row off-centre.
function layoutWordRow(items,y,px,fx){
  const m=items.map(it=>{
    const glyph=it.text.replace(/\s+$/,'');
    return {time:it.time, glyph,
            adv:ctx.measureText(it.text).width,
            gw:ctx.measureText(glyph).width};
  });
  const last=m[m.length-1];
  const visual=m.reduce((n,w)=>n+w.adv,0)-(last.adv-last.gw);
  let x=middle()-visual/2;
  for(const w of m){ fx(w, x+w.gw/2, y, px); x+=w.adv; }
}

/* Effects. Each gets the word, its centre, and decides scale/offset/alpha.
   `t` is the offset-adjusted playback clock, so onsets line up with the audio. */
const WORD_FX={
  // Each word punches up as it lands, then settles.
  pop(w,cx,y,px,t,hi,alpha){
    const age=t-w.time;
    if(age<0){ paintWord(w.glyph,cx,y,px,1,0,0.30*alpha,hi); return; }
    const p=clamp(age/0.26,0,1);
    paintWord(w.glyph,cx,y,px,1+0.20*Math.sin(p*Math.PI),0,alpha,hi);
  },
  // Words aren't there until sung — they fade up and settle into place.
  reveal(w,cx,y,px,t,hi,alpha){
    const age=t-w.time;
    if(age<0) return;
    const p=clamp(age/0.28,0,1);
    paintWord(w.glyph,cx,y,px,1,(1-easeOut(p))*px*0.34,easeOut(p)*alpha,hi);
  },
  // Only the word being sung is lit; the rest of the line stays readable.
  spotlight(w,cx,y,px,t,hi,alpha,cur){
    const on=w.time===cur;
    paintWord(w.glyph,cx,y,px,on?1.07:1,0,(on?1:0.30)*alpha,hi);
  },
};

// A twisted sheet of light. Low frequencies open the folds, upper bands
// ripple along their edges. Use the track clock so pausing freezes the weave.
function drawSilk({cy,k=1},c){
  const spectrum=getSpectrum(48);
  const t=(state.hasTrack?mediaTime():wallMs()/1000)*(reduceMotion?0.12:0.65);
  const a=THEMES[state.theme].accents;
  const {beyond,glow:reach}=G.silk, margin=OW*beyond/96;
  // Out to where the glow has faded, which the camera can show.
  const left=Math.min(OX-margin,W*.5-reach), top=Math.min(OY,cy-reach);
  const amp=(180+155*spectrum[2]+(reduceMotion?0:80*dyn.pulse))*k;
  c.save();
  c.globalCompositeOperation='screen';
  const glow=c.createRadialGradient(W*.5,cy,0,W*.5,cy,reach);
  glow.addColorStop(0,withAlpha(a[2],.32));
  glow.addColorStop(1,withAlpha(a[2],0));
  c.fillStyle=glow;
  c.fillRect(left,top,W-2*left,Math.max(OY+OH,cy+reach)-top);
  const ink=c.createLinearGradient(0,cy-190,W,cy+190);
  a.forEach((v,i)=>ink.addColorStop(i/2,v));
  c.strokeStyle=ink;
  for(let i=0;i<=44;i++){
    const v=i/44;
    c.globalAlpha=.13+.63*Math.pow(Math.abs(2*v-1),6);
    c.lineWidth=i%11===0?3:1.5;
    c.beginPath();
    for(let j=-beyond;j<=96+beyond;j++){
      const u=j/96, x=OX+OW*u;
      const ripple=spectrum[Math.max(0,Math.min(47,j>>1))]*32*k*Math.sin(22*u+3*t+v*5);
      const y=cy+amp*Math.sin(6*u+t+v*2.7)+120*k*Math.cos(10*u-1.6*t-v*2)+ripple;
      c.lineTo(x,y);
    }
    c.stroke();
  }
  c.restore();
}

// Prefer a strong phrase ending (punctuation, breath, longer word). Avoid
// leaving a single word stranded at the end of the line.
export function posterGroup(words,active){
  let first=0, group=0;
  const score=i=>{
    const text=words[i].text.trim();
    const gap=words[i+1].time-words[i].time;
    return Math.min(7,text.length)+(/[.,!?;:…]$/.test(text)?6:0)+Math.min(3,gap*3);
  };
  while(words.length-first>3){
    const pair=words.length-first===4 || score(first+1)>score(first+2);
    const end=first+(pair?2:3);
    if(active<end) return {first,end,group};
    first=end;
    group++;
  }
  return {first,end:words.length,group};
}

// Maps the vertical frame's lettering, laid out around (540,1370), into the
// frame. See `display` in format.js.
function lettering(){
  const {k}=G.display;
  if(k===1) return;
  ctx.translate(W/2-540*k,G.text.base-1370*k);
  ctx.scale(k,k);
}

// Keep the lyric clock independent of frame rate. A seek or an offline
// excerpt can start halfway through a phrase, with no preceding animation.
function kineticLyrics(disp,font,s,hi,y,maxW){
  if(!disp.active) return;
  const words=disp.plain?[]:(disp.words||[]).filter(w=>w.text.trim());
  const active=words.findLastIndex(w=>w.time<=disp.t);
  if(words.length && active<0) return;
  const motion=reduceMotion||state.safe?0:1;
  const punch=motion ? 1-clamp((disp.t-(words[active]?.time??disp.t))/.19,0,1) : 0;
  const place=(text,size)=>{
    ctx.font=`${font.active} ${size}px ${font.stack}`;
    const px=Math.min(size,size*maxW/Math.max(1,ctx.measureText(text).width));
    ctx.font=`${font.active} ${px}px ${font.stack}`;
    return px;
  };
  // `lean` is what a slant and a fixed offset add to the reach of the ink.
  const inside=(text,px,lean=0,offset=0)=>{
    const room=lyricRoom(G.display.k), reach=inkReach(ctx,text)+outlineReach(px)+lean*px+offset;
    if(reach<=room) return px;
    px*=(room-offset)/(reach-offset);
    ctx.font=`${font.active} ${px}px ${font.stack}`;
    return px;
  };
  const mid=Math.min(y,G.display.kinetic(state.card));
  ctx.save();
  ctx.translate(540,mid);
  ctx.textBaseline='middle';
  if(state.lyrAnim==='roll' && words.length){
    // The incoming word travels up from the next slot, the old one shrinks
    // into the upper slot. Limit travel on tightly spaced syllables.
    const gap=active?words[active].time-words[active-1].time:1;
    const travel=punch*punch*Math.min(1,gap/.24);
    const height=Math.min(170,116*s);
    for(let i=active-2;i<=active+1;i++){
      if(!words[i]) continue;
      const d=i-active+travel;
      const focus=Math.max(0,1-Math.abs(d));
      const alpha=clamp(2-Math.abs(d),0,1)*(.52+.48*focus);
      if(!alpha) continue;
      const text=lyricCase(words[i].text.trim());
      const px=inside(text,place(text,height*(.43+.82*focus)));
      ctx.save();
      ctx.globalAlpha=alpha;
      paintWord(text,0,d*height,px,1,0,1,focus>.5?hi:'#FFFFFF');
      ctx.restore();
    }
  }else{
    // Keep a group in place while the singer moves through it. Emphasise
    // its last word and set the lead-in as a smaller, offset line.
    const {first,end,group}=posterGroup(words,active);
    const chunk=words.slice(first,end);
    const parts=chunk.length?chunk.map(w=>w.text):disp.active.match(/\S+\s*/g)||[];
    const hero=lyricCase((parts.pop()||'').trim());
    const head=lyricCase(parts.join('').trim());
    const start=chunk.length?clamp((disp.t-chunk[0].time)/.24,0,1):disp.animP;
    const enter=motion*(1-easeOut(start));
    const hit=chunk.length?active===end-1:start>.35||!motion;
    const kick=chunk.length?punch:1-start;
    const direction=group%2?-1:1;
    ctx.rotate(-.045*direction*motion);
    ctx.transform(1,0,-.08,1,0,0);
    const heroPx=inside(hero,place(hero,Math.min(220,195*s)),.06,12);
    const rise=Math.max(0,ctx.measureText(hero).actualBoundingBoxAscent-95);
    if(head){
      const fit=wrapReadable(ctx,head,maxW-128,font.active,font.stack,Math.min(100,87*s),24,2,
        readable(font)/G.display.k);
      const width=Math.max(...fit.rows.map(row=>ctx.measureText(row).width));
      if(width>maxW-128) fit.px*= (maxW-128)/width;
      ctx.font=`${font.active} ${fit.px}px ${font.stack}`;
      fit.rows.forEach((row,i)=>{
        const x=-direction*(40+enter*24);
        const rowY=-116-rise*.65-(fit.rows.length-1-i)*fit.px*1.14;
        paintWord(row,x,rowY,fit.px,1,enter*22,1,'#FFFFFF');
        if(chunk.length && !hit && fit.rows.length===1){
          const before=lyricCase(parts.slice(0,active-first).join('')).trimStart();
          const word=lyricCase(words[active].text.trim());
          const left=x-ctx.measureText(row).width/2+ctx.measureText(before).width;
          ctx.fillStyle=hi;
          ctx.fillRect(left,rowY+fit.px*.56+enter*22,ctx.measureText(word).width,6);
        }
      });
    }
    if(hero){
      const px=heroPx;
      ctx.font=`${font.active} ${px}px ${font.stack}`;
      const scale=1-motion*(hit ? .14*kick*kick : .09)-.12*enter;
      const rowY=head?54+rise*.35:0;
      const x=direction*enter*48;
      ctx.save();
      ctx.translate(x,rowY+enter*44);
      ctx.scale(scale,scale);
      // Short extrusion keeps the lettering distinct over light video.
      ctx.fillStyle='rgba(0,0,0,.62)';
      ctx.fillText(hero,4,10);
      paintWord(hero,0,0,px,1,0,1,hit?hi:'#FFFFFF');
      ctx.restore();
    }
  }
  ctx.restore();
}

// Build one cue for the rear, depth-tested and front layers. All motion
// samples the song clock, including the first frame after a seek.
export function spatialCue(disp,animation){
  if(!disp?.active || !['satellite','editorial'].includes(animation)) return null;
  const words=disp.plain?[]:(disp.words||[]).filter(w=>w.text.trim());
  const i=words.findLastIndex(w=>w.time<=disp.t);
  if(words.length && i<0) return null;
  const {first,end,group}=posterGroup(words,i);
  const parts=words.length ? words.slice(first,end).map(w=>w.text) : disp.active.match(/\S+\s*/g)||[];
  const solo=animation==='satellite' && i>=0;
  const hero=solo?words[i].text.trim():(parts.pop()||'').trim();
  const line=disp.active.trim();
  const caption=solo?'':parts.join('').trim();
  const start=words[solo?i:first]?.time??disp.lineStart;
  const elapsed=Math.max(0,disp.t-start);
  const ribbon=line.length>45 && words.length
    ? words.slice(first,end).map(w=>w.text).join('').trim() : line;
  return {hero,caption,ribbon,elapsed,accent:!words.length || solo || i===end-1,
    direction:(solo?i:group)%2?-1:1};
}

function coverTitle(cue,cy,accent){
  ctx.save();
  const move=reduceMotion||state.safe?0:1-easeOut(clamp(cue.elapsed/.36,0,1));
  ctx.translate(W/2+cue.direction*move*34,G.display.title(cy,state.wm));
  ctx.textAlign='center';
  ctx.textBaseline='middle';
  ctx.font='400 360px "Anton",Impact,sans-serif';
  const title=cue.hero.toUpperCase();
  const ink=ctx.createLinearGradient(0,-160,0,170);
  ink.addColorStop(0,withAlpha(accent,.96));
  ink.addColorStop(1,withAlpha(accent,.2));
  ctx.fillStyle=ink;
  ctx.fillText(title,0,0,Math.min(G.display.titleW,2*((W/2-G.edge)/beatZoom-34*move)));
  ctx.restore();
}

function spatialFront(cue,font,s,hi,y,maxW){
  const orbit=state.lyrAnim==='satellite';
  const motion=!(reduceMotion||state.safe);
  const enter=motion?1-easeOut(clamp(cue.elapsed/.21,0,1)):0;
  const text=lyricCase(cue.hero);
  const size=Math.min(250,(orbit?204:156)*s);
  ctx.font=`${orbit?'':'italic '}${font.active} ${size}px ${font.stack}`;
  let px=size*Math.min(1,maxW/Math.max(1,ctx.measureText(text).width));
  ctx.font=`${orbit?'':'italic '}${font.active} ${px}px ${font.stack}`;
  const reach=inkReach(ctx,text)+outlineReach(px)+.05*px, room=lyricRoom(G.display.k);
  if(reach>room) px*=room/reach;
  ctx.textBaseline='middle';
  const lowest=G.display.spatial(state.card);
  let baseline=Math.min(y,lowest);
  if(cue.caption){
    const body=LYRIC_FONTS.grotesk;
    ctx.font=`${orbit?'':'italic '}${font.active} ${px}px ${font.stack}`;
    const ascent=Math.max(px*.54,ctx.measureText(text).actualBoundingBoxAscent);
    const fit=wrapReadable(ctx,cue.caption,maxW-32,body.active,body.stack,Math.min(78,66*s),24,2,
      G.text.readable/G.display.k);
    const widest=Math.max(...fit.rows.map(row=>ctx.measureText(row).width));
    const most=Math.min(maxW,2*(lyricRoom(G.display.k)-outlineReach(fit.px)));
    if(widest>most) fit.px*=most/widest;
    ctx.font=`${body.active} ${fit.px}px ${body.stack}`;
    // Reserve room for accents on the large word and descenders on the
    // lead-in. Lower a two-line caption as a unit to clear the sculpture.
    const gap=ascent+fit.px*.72;
    const extra=Math.max(0,gap+(fit.rows.length-1)*fit.px*1.18-180);
    baseline=Math.min(baseline+extra,lowest);
    fit.rows.forEach((row,i)=>{
      const top=baseline-gap-fit.px*1.18*(fit.rows.length-1-i);
      paintWord(row,540,top,fit.px,1,-enter*22,1,'#FFFFFF');
    });
  }
  ctx.save();
  ctx.translate(540+cue.direction*enter*48,baseline+enter*35);
  if(orbit){
    ctx.transform(1,0,-.08,1,0,0);
    ctx.scale(1-.12*enter,1-.28*enter);
    ctx.font=`${font.active} ${px}px ${font.stack}`;
    ctx.fillStyle=state.lyrThemeColor?hi:THEMES[state.theme].accents[1];
    ctx.fillText(text,0,10);
    paintWord(text,0,0,px,1,0,1,state.lyrThemeColor?'#FFFFFF':hi);
  }else{
    ctx.font=`italic ${font.active} ${px}px ${font.stack}`;
    const width=Math.min(maxW,ctx.measureText(text).width);
    ctx.scale(1-.09*enter,1-.09*enter);
    paintWord(text,0,0,px,1,0,1,cue.accent?hi:'#FFFFFF');
    ctx.fillStyle=hi;
    ctx.fillRect(-width*.45,px*.71,width*.9*(1-enter),4);
  }
  ctx.restore();
}

function drawLyrics(disp,cue){
  const acc=THEMES[state.theme].accents;
  const font=LYRIC_FONTS[state.lyrFont]||LYRIC_FONTS.grotesk;
  const hi=state.lyrThemeColor?acc[1]:state.lyrColor;
  const s=(state.lyrSize/100)*(font.scale||1);
  const {base,step,floor,phrase}=G.text;
  const steps=state.lyrPos-50;
  const cx=middle(), maxW=block ? Math.min(block.w,2*lyricRoom()) : G.text.maxW;
  let yActive=block ? block.y : base+steps*step;
  const slide=(1-easeOut(disp.animP))*G.text.slide;
  const FAMILY=font.stack;
  const ghostPx=34*s;

  // Asking for bigger text has to buy more rows to put it on. Capped at two,
  // a long line just shrank back to whatever fitted and the size slider did
  // nothing at all above ~100%.
  const maxRows = state.lyrSize>=115 ? 3 : 2;

  // Approximated timings can't carry an effect honestly, so anything word-based
  // degrades to a plain line rather than animating to a beat that isn't real.
  const animKey = LYRIC_ANIMS[state.lyrAnim] ? state.lyrAnim : 'none';
  const wordFxOk = LYRIC_ANIMS[animKey].word && !!disp.words && !disp.plain;

  ctx.save();
  if(artAnimations.includes(animKey)){
    lettering();
    artLyrics(ctx,animKey,disp,font,s,hi,1370+steps*7,lyricCase,!reduceMotion&&!state.safe,
      lyricRoom(G.display.k));
    ctx.restore();
    return;
  }
  ctx.textAlign='center';
  ctx.textBaseline='alphabetic';
  if(animKey==='satellite'||animKey==='editorial'){
    lettering();
    if(cue) spatialFront(cue,font,s,hi,1370+steps*7,G.display.maxW);
    ctx.restore();
    return;
  }
  if(animKey==='poster'||animKey==='roll'){
    lettering();
    kineticLyrics(disp,font,s,hi,1370+steps*7,G.display.maxW);
    ctx.restore();
    return;
  }
  if(animKey==='phrase'||animKey==='depth'){
    const words=!disp.plain && disp.words?.length ? disp.words : null;
    let active=-1;
    if(words) while(active+1<words.length && words[active+1].time<=disp.t) active++;
    // Balance the groups so a four-word line becomes two pairs.
    let text=disp.active, p=disp.animP;
    if(words){
      const groups=Math.ceil(words.length/3);
      const group=Math.floor(Math.max(0,active)*groups/words.length);
      const first=Math.ceil(group*words.length/groups);
      text=active<0?'':words.slice(first,Math.ceil((group+1)*words.length/groups))
        .map(w=>w.text).join('').trim();
      p=clamp((disp.t-words[first].time)/.19,0,1);
    }
    if(text){
      const fit=wrapFit(ctx,lyricCase(text),maxW,font.active,FAMILY,Math.min(phrase.max,phrase.size*s),28,phrase.rows);
      if(G.squeeze||block) squeeze(ctx,fit,maxW,font.active,FAMILY);
      keepInside(fit,font.active,FAMILY);
      const lift=reduceMotion?0:(1-easeOut(p))*36;
      let mid=yActive;
      if(block){
        // Room for the largest group there could be: the next one of this line
        // must not land anywhere else.
        const tall=Math.min(phrase.max,phrase.size*s)*((phrase.rows-1)*.55+.75);
        fitBlock(mid,tall,tall+36);
      }else mid=Math.min(yActive,phrase.floor(state.card)-fit.rows.length*fit.px*.56);
      fit.rows.forEach((row,i)=>{
        const y=mid+(i-(fit.rows.length-1)/2)*fit.px*1.1+fit.px*.34;
        paintWord(row,cx,y,fit.px,1,lift,1,i===fit.rows.length-1?hi:'#FFFFFF');
      });
    }
    ctx.restore();
    return;
  }
  ctx.translate(0,slide);

  // "One word only" replaces the whole stack rather than decorating it, so it
  // short-circuits before any of the three-line layout is worked out.
  if(animKey==='oneword' && wordFxOk){
    let cur=null;
    for(const w of disp.words){ if(w.time<=disp.t) cur=w; else break; }
    if(cur){
      const glyph=lyricCase(cur.text).trim();
      if(glyph){
        const fit=wrapFit(ctx,glyph,maxW,font.active,FAMILY,G.text.word*s,44*s,1);
        if(G.squeeze||block) squeeze(ctx,fit,maxW,font.active,FAMILY);
        keepInside(fit,font.active,FAMILY,1.16);
        const p=clamp((disp.t-cur.time)/0.22,0,1);
        let y=yActive;
        // By the largest size, so short and long words share a baseline.
        if(block) fitBlock(y,G.text.word*s*1.35,G.text.word*s*.4+G.text.slide);
        else y=Math.min(y,floor(state.card)-fit.px*.3);
        paintWord(fit.rows[0], cx, y, fit.px, 1+0.16*Math.sin(p*Math.PI), 0, 1, hi);
      }
    }
    ctx.restore();
    return;
  }

  // Lay the active line out first: how tall it turns out to be decides where
  // the ghosts sit, so a three-row line pushes them out instead of colliding.
  const act = disp.active
    ? wrapReadable(ctx,lyricCase(disp.active),maxW,font.active,FAMILY,54*s,30*s,maxRows,readable(font))
    : null;
  if(act && (G.squeeze||block)) squeeze(ctx,act,maxW,font.active,FAMILY);
  // How far the word effects enlarge a word at their peak.
  if(act) keepInside(act,font.active,FAMILY,wordFxOk ? {pop:1.2,spotlight:1.07}[animKey]??1 : 1);
  const activeFont = act ? `${font.active} ${act.px}px ${FAMILY}` : null;
  const lineH = act ? act.px*1.26 : 0;
  const spread = act ? ((act.rows.length-1)/2)*lineH : 0;
  // Keep the original spacing for the common one- and two-row cases; only
  // push the ghosts further out when the active block actually needs it.
  const below = Math.max(108*s, spread + (act?act.px*0.35:0) + ghostPx*1.2);
  const above = Math.max(102*s, spread + (act?act.px*0.85:0) + ghostPx*0.5);
  // Both ghosts count whether or not this line has them.
  if(block) fitBlock(yActive,above+ghostPx*1.2,below+ghostPx*.45+G.text.slide);
  else yActive=Math.min(yActive,floor(state.card)-below-ghostPx*.3);
  const yPrev = yActive - above;
  const yNext = yActive + below;

  // previous line (ghosted) — shrinks to fit instead of cutting the line short
  if(disp.prev){
    const prev=keepInside(wrapFit(ctx,lyricCase(disp.prev),maxW,font.ghost,FAMILY,ghostPx,20*s,1),
      font.ghost,FAMILY);
    outlineText(prev.rows[0], cx, yPrev, prev.px);
    ctx.fillStyle='rgba(255,255,255,0.30)';
    ctx.fillText(prev.rows[0], cx, yPrev);
  }

  if(act){
    const alpha=0.35+0.65*disp.animP;
    const {rows,px}=act;
    ctx.font=activeFont;            // the ghost above re-set it
    const rowY = ri => yActive + (ri-(rows.length-1)/2)*lineH;

    // Segments have to be cased the same way the rows were, or the character
    // walk won't line up. rowsToWords returns null if it still doesn't —
    // an ellipsized line, say — and we fall through to plain rows.
    const wordRows = (wordFxOk && WORD_FX[animKey])
      ? rowsToWords(rows, disp.words.map(w=>({time:w.time, text:lyricCase(w.text)})))
      : null;

    if(wordRows){
      let cur=-1;
      for(const w of disp.words){ if(w.time<=disp.t) cur=w.time; else break; }
      const fx=WORD_FX[animKey];
      wordRows.forEach((items,ri)=>{
        layoutWordRow(items, rowY(ri), px,
          (w,cx,y,p)=>fx(w,cx,y,p,disp.t,hi,alpha,cur));
      });
    }else if(animKey==='sweep'){
      // Word-timed lines (enhanced LRC) sweep by measured character position;
      // line-timed ones can only stretch the whole line over its duration.
      const total=rows.reduce((n,r)=>n+r.length,0)+(rows.length-1);
      // Characters still to reveal, spent row by row. greedyWrap drops the
      // space it broke on, so each row consumes its length plus that space.
      let left = disp.chars!=null ? disp.chars : disp.progress*total;
      rows.forEach((row,ri)=>{
        const y = rowY(ri);
        const tw=ctx.measureText(row).width;
        const x0=cx-tw/2;
        // Outline once, under both passes — stroking inside the clip too
        // would double its weight across the sung part of the line.
        outlineText(row, cx, y, px);
        ctx.fillStyle=withAlpha(hi, 0.42*alpha);   // unsung
        ctx.fillText(row, cx, y);

        let fillW=0;
        if(left>=row.length) fillW=tw;
        else if(left>0){
          const whole=Math.floor(left);
          const nextCh=row.slice(whole,whole+1);
          fillW=Math.min(tw, ctx.measureText(row.slice(0,whole)).width
               +(nextCh?ctx.measureText(nextCh).width*(left-whole):0));
        }
        if(fillW>0){
          ctx.save();
          ctx.beginPath();
          ctx.rect(x0, y-px*1.1, fillW, px*1.5);
          ctx.clip();
          ctx.fillStyle=withAlpha(hi, alpha);      // sung
          ctx.fillText(row, cx, y);
          ctx.restore();
        }
        left-=row.length+1;
      });
    }else{
      rows.forEach((row,ri)=>{
        const y=rowY(ri);
        outlineText(row, cx, y, px);
        ctx.fillStyle=withAlpha(hi, alpha);
        ctx.fillText(row, cx, y);
      });
    }
  }

  // next line (ghosted) — shrinks to fit instead of cutting the line short
  if(disp.next){
    const next=keepInside(wrapFit(ctx,lyricCase(disp.next),maxW,font.ghost,FAMILY,ghostPx,20*s,1),
      font.ghost,FAMILY);
    outlineText(next.rows[0], cx, yNext, next.px);
    ctx.fillStyle='rgba(255,255,255,0.30)';
    ctx.fillText(next.rows[0], cx, yNext);
  }
  ctx.restore();
}

/* ---------------- overlays ---------------- */

function drawCard(){
  const {x,y,w,h,r,pad,art:as,artR,hole,text,title,artist,bar,time}=G.card;
  ctx.save();
  ctx.fillStyle='rgba(12,14,20,0.74)';
  rr(ctx,x,y,w,h,r); ctx.fill();
  ctx.strokeStyle='rgba(255,255,255,0.10)';
  ctx.lineWidth=2;
  rr(ctx,x,y,w,h,r); ctx.stroke();

  const ax=x+pad, ay=y+pad;
  ctx.save();
  rr(ctx,ax,ay,as,as,artR); ctx.clip();
  if(state.art){
    drawImageFramed(ctx,state.art,ax,ay,as,as,coverFrame());
  }else{
    ctx.fillStyle='#181B24'; ctx.fillRect(ax,ay,as,as);
    ctx.fillStyle=THEMES[state.theme].accents[1];
    ctx.beginPath(); ctx.arc(ax+as/2,ay+as/2,hole[0],0,Math.PI*2); ctx.fill();
    ctx.fillStyle='#0B0D12';
    ctx.beginPath(); ctx.arc(ax+as/2,ay+as/2,hole[1],0,Math.PI*2); ctx.fill();
  }
  ctx.restore();

  const tx=x+text, maxW=x+w-pad-tx;
  const font=(weight,px)=>{ ctx.font=weight+' '+px+'px "Space Grotesk", system-ui, sans-serif'; };
  const {at,length}=view?.song??{at:mediaTime(),length:audio.duration};
  // Beside the artist where they share a row, under the bar otherwise.
  const beside=time[1]===artist[1], clockText=fmtTime(at)+' / '+fmtTime(length);
  font(500,time[0]);
  const room=beside ? maxW-ctx.measureText(clockText).width-18 : maxW;
  ctx.textAlign='left'; ctx.textBaseline='alphabetic';
  ctx.fillStyle='#FFFFFF';
  font(700,title[0]);
  ctx.fillText(ellip(ctx, state.hasTrack?state.title:'No track yet', maxW), tx, y+title[1]);
  ctx.fillStyle='rgba(255,255,255,0.6)';
  font(500,artist[0]);
  ctx.fillText(ellip(ctx, state.hasTrack?state.artist:'Drop an MP3 or WAV', room), tx, y+artist[1]);

  const px=tx, pw=maxW, py=y+bar[0], ph=bar[1];
  const acc=THEMES[state.theme].accents;
  ctx.fillStyle='rgba(255,255,255,0.14)';
  rr(ctx,px,py,pw,ph,ph/2); ctx.fill();
  const frac=(length>0)?(at/length):0;
  if(frac>0){
    const g=ctx.createLinearGradient(px,0,px+pw,0);
    g.addColorStop(0,acc[0]); g.addColorStop(1,acc[1]);
    ctx.fillStyle=g;
    rr(ctx,px,py,Math.max(ph,pw*frac),ph,ph/2); ctx.fill();
    ctx.fillStyle='#fff';
    ctx.beginPath(); ctx.arc(px+pw*frac,py+ph/2,bar[2],0,Math.PI*2); ctx.fill();
  }
  ctx.fillStyle='rgba(255,255,255,0.55)';
  font(500,time[0]);
  if(!beside) ctx.fillText(fmtTime(at), px, y+time[1]);
  ctx.textAlign='right';
  ctx.fillText(beside?clockText:fmtTime(length), px+pw, y+time[1]);
  ctx.restore();
}

function drawWatermark(){
  if(!state.wmText) return;
  const {dot,text}=G.mark;
  const acc=THEMES[state.theme].accents;
  ctx.save();
  ctx.textAlign='left'; ctx.textBaseline='alphabetic';
  ctx.fillStyle=acc[1];
  ctx.beginPath(); ctx.arc(...dot,10,0,Math.PI*2); ctx.fill();
  ctx.fillStyle='rgba(255,255,255,0.9)';
  ctx.font='700 40px "Space Grotesk", system-ui, sans-serif';
  ctx.fillText(state.wmText, ...text);
  ctx.restore();
}

/* ---------------- post effects ---------------- */

/* Trails need the spectrum on a layer of its own. Echoing the whole composited
   frame would ghost the lyrics and the song card into unreadable double
   images, so the visual and its particles go to this buffer, which is faded
   rather than cleared between frames, and the result is composited over the
   background before the text is drawn. Only allocated if trails are used. */
/* Half resolution. Trails are a soft, smeared effect, so the detail costs
   nothing visually — but it quarters the pixels in the three full-frame passes
   this adds (fade, draw, blit), which is the whole of the effect's cost. */
const TRAIL_SCALE=0.5;
const halfWidth=()=>Math.round(W*TRAIL_SCALE);
let trail=null;

function trailLayer(w){
  const cv=document.createElement('canvas');
  cv.width=w; cv.height=Math.round(w*H/W);
  return {cv, c:cv.getContext('2d'), w, h:cv.height};
}
function clearTrail({c,w,h}){
  c.setTransform(1,0,0,1,0,0);
  c.clearRect(0,0,w,h);
}

/* The two noise tiles. Views have a set of their own: the stage's come from the
   seeded generator during an export, so drawing a view must neither create them
   early nor replace them. */
let tiles={};
const viewTiles={};
function noisePattern(name,build){
  const set=view?viewTiles:tiles;
  return set[name]??=build(view?mulberry32(1):rand);
}

/* A scatter of fully opaque pixels, used to erase rather than to draw. */
function dustTile(random){
  const S=64;
  const tile=document.createElement('canvas');
  tile.width=S; tile.height=S;
  const g=tile.getContext('2d');
  const img=g.createImageData(S,S);
  for(let i=0;i<img.data.length;i+=4){
    img.data[i]=img.data[i+1]=img.data[i+2]=255;
    img.data[i+3]=random()<0.04?255:0;
  }
  g.putImageData(img,0,0);
  return g.createPattern(tile,'repeat');
}

function fadeTrails({c:t,w,h},amount){
  t.save();
  t.setTransform(1,0,0,1,0,0);
  // destination-out lowers the alpha of what's already there, so trails decay
  // to transparent and let the background through instead of smearing to black
  t.globalCompositeOperation='destination-out';
  t.fillStyle=`rgba(0,0,0,${amount})`;
  t.fillRect(0,0,w,h);

  /* Multiplicative decay in 8-bit alpha has a floor: round(a*(1-x)) stops
     changing once a drops below 0.5/x. At the longest trail setting that
     leaves alpha 15/255 everywhere the visual has ever been — a permanent
     haze that never clears and that doubles the cost of blitting the layer,
     because it is never actually transparent again. Erasing a sparse scatter
     of pixels outright gives the residue a way to reach zero. The pattern is
     offset every frame, so on a live trail it reads as faint moving noise
     rather than a fixed stipple. */
  t.fillStyle=noisePattern('dust',dustTile);
  t.translate(-rand()*64,-rand()*64);
  t.fillRect(0,0,w+64,h+64);
  t.restore();
}

// Horizontal bands of the finished frame, shoved sideways. Reads the canvas
// back onto itself — no buffer needed, and the browser snapshots the source
// region per call so overlapping reads and writes don't smear.
function glitchSlices(power){
  // The source rectangle is in canvas pixels, which a view has fewer of.
  const {k,x,y:top}=view??{k:1,x:0,y:0};
  const bands=2+Math.floor(power*5);
  for(let i=0;i<bands;i++){
    const h=18+rand()*90;
    const y=rand()*(H-h);
    const off=(rand()*2-1)*power*130;
    if(Math.abs(off)<1) continue;
    ctx.drawImage(cv, 0,(y-top)*k,cv.width,h*k, x+off,y,cv.width/k,h);
  }
}

// Cached because it only changes with the slider, not per frame.
let vigGrad=null, vigFor='';
function vignette(strength){
  const key=G.name+strength;
  if(vigFor!==key){
    vigFor=key;
    // By the longer side: both formats have the same diagonal.
    const long=Math.max(W,H);
    const g=ctx.createRadialGradient(W/2,H/2,long*0.30,W/2,H/2,long*0.72);
    g.addColorStop(0,'rgba(0,0,0,0)');
    g.addColorStop(1,`rgba(0,0,0,${(0.85*strength).toFixed(3)})`);
    vigGrad=g;
  }
  ctx.fillStyle=vigGrad;
  ctx.fillRect(0,0,W,H);
}

/* One noise tile, generated once and re-tiled from a random offset each frame
   so it reads as moving grain rather than a static texture.

   The tile is transparent-centred — half the pixels lift, half darken, both
   with varying alpha — and composited normally. The obvious choice, grey noise
   under 'overlay', is very nearly a no-op on a dark stage: overlay computes
   2 × backdrop × source below mid-grey, and this background sits around 0.06,
   so the grain would be mathematically invisible exactly where it's wanted. */
function grainTile(random){
  const S=128;
  const tile=document.createElement('canvas');
  tile.width=S; tile.height=S;
  const g=tile.getContext('2d');
  const img=g.createImageData(S,S);
  for(let i=0;i<img.data.length;i+=4){
    const v=random();
    const lift=v>0.5;
    const a=Math.abs(v-0.5)*2;
    img.data[i]=img.data[i+1]=img.data[i+2]=lift?255:0;
    img.data[i+3]=(a*255)|0;
  }
  g.putImageData(img,0,0);
  return g.createPattern(tile,'repeat');
}
function grain(strength){
  const pattern=noisePattern('grain',grainTile);
  ctx.save();
  ctx.globalAlpha=0.30*strength;
  ctx.translate(-rand()*128,-rand()*128);
  ctx.fillStyle=pattern;
  ctx.fillRect(0,0,W+128,H+128);
  ctx.restore();
}

/* ---------------- frame loop ---------------- */

/* The light the stage casts on the page. The stylesheet could ease between two
   values, but then the browser repaints that wide a shadow at the full rate of
   the display, which cost more than drawing the picture. So the easing is done
   here, a step per frame, and the shadow has a layer of its own. */
let glow=.07, glowSet='';
const glowBox=$('phone')??document.documentElement;
if($('phone')) Object.assign(glowBox.style,{transition:'none',willChange:'transform'});
function pageGlow(color,target){
  glow+=(target-glow)*(1-Math.pow(0.82,dyn.step));
  const value=withAlpha(color,(Math.round(glow*255)/255).toFixed(4));
  if(value===glowSet) return;
  glowSet=value;
  glowBox.style.setProperty('--glow',value);
}

// The still backgrounds bake their bottom fade in at prerender time. Video
// needs it drawn live, so the gradient is built once and reused rather than
// re-created sixty times a second for a thing that never changes.
const footers={};
function footerFade(){
  if(!footers[G.name]){
    const g=footers[G.name]=ctx.createLinearGradient(0,H*0.6,0,H);
    g.addColorStop(0,'rgba(0,0,0,0)');
    g.addColorStop(1,'rgba(0,0,0,0.5)');
  }
  return footers[G.name];
}

/* How much of the beat accent of the photo's camera the whole frame's Beat zoom
   of the scene already does, 0..1. It eases from one scene to the next, as
   nothing about the camera may jump at a cut. */
export function beatShare(cuts,base,time){
  let zoom=base;
  for(const cut of cuts){
    if(cut.time>time+.4) break;
    zoom+=(cutStyle(cut).fxZoom-zoom)*smooth(clamp((time-cut.time)/.8+.5,0,1));
  }
  return zoom/100;
}

/* ---------------- the photo's own transitions ---------------- */

// Under way in the photo at a moment of these cuts, null for nothing.
export function photoNow(cuts,time,base=state){
  if(!cuts.length || state.safe || reduceMotion || !photoDirected()) return null;
  return photoCueAt(cuts,time,base,{mode:state.photoMode,path:state.photoPath});
}
const travelling=()=>state.photoMove && state.photoPath && state.photoAmount>0;
// How far the camera moves. A still has no moment of the song to stand at, unless
// it is of a certain cut.
const movement=cue=>travelling() && (!view?.still || cue?.time!==undefined) ? state.photoAmount : 0;
// Everything it comes to: {kind,out} from what the cut asks for and the photo allows.
function photoKind(cue,frame){
  const amount=movement(cue);
  const {size,out}=pulseAt(frame,amount,amount?poseAt(state.photoPath,cue.time):STILL);
  return {kind:resolvePhoto(cue,size),out,size};
}
/* What the photo does at cut `i`, for the panel and its pictures: {kind,out,size,
   strong} and `force` 0..1, less in a short window. With `time` and `share` a still
   shows it from where the camera is then. Null while no photo is animated. */
export function photoChoice(cuts,i,kind=cuts[i].photo){
  if(!photoDirected()) return null;
  return inFrame(state.format,()=>{
    const cue=photoCut(cuts,i,state,{mode:state.photoMode,path:state.photoPath});
    return {...photoKind({...cue,kind},cameraLayers(state.customBgCanvas).room),strong:cue.strong,
      time:cue.time,share:beatShare(cuts,state.fxZoom,cue.time),
      force:photoCueAt(cuts,cue.time,state,{mode:state.photoMode,path:state.photoPath})?.k??0};
  });
}
// Whether a rectangle reaches past every side of the canvas, wherever a shake or zoom has it.
function hides({x,y,w,h}){
  const {a,d,e,f}=ctx.getTransform();
  return a*x+e<=0 && d*y+f<=0 && a*(x+w)+e>=cv.width && d*(y+h)+f>=cv.height;
}
// The photo between the still fill and the still fade: the camera's, a transition's or both.
function drawPhoto(cue,share=0){
  const layers=cameraLayers(state.customBgCanvas);
  if(!view && holding()) layers.ready();
  const {fill,copy,solid,soft,warm,part,room}=layers, amount=movement(cue);
  const pose=amount?poseAt(state.photoPath,view?.still?cue.time:mediaTime()):STILL;
  const {kind,out}=cue?photoKind(cue,room):{};
  // The first focus pull would hold up its own first frame.
  if(!clock.offline && photoDirected()) warm();
  const at=kind==='pulse' ? pulseRect(part,room,amount,pose,share,cue.k,out)
    : cameraRect(part,cameraRoom(room,amount),pose,share);
  const all=solid && hides(at);
  if(!all) ctx.drawImage(fill,OX,OY,OW,OH);
  // The sharp photo and the blurred copies coming over it, from the last one that hides the rest.
  const coats=kind==='focus' ? [1,...defocus(cue.k)] : [1];
  for(let i=all?coats.lastIndexOf(1):0;i<coats.length;i++){
    if(!(coats[i]>0)) continue;
    ctx.save();
    ctx.globalAlpha=coats[i];
    ctx.drawImage(i?soft()[i-1]:copy,at.x,at.y,at.w,at.h);
    ctx.restore();
  }
  if(kind==='sweep') drawSweep(ctx,{x:OX,y:OY,w:OW,h:OH},THEMES.image.accents[0],cue.u,cue.k);
  ctx.fillStyle=footerFade();
  ctx.fillRect(OX,H*0.6,OW,H*0.4+OVERSCAN);
}

let stageShare=0;            // beatShare() of the stage's frame
let stagePhoto=null;         // photoNow() of the same
let lastFrame=0;
let introStyle=null;
export function setIntroStyle(name){
  introStyle=presets.get(name);
}

// Draws one frame for timestamp `now` (ms). Schedules nothing.
export function renderFrame(now){
  stagePhoto=null;
  if(introStyle && !state.hasTrack && !clock.offline)
    return withStyle(introStyle,()=>drawFrame(now,null));
  const cuts=trackCuts(state.audioFile), time=mediaTime(), cut=activeCut(cuts,time);
  const move=state.safe || reduceMotion || !cuts.length || photoOnly() ? null : transitionAt(cuts,time,state);
  // Take the base before the scene is applied over it.
  if(move) completeMove(move);
  stageShare=beatShare(cuts,state.fxZoom,time);    // from the base, as well
  stagePhoto=photoNow(cuts,time);
  if(!cut) return drawFrame(now,move);
  const patch=cutStyle(cut);
  if(state.lyrAnim!=='depth') return withStyle(patch,()=>drawFrame(now,move));
  // Keep the user's typography continuous while scene palettes change.
  const scene=Object.fromEntries(Object.entries(patch).filter(([key])=>!key.startsWith('lyr')));
  withStyle(scene,()=>drawFrame(now,move));
}

// Both sides carry every style key. A preset has no custom colours of its own,
// and would otherwise show those of the scene on the other side.
function completeMove(move){
  const base=Object.fromEntries(STYLE_KEYS.map(key=>[key,state[key]]));
  move.from=move.from===state?base:{...base,...move.from};
  move.to={...base,...move.to};
}

function withStyle(patch,draw){
  const original={}, custom=THEMES.custom, {bg,accents}=custom;
  for(const key in patch) original[key]=state[key];
  try{
    Object.assign(state,patch);
    // The colours are drawn from this mirror, not from state.
    custom.bg=patch.customBgColor??bg;
    custom.accents=patch.customAccents??accents;
    draw();
  }finally{
    Object.assign(state,original);
    Object.assign(custom,{bg,accents});
  }
}

// The scenes are drawn around x=540 at the size they have in the vertical frame.
function centred(c,{cy,k},draw){
  if(!k) return draw();
  c.save();
  c.translate(W/2,cy);
  c.scale(k,k);
  c.translate(-540,-cy);
  draw();
  c.restore();
}

function drawVisual(layer,L,theme,geo,camera,disp,cue,fx,push){
  if(state.visualiser && !photoOnly()){
    if(state.mode==='bars') drawBars(L.bars, layer);
    else if(state.mode==='orbit') drawOrbit(L.orbit, layer);
    else if(state.mode==='ring') drawRing(L.ring, layer);
    else if(state.mode==='wave') drawWave(L.wave, layer);
    else if(state.mode==='silk') drawSilk(L.silk, layer);
    else if(ART_MODES.includes(state.mode)){
      const bands=getSpectrum(32), still=reduceMotion||!fx;
      const time=state.hasTrack?mediaTime():wallMs()/1000;
      centred(layer,geo,()=>artScene(layer,state.mode,theme.accents,geo.cy,still?1:time,
        still ? .3 : Math.min(1,bands[1]+dyn.pulse*.44),still ? .2 : bands[12],disp?.active||''));
    }
    else if(DEPTH_MODES.includes(state.mode)){
      const time=state.hasTrack?mediaTime():wallMs()/1000;
      const bands=getSpectrum(32);
      const still=reduceMotion||!fx;
      const {burst,travel}=depthMotion(view?.still?null:state.audioFile,time);
      const bass=still ? .3 : Math.min(1,(bands[1]+bands[3])*.5+dyn.pulse*.45);
      const air=still ? .2 : (bands[10]+bands[17]+bands[23])/3;
      centred(layer,geo,()=>depthScene(layer,state.mode,theme.accents,geo.cy,still?1:time,bass,air,
        still?0:burst,still?0:travel+push));
    }
    else if(['knot','alloy','eclipse','crystal'].includes(state.mode)){
      const bands=getSpectrum(32);
      const time=state.hasTrack?mediaTime():wallMs()/1000;
      const spin=camera ? .46*camera.build+.78*camera.impact : 0;
      const ribbon=cue && state.lyrAnim==='satellite' ? {
        text:cue.ribbon.toUpperCase(),
        phase:reduceMotion||!fx?0:(disp.t*.052)%1,
        color:state.lyrThemeColor?theme.accents[1]:state.lyrColor
      } : null;
      const draw=state.mode==='eclipse'||state.mode==='crystal'?optics:sculpture;
      centred(layer,geo,()=>draw(layer,state.mode,theme.accents,geo.cy,reduceMotion?1:time*.84+spin,
        reduceMotion ? .3 : Math.min(1,(bands[1]+bands[3])*.5+dyn.pulse*.45),
        reduceMotion?0:(bands[10]+bands[17]+bands[23])/3,ribbon));
    }
    else drawType(L.type, layer);
  }
}

// Everything here that carries over to the next frame.
function advance(now){
  /* How much motion this frame is worth, in 60 fps frames — see dyn.step.
     Clamped at both ends: a stall (tab switch, a slow first frame, a blocked
     main thread) would otherwise catch up on half a second in one go, firing a
     whole beat's decay and flinging the particles off screen. Better to lose
     the missing time than to lurch through it. */
  // Offline the frame interval is known exactly, so it isn't measured.
  dyn.step = clock.offline ? clock.step
           : lastFrame ? clamp((now-lastFrame)/(1000/60), 0, 4) : 1;
  lastFrame = now;
}
/* Where a shake has the picture, -1..1 each way. Over an animated photo it goes by
   the track time, so that every way of drawing a moment puts the photo in the same
   place, however many frames came before. */
function jolt(steady){
  if(!steady) return [rand()*2-1,rand()*2-1];
  const i=Math.floor(mediaTime()*60+1e-6);
  return [i*78.233,i*37.719+5.1].map(x=>Math.abs(Math.sin(x)*43758.5453)%1*2-1);
}
function spin(){
  if(!mediaPaused() || !state.hasTrack)
    dyn.rotA += (reduceMotion?0.0006:(0.0018+dyn.pulse*0.012))*dyn.step;
}

// Reads the look from state. Inside renderView() it advances nothing.
function drawFrame(now,move){
  if(!view){ advance(now); viewShake=0; }

  const theme=THEMES[state.theme];
  const fx = !state.safe; // effects allowed
  const camera=state.director && !view?.still && fx && !reduceMotion ? currentShot(state.audioFile,mediaTime()) : null;

  // lyrics display is computed first so layout can react to it
  const disp = view?.still ? view.disp : getDisplay();
  const cue=spatialCue(disp,state.lyrAnim);
  const lyricsOn = !!(disp && (disp.active||disp.prev||disp.next));
  // The visual makes room for the lyrics.
  const L = G.visual(lyricsOn);
  const depth=state.lyrAnim==='depth' ? depthCue(disp) : null;
  // Bars and wave spawn particles along a baseline; orbit and ring burst from
  // a radius, so those two need one.
  const geo = (state.mode==='orbit' || state.mode==='ring')
    ? {cy:L[state.mode].cy, r0:state.mode==='orbit'?L.orbit.r0+20:L.ring.base+10}
    : L[state.mode];

  const strength = view ? -1 : detectBeat(now);
  if(strength>=0){
    if(state.particles && fx) spawnBurst(strength, geo);
    if(state.shake && fx && !reduceMotion) dyn.shakeAmp=Math.min(1,0.55+strength*0.6);
  }

  if(!view){
    spin();
    if(state.particles && fx) stepParticles(); else clearParticles();
  }

  // The photo has a camera or transitions of its own, which is how it is drawn then.
  const alive=photoShown() && fx && !reduceMotion && (travelling() || photoDirected());

  // screen shake offset (drawn area is expanded so edges never show)
  let dx=0, dy=0;
  if(dyn.shakeAmp>0.01){
    const shakePx=32*(state.shakeIntensity/50)*G.shake; // 50% slider = 2x original baseline
    [dx,dy]=jolt(alive && !view?.still).map(v=>v*dyn.shakeAmp*shakePx);
    dyn.shakeAmp*=Math.pow(0.86,dyn.step);
  }else{
    dyn.shakeAmp=0;
  }

  ctx.save();
  ctx.translate(dx,dy);

  // Beat zoom punches the whole frame. Only ever scales up — going below 1
  // would pull the canvas edges inside the overscan and expose them.
  beatZoom=cameraZoom=1;
  if(fx && state.fxZoom>0 && dyn.pulse>0.01){
    const z=beatZoom=1+dyn.pulse*(state.fxZoom/100)*G.zoom;
    ctx.translate(W/2,H/2); ctx.scale(z,z); ctx.translate(-W/2,-H/2);
  }

  // background (expanded past the edges to cover shake offsets)
  ctx.fillStyle=move ? mixHex(palette(move.from).bg,palette(move.to).bg,move.p) : theme.bg;
  ctx.fillRect(OX,OY,OW,OH);
  // A still shows the same thing whatever the video is doing right now.
  const clip = view?.still ? null : videoFrame(), vidOn = !!clip;
  const photo = !vidOn && state.customBg && state.customBgCanvas;
  const bgActive = vidOn || photo || (state.artBg && state.artBgCanvas);
  // Small pictures of a style, cropped ones, keep the stack where it always is.
  const place=state[placeKey(G.name)], spot=G.blocks[place];
  block = photo && spot && !view?.cropped && (LYRIC_ANIMS[state.lyrAnim]??LYRIC_ANIMS.none).block
    ? {...spot, place, y:spot.y+(state.lyrPos-50)*G.text.step,
       beat:fx ? 1+(state.fxZoom/100)*G.zoom : 1,
       camera:camera ? 1.1 : 1, lift:camera ? 114*G.text.lift : 0}
    : null;
  if(vidOn){
    // Framed against the overscan rect so screen shake can't expose an edge.
    // The still backgrounds bake this in when they prerender; a live video
    // has to be framed and faded every frame instead.
    drawImageFramed(ctx,clip,OX,OY,OW,OH,vidFrame());
    ctx.fillStyle=footerFade();
    ctx.fillRect(OX,H*0.6,OW,H*0.4+OVERSCAN);
  }else if(photo && (view?.still ? view.photo && fx && !reduceMotion : alive)){
    // An animated photo that stands still is drawn this way as well, or it would
    // change a little wherever a transition starts.
    drawPhoto(view ? view.photo : stagePhoto, view ? view.share??view.photo?.share : stageShare);
  }else if(photo){
    ctx.drawImage(fitted(state.customBgCanvas),OX,OY,OW,OH);
  }else if(state.artBg && state.artBgCanvas){
    ctx.drawImage(fitted(state.artBgCanvas),OX,OY,OW,OH);
  }
  if(bgActive){
    // slider sets a base dim level; each beat flash briefly punches through it
    const baseDark = (state.bgDarkness/100)*0.85;
    const dimAlpha = Math.min(1, Math.max(0, baseDark - dyn.flash*0.55));
    if(dimAlpha>0.01){
      ctx.fillStyle = `rgba(0,0,0,${dimAlpha})`;
      ctx.fillRect(OX,OY,OW,OH);
    }
  }

  const sung=view?.still ? !!view.disp : state.lyrics && lyr.loaded;
  if(block && sung && state[shadeKey(G.name)]) drawShade();

  // beat flash glow
  if(state.flash && dyn.flash>0.01){
    const g=ctx.createRadialGradient(W/2,geo.cy,0,W/2,geo.cy,G.flash);
    g.addColorStop(0,withAlpha(theme.accents[1],dyn.flash*0.22));
    g.addColorStop(1,'rgba(0,0,0,0)');
    ctx.fillStyle=g;
    ctx.fillRect(OX,OY,OW,OH);
  }

  // Switched off leaves background + lyrics + overlays — the plain lyric-video
  // look. Particles and flash keep their own toggles and still fire from where
  // the visual would have been.
  const typeFont=LYRIC_FONTS[state.lyrFont]||LYRIC_FONTS.grotesk;
  let accent=state.lyrThemeColor?theme.accents[1]:state.lyrColor;
  if(depth && move && state.lyrThemeColor){
    const a=hexToRgb(palette(move.from).accents[1]);
    const b=hexToRgb(palette(move.to).accents[1]);
    accent='#'+a.map((v,i)=>Math.round(v+(b[i]-v)*move.p).toString(16).padStart(2,'0')).join('');
  }
  const typeOptions=depth && {
    font:typeFont,accent,
    scale:state.lyrSize/100*(typeFont.scale||1),format:lyricCase,
    cy:move ? L[move.from.mode].cy*(1-move.p)+L[move.to.mode].cy*move.p : geo.cy,
    dy:(state.lyrPos-50)*G.text.step,motion:fx&&!reduceMotion,card:state.card,outline:state.lyrOutline,shadow:blurPx(ctx,14),
    turn:move ? move.sign*(move.kind==='roll' ? .15 : .045)*Math.sin(Math.PI*move.p) : 0
  };
  if(depth) depthPass(ctx,depth,true,typeOptions);
  if(cue && state.lyrAnim==='editorial')
    coverTitle(cue,geo.cy,state.lyrThemeColor?theme.accents[1]:state.lyrColor);
  const trailing = fx && !move && state.fxTrails>0;
  const echo = !trailing ? null : view ? view.echo : trail??=trailLayer(halfWidth());
  const layer = trailing ? echo.c : ctx;
  if(trailing){
    // Longer trails = slower decay. Squared so the slider's top half does the
    // dramatic part, which is where it's actually useful.
    const t=state.fxTrails/100;
    fadeTrails(echo, Math.max(0.03, 0.42*(1-t)*(1-t)+0.03));
    // The modes draw in full-frame coordinates; the layer is half that.
    layer.setTransform(echo.w/W,0,0,echo.w/W,0,0);
  }else if(!view && trail){
    // Nothing fades the buffer while trails are off, so whatever was in it
    // would sit there frozen and reappear the moment they're switched back on.
    clearTrail(trail);
  }
  // The waveform's history advances on its own clock whether or not it's the
  // visible mode, so switching to it doesn't start from an empty screen.
  if(!view) pushWaveColumn(now);
  if(camera){
    layer.save();
    layer.translate(W/2,geo.cy);
    layer.rotate(camera.turn);
    layer.scale(camera.scale,camera.scale);
    layer.translate(-W/2,-geo.cy);
    layer.globalAlpha=camera.opacity;
  }
  if(move){
    composite(layer,move,geo.cy,palette(move.to).accents[1],(surface,style,push)=>{
      withStyle(style,()=>{
        drawVisual(surface,L,THEMES[state.theme],L[state.mode],camera,disp,
          depth?null:spatialCue(disp,state.lyrAnim),fx,push);
      });
    });
  }else drawVisual(layer,L,theme,geo,camera,disp,cue,fx,0);
  if(state.particles && fx && !view) drawParticles(layer);
  if(camera) layer.restore();
  if(trailing){
    layer.setTransform(1,0,0,1,0,0);
    ctx.drawImage(echo.cv,0,0,W,H);
  }
  // Only here to leave its trail for the frame that follows.
  if(view?.warm){ ctx.restore(); return; }

  if(lyricsOn){
    ctx.save();
    ctx.translate(-dx,-dy); // cancel the screen-shake offset — lyrics stay put
    if(camera){
      const pivot=block ? block.y : G.text.base+(state.lyrPos-50)*G.text.step;
      const zoom=cameraZoom=1+.06*(1-camera.power)+.04*camera.impact;
      ctx.translate(middle(),pivot-camera.lift*G.text.lift);
      ctx.scale(zoom,zoom);
      ctx.translate(-middle(),-pivot);
    }
    if(depth) depthPass(ctx,depth,false,{...typeOptions,room:lyricRoom()});
    else drawLyrics(disp,cue);
    ctx.restore();
  }
  if(state.card) drawCard();
  if(state.wm) drawWatermark();

  ctx.restore();

  // Post pass, on the finished frame and outside the shake/zoom transform so
  // the grade sits still while the picture moves under it.
  if(fx){
    if(state.fxGlitch>0 && dyn.flash>0.35) glitchSlices((state.fxGlitch/100)*dyn.flash);
    if(state.fxVignette>0) vignette(state.fxVignette/100);
    if(state.fxGrain>0) grain(state.fxGrain/100);
  }

  if(view) return;
  // synced to theme + beat, static and faint in safe mode
  pageGlow(theme.accents[0], state.safe ? 0.05 : 0.09+(state.flash?dyn.flash*0.22:0));
}

/* Draws `patch` into another canvas, leaving the stage and everything carried
   from one frame to the next as they were, also when the drawing throws.

   Two kinds. A live view shows the current moment of the song: it reads the
   clock, analyser, lyrics and beat dynamics that the frame loop, or tickLive()
   in its place, has advanced. A still (preview.js) supplies all of those itself:
     still     true
     disp, spectrum(n), wave(n), history, song   stand-ins for the real ones
     poses     one function per frame to draw, setting clock and dyn. All but the
               last are drawn for the sake of trails only.
     move      a transition to draw, as transitionAt() returns it
   A live view needs `share`, the beatShare() of its moment, and `photo`, its
   photoNow(). A still may have the latter as well.
   `format` is the frame it shows, the project's unless told otherwise.
   Particles are left out: they are one shared simulation, seeded by the look
   on the stage. */
const viewTrails=new WeakMap();
let stillTrails={}, viewShake=0;
export function renderView(canvas,patch,{format=state.format,...options}={}){
  inFrame(format,()=>drawView(canvas,patch,options));
}
function drawView(canvas,patch,{crop,move=null,poses=[null],...source}){
  const saved={cv,ctx,view,block,dyn:{...dyn},clock:{...clock},lastIdx:lyr.lastIdx,animStart:lyr.animStart};
  const cropped=!!crop;
  crop??={x:0,y:0,w:W,h:H};
  // Fill the canvas, centred, when the crop has another shape.
  const k=Math.max(canvas.width/crop.w,canvas.height/crop.h);
  try{
    cv=canvas; ctx=canvas.getContext('2d');
    view={...source,cropped,k,x:crop.x+(crop.w-canvas.width/k)/2,y:crop.y+(crop.h-canvas.height/k)/2};
    ctx.reset?.();
    if(move) completeMove(move);
    withStyle(patch,()=>{
      if(photoOnly()) move=null;
      const fx=!state.safe;
      if(fx && !move && state.fxTrails>0){
        if(view.still) clearTrail(view.echo=stillTrails[G.name]??=trailLayer(halfWidth()));
        else{
          // No sharper than the canvas it ends up on.
          const w=Math.max(1,Math.min(halfWidth(),Math.round(W*k)));
          view.echo=viewTrails.get(canvas);
          if(view.echo?.w!==w || view.echo.h!==Math.round(w*H/W)) viewTrails.set(canvas,view.echo=trailLayer(w));
        }
      }else{
        if(!view.still) viewTrails.delete(canvas);
        poses=poses.slice(-1);
      }
      poses.forEach((pose,i)=>{
        view.warm=i<poses.length-1;
        pose?.();
        if(!view.still) dyn.shakeAmp=Math.max(dyn.shakeAmp,viewShake);
        if(!state.shake || !fx || reduceMotion) dyn.shakeAmp=0;
        ctx.setTransform(1,0,0,1,0,0);
        ctx.clearRect(0,0,canvas.width,canvas.height);
        ctx.setTransform(k,0,0,k,-view.x*k,-view.y*k);
        ctx.save();
        try{ drawFrame(clock.wall,move); }finally{ ctx.restore(); }
      });
    });
  }catch(error){
    // Layers interrupted halfway may be left clipped or transformed.
    stillTrails={}; typeLayers={};
    viewTrails.delete(canvas);
    canvas.width=canvas.width;
    throw error;
  }finally{
    ({cv,ctx,view,block}=saved);
    Object.assign(dyn,saved.dyn);
    Object.assign(clock,saved.clock);
    lyr.lastIdx=saved.lastIdx; lyr.animStart=saved.animStart;
  }
}

/* One step of what live views share, for while the frame loop is stopped. The
   sizes are those the modes ask for: read them all, so that pausing holds this
   moment for every mode, not only for those on screen. */
export function tickLive(now){
  if(clock.offline) return false;
  advance(now);
  viewShake=viewShake>0.01 ? viewShake*Math.pow(0.86,dyn.step) : 0;
  const strength=detectBeat(now);
  if(strength>=0) viewShake=Math.min(1,0.55+strength*0.6);
  dyn.shakeAmp=0;
  spin();
  getDisplay();
  if(playing()){
    for(const n of [32,48,G.bars,64,110]) getSpectrum(n);
    getWave(200);
  }
  pushWaveColumn(now);
  return true;
}

/* Forgets everything carried from one frame to the next — timestamps, history
   and the random noise tiles — so an offline take starts from the same state
   every time, and live playback afterwards inherits no virtual clock. */
export function resetRenderState(){
  lastFrame=0;
  resetWave(); waveHead=0; waveLastPush=0; wavePaused=false;
  dropHeld();
  resetBeat();
  clearParticles();
  resetLyricAnim();
  if(trail) clearTrail(trail);
  tiles={};
}

let rafId=0, gate;
function frame(now){
  if(gate(now)) renderFrame(now);
  rafId=requestAnimationFrame(frame);
}

export function startRenderLoop(){
  gate=createGate({stage:true});       // a fresh one, so the first frame is drawn
  rafId=requestAnimationFrame(frame);
}

// Returns whether a loop was running, so the caller knows to resume it.
export function stopRenderLoop(){
  if(!rafId) return false;
  cancelAnimationFrame(rafId);
  rafId=0;
  return true;
}
