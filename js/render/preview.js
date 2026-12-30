/*
  Small canvases drawn by the real renderer, for the preset gallery and A/B
  compare. renderView() in render.js does the drawing; this file supplies the
  moment to draw.

  Stills (renderScene, renderTransition) run on a made-up song: a beat every
  half second and one lyric line on repeat, all functions of `time`. That makes
  them repeatable, and lets a gallery animate before a track is loaded. A video
  background is left out for the same reason, its position isn't ours to choose.

  Canvas text doesn't wait for web fonts, so load a style's face first
  (document.fonts.load) or it is drawn in the fallback one.
*/
import {state} from '../core/state.js';
import {reduceMotion} from '../core/config.js';
import {clock,mediaTime,mulberry32} from '../core/clock.js';
import {dyn} from '../audio/beat.js';
import {clamp} from '../core/utils.js';
import {lyr,splitWords,sweepChars} from '../lyrics/lyrics.js';
import {renderView,tickLive,beatShare,photoNow,WAVE_COLS,WAVE_HOP} from './render.js';
import {swell} from './photo-cuts.js';
import {resolveTransition,smooth,transitionAt} from './transitions.js';
import {activeCut,captureCurrentStyle,cutStyle,trackCuts} from '../edit/looks.js';

export {tickLive,resolveTransition};

/* ---------------- the made-up song ---------------- */

const BEAT=.5;
// time 0 is this far into the song. A thumbnail drawn there shows a line partly
// sung and the beat settling, not an empty stage or the peak of a flash.
const START=1.2;
const mod=(a,b)=>((a%b)+b)%b;
const noise=i=>Math.abs(Math.sin(i*37.19+4.7)*3571.13)%1;

function spectrum(t,n){
  const age=mod(t,BEAT), kick=Math.exp(-7*age);
  const snare=mod(t,2*BEAT)>=BEAT ? Math.exp(-10*age) : 0;
  const out=new Float32Array(n);
  for(let i=0;i<n;i++){
    // By position, not by index, so every mode hears the same music.
    const f=i/(n-1);
    const voice=(.5+.5*Math.sin(95*f+3.1*t))*(.5+.5*Math.sin(41*f-2.3*t));
    out[i]=clamp((.3+.55*kick)*Math.exp(-6*f)+.32*snare*Math.exp(-(((f-.45)/.2)**2))
      +.7*voice*(1-.7*f)+.08,.02,1);
  }
  return out;
}
// Whole periods only: Ring joins the end back to the start.
function wave(t,n){
  const level=.28+.42*Math.exp(-6*mod(t,BEAT));
  return Float32Array.from({length:n},(_,i)=>{
    const u=2*Math.PI*i/n;
    return level*(.55*Math.sin(3*u+4*t)+.3*Math.sin(8*u-7*t)+.15*Math.sin(19*u+11*t));
  });
}
function waveHistory(t){
  const last=Math.floor(t*1000/WAVE_HOP);
  const peak=Float32Array.from({length:WAVE_COLS},(_,i)=>{
    const column=last-WAVE_COLS+1+i;
    return (.16+.5*Math.exp(-6*mod(column*WAVE_HOP/1000,BEAT)))*(.65+.35*noise(column));
  });
  return {peak,rms:peak.map(v=>v*.5),head:0};
}
// What detectBeat() and the frame loop would have made of it by now.
function pose(t){
  clock.media=t;
  clock.wall=t*1000;
  const steps=mod(t,BEAT)*60;
  Object.assign(dyn,{step:1, loudness:.6, flash:.92**steps, pulse:.94**steps,
    shakeAmp:.85*.86**steps, rotA:t*(reduceMotion?.036:.45)});
}

/* ---------------- lyrics ---------------- */

const SAMPLE=['Lights are going down','We are the midnight sun','Hold on to the glow'];

function sampleLines(){
  const lines=lyr.lines.map(l=>l.text.trim());
  const at=(lo,hi)=>lines.findIndex(text=>{
    const n=text.split(/\s+/).length;
    return n>=lo && n<=hi && text.length<=36;
  });
  // Three to five words show the most: two rows, a lead-in and an accent.
  let i=at(3,5);
  if(i<0) i=at(2,6);
  if(i<0) return SAMPLE;
  return [lines.slice(0,i).findLast(Boolean)??SAMPLE[0], lines[i],
          lines.slice(i+1).find(Boolean)??SAMPLE[2]];
}

// The same shape as getDisplay(). A word a beat, then a pause, then again.
export function sampleDisplay(time=0){
  const [prev,active,next]=sampleLines();
  const words=splitWords(active).map((word,i)=>({...word,time:i*BEAT}));
  const sung=words.length*BEAT, end=sung+3*BEAT;
  const t=mod(time+START,end);
  return {
    prev,active,next,words,t,
    lineStart:0,lineEnd:end,
    progress:clamp(t/sung,0,1),
    chars:sweepChars({words},t,sung),
    plain:false,
    animP:clamp(t/.26,0,1)
  };
}

/* ---------------- drawing ---------------- */

