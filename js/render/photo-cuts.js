/*
  Transitions of the background photo: what a cut does to the picture itself,
  beside or instead of the visualiser's own transition (transitions.js).

  They share its window around the cut. Everything here depends on the track time
  and on what is stored with the project, never on an analysis that may or may
  not be in memory, so playback, previews and exports agree. Each effect starts
  and ends with nothing added and no speed, see swell().
*/
import {state} from '../core/state.js';
import {cutStyle} from '../edit/looks.js';
import {clamp,withAlpha} from '../core/utils.js';
import {cutWindow,transitionAt} from './transitions.js';
import {levelsAt} from './camera.js';

// Whether the photo is what is behind everything: a video that has a frame covers it.
export const photoShown=()=>state.customBg && !!state.customBgCanvas && !(state.videoBg && state.videoShown);
/* The project's photo animation counts only while the photo shows: without one,
   with Custom background off or under a video, everything is as if it were off,
   so 'image' can't leave an empty stage. */
export const photoDirected=()=>state.photoMode!=='off' && photoShown();
// Animate Image: whatever a style says, nothing of the visualiser is drawn.
export const photoOnly=()=>state.photoMode==='image' && photoDirected();

// 0 at both ends of the window and 1 at the cut, level at all three.
export const swell=u=>Math.sin(Math.PI*clamp(u,0,1))**2;

const CALM=.3, LOUD=.7;       // of levelsAt()
const SHORT=2, ROOMY=4;       // s: a scene below the first gets no effect from Auto, below the second no pulse
export const LEAST=.03;       // the smallest zoom worth calling a pulse

/* What `kind` comes to at a cut. `strong`: the visualiser moves there as well, and
   two strong movements at once are one too many. `size`: how much a pulse could
   scale this photo in this format. */
export function resolvePhoto({kind='auto',level,before,space,strong},size){
  const zoom=size>=LEAST && !strong;
  if(kind==='auto') kind=space<SHORT || level<CALM ? 'none'
    : level>=LOUD ? (zoom && space>=ROOMY ? 'pulse' : 'sweep')
    : level>before+.08 ? 'sweep' : 'focus';
  return kind==='pulse' && !zoom ? 'sweep' : kind;
}

/* What the photo is asked to do at a cut, before the photo itself has its say:
   {time,kind,level,before,space,strong}. */
export function photoCut(cuts,i,base,{mode,path}){
  const cut=cuts[i], start=cuts[i-1]?.time??0, end=cuts[i+1]?.time??path?.duration??Infinity;
  const [before,level]=levelsAt(path,cut.time);
  const move=mode==='both' && transitionAt(cuts,cut.time,base);
  const seen=style=>style.visualiser!==false;
  return {time:cut.time,kind:cut.photo,level,before,space:Math.min(cut.time-start,end-cut.time),
    // Fly through has its streaks even without a visualiser.
    strong:!!move && (move.kind==='dive' || seen(move.from) || seen(move.to))};
}
/* The same at a moment within the window of a cut, else null. `u` is how far
   through it is, `k` 0..1 how strong: short windows get less. */
export function photoCueAt(cuts,t,base,options){
  const at=cutWindow(cuts,t);
  return at && {...photoCut(cuts,at.i,base,options),u:.5+.5*at.dt/at.half,k:clamp(at.half/.4,0,1)*swell(.5+.5*at.dt/at.half)};
}

/* A band of light across the photo, leaning a little. The photo dims around it, or
   the light wouldn't show on a bright one. */
const LEAN=.32;
export function drawSweep(c,{x,y,w,h},colour,u,k){
  const wide=Math.min(w,h)*.42, reach=wide+h*LEAN/2;
  const at=x+w/2+(u-.5)*(w+2*reach)*.82;
  c.save();
  c.beginPath(); c.rect(x,y,w,h); c.clip();
  c.fillStyle=`rgba(0,0,0,${.28*k})`;
  c.fillRect(x,y,w,h);
  c.translate(at,y+h/2);
  c.transform(1,0,-LEAN,1,0,0);
  // Adding up would clip, and turn a warm sky green.
  c.globalCompositeOperation='screen';
  for(const [half,hue,most] of [[wide,colour,.8],[wide*.4,'#ffffff',.34]]){
    const g=c.createLinearGradient(-half,0,half,0);
    for(let i=0;i<=12;i++) g.addColorStop(i/12,withAlpha(hue,most*k*swell(i/12)));
    c.fillStyle=g;
    c.fillRect(-half,-h/2,half*2,h);
  }
  c.restore();
}

/* How visible the two blurred copies are at `k` of a focus pull: the light one
   comes over the sharp photo first, then the strong one over that. */
const smooth=x=>x*x*(3-2*x);
export const defocus=k=>[smooth(clamp(k/.45,0,1)),smooth(clamp((k-.3)/.7,0,1))];

/* Three box blurs in place, close to a Gaussian. Past an edge the edge pixel goes
   on, so there is no dark or see-through rim. `data` is RGBA, w x h. The first
   stops after each pass, to be gone on with when there is time. */
export function blurPixels(...args){ for(const _ of blurring(...args)); }
export function* blurring(data,w,h,sigma){
  const r=Math.max(1,Math.round((Math.sqrt(4*sigma*sigma+1)-1)/2)), size=2*r+1;
  let from=Float32Array.from(data), to=new Float32Array(from.length);
  // Colours count by their opacity, or see-through pixels would lend theirs.
  for(let i=0;i<from.length;i+=4) for(let k=0;k<3;k++) from[i+k]*=from[i+3]/255;
  const pass=(length,step,lines,line)=>{
    const a=from, b=to;
    for(let j=0;j<lines;j++) for(let k=0;k<4;k++){
      const o=j*line+k, end=o+(length-1)*step;
      let sum=0;
      for(let i=-r;i<=r;i++) sum+=a[clamp(o+i*step,o,end)];
      for(let p=o, next=o+(r+1)*step, last=o-r*step; p<=end; p+=step, next+=step, last+=step){
        b[p]=sum/size;
        sum+=a[next<end?next:end]-a[last>o?last:o];
      }
    }
    [from,to]=[b,a];
  };
  for(let n=0;n<3;n++){
    yield; pass(w,4,h,w*4);
    yield; pass(h,w*4,w,4);
  }
  yield;
  for(let i=0;i<data.length;i+=4){
    const a=from[i+3];
    for(let k=0;k<3;k++) data[i+k]=a>0?Math.min(255,from[i+k]*255/a):0;
    data[i+3]=a;
  }
}