function drawStill(canvas,style,time,format,crop,disp,move,song={at:42+time,length:187},photo){
  const t=time+START;
  Object.assign(clock,{offline:true,step:1,analyser:null,beatAnalyser:null,
    random:mulberry32(Math.round(time*1000)+1)});
  // Trails are the only thing here with a past. Give them a short one.
  const poses=[7,6,5,4,3,2,1,0].map(i=>()=>pose(t-i/24));
  renderView(canvas,style,{still:true,format:format??(crop?'vertical':undefined),crop,disp,move,photo,poses,
    spectrum:n=>spectrum(clock.media,n), wave:n=>wave(clock.media,n),
    history:waveHistory(t), song});
}
function still(...args){
  const saved={...clock};
  try{ drawStill(...args); }finally{ Object.assign(clock,saved); }
  return true;
}

/* All drawing functions return false, having done nothing, while an export is
   using the renderer. */

// One frame of `style`, a patch of state keys, at loop time `time` in seconds.
// `crop` is {x,y,w,h} in the coordinates of the vertical frame, and shows that
// one unless a `format` is given: a small picture of a style or a setting is
// about its look, whatever the project's format. Without it the whole frame is drawn, in the project's `format`. `disp` null leaves the lyrics out.
// `song` is what the song card shows, {at,length} in seconds.
export function renderScene(canvas,style,{time=0,format,crop,disp=sampleDisplay(time),song}={}){
  if(clock.offline) return false;
  return still(canvas,style,time,format,crop,disp,null,song);
}

// `p` is how far through its duration the transition is, 0..1. The easing is
// applied here, as transitionAt() does.
export function renderTransition(canvas,kind,from,to,p,{time=0,format,crop,disp=sampleDisplay(time)}={}){
  if(clock.offline) return false;
  const eased=smooth(clamp(p,0,1));
  const between=eased>0 && eased<1 && !state.safe && !reduceMotion;
  const resolved=between ? resolveTransition(kind,{...state,...from},{...state,...to}) : 'cut';
  // Like the real edit: the incoming style owns the frame from the midpoint on.
  return still(canvas,eased<.5?from:to,time,format,crop,disp,
    resolved==='cut' ? null : {from,to,kind:resolved,p:eased,sign:1});
}

/* One frame of a transition of the background photo, `p` as above. `choice` is
   what it comes to at a cut, from photoChoice(): the same way and as far as there. */
export function renderPhotoCut(canvas,choice,style,p,{time=0,format,crop,disp=null}={}){
  if(clock.offline) return false;
  const {kind,force=1,time:at,share}=choice;
  const cue=!state.safe && !reduceMotion ? {kind,time:at,share,u:p,k:force*swell(p)} : null;
  return still(canvas,style,time,format,crop,disp,null,undefined,cue);
}

/* `style` at the current moment of the real song, as the stage would show it in
   the scene at the playhead, or as the base where there is none. Any number of canvases can
   share an animation frame; trails are kept per canvas. The frame loop has to
   be running, or tickLive(now) called once per frame before these. */
export function renderLive(canvas,style){
  if(clock.offline) return false;
  const cuts=trackCuts(state.audioFile), time=mediaTime(), scene=activeCut(cuts,time);
  const zoom=style.fxZoom??state.fxZoom;
  // As if the style were in its place already: its visualiser counts for what the
  // photo may do at a cut.
  const edited=cuts.map(cut=>cut===scene?{...cut,style:{...cutStyle(cut),...style,fxZoom:zoom}}:cut);
  renderView(canvas,style,{share:beatShare(edited,scene?state.fxZoom:zoom,time),
    photo:photoNow(edited,time,scene?state:{...state,...style})});
  return true;
}

/* ---------------- a whole edit ---------------- */

// The look of a draft {base:{style},cuts} at `time`, resolved the way
// renderFrame() does it: Depth type as the base keeps its typography, and a
// built-in style takes its custom colours from the base.
export function draftStyle({base,cuts=[]},time){
  const style={...captureCurrentStyle(),...base.style}, cut=activeCut(cuts,time);
  if(!cut) return style;
  const scene=Object.entries(cutStyle(cut))
    .filter(([key])=>style.lyrAnim!=='depth' || !key.startsWith('lyr'));
  return {...style,...Object.fromEntries(scene)};
}

/* renderLive() for a draft: the scene at the playhead, transitions included.
   Pass `director` to show the camera it will be applied with, instead of the
   current setting, and `amount` and `darkness` of the photo that come with it.
   `set` is whatever else applying it would change in `state`, in force for this
   drawing alone, and `format` the frame to show, the project's unless told. */
export function renderDraft(canvas,draft){
  if(clock.offline) return false;
  const {amount,darkness,set}=draft;
  const moving=amount===undefined ? {} : {photoMove:true,photoAmount:amount};
  if(darkness!==undefined) moving.bgDarkness=darkness;
  const patch={...moving,...set}, was={};
  for(const key in patch) was[key]=state[key];
  try{
    Object.assign(state,patch);
    drawDraft(canvas,draft,patch);
  }finally{ Object.assign(state,was); }
  return true;
}
function drawDraft(canvas,{cuts=[],director=state.director,format,...draft},patch){
  draft.cuts=cuts;
  const time=mediaTime();
  const move=state.safe || reduceMotion ? null : transitionAt(cuts,time,draft.base.style);
  if(move){
    const base={...captureCurrentStyle(),...draft.base.style};
    move.from={...base,...move.from};
    move.to={...base,...move.to};
  }
  const zoom=draft.base.style.fxZoom??state.fxZoom;
  renderView(canvas,{...draftStyle(draft,time),director,...patch},
    {format,move,share:beatShare(cuts,zoom,time),photo:photoNow(cuts,time,draft.base.style)});
}
