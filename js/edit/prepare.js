/*
  What has to be ready before the project can be drawn as it will look: one answer
  for exports, recordings, Smart Create, the panel and the Python pipeline.

  Only what is drawn counts. With Animate Image that is no visualiser, under a
  video no photo, and with Safe mode or reduced motion nothing moves by the music.

  A song that can't be analysed doesn't stop a video. The photo gets the even path,
  which is stored; the Director's camera stands still and the depth scenes move
  without their hits. Previews lack the same analysis, so they show the same.
*/
import {state} from '../core/state.js';
import {DEPTH_MODES,reduceMotion} from '../core/config.js';
import {holding} from '../core/take.js';
import {trackCuts,cutStyle} from './looks.js';
import {prepareRoute,wantsRoute} from './route.js';
import {prepareDirector,planFor} from '../audio/director.js';
import {photoOnly,photoShown} from '../render/photo-cuts.js';
import {videoLoading} from '../render/videobg.js';

// Every style whose visualiser is drawn: the base and the scenes.
const visualisers=()=>photoOnly() ? []
  : [state,...trackCuts(state.audioFile).map(cutStyle)].filter(style=>style.visualiser!==false);

/* `plan`: the Director's camera or a depth scene goes by the hits of the song.
   `path`: the photo does, moving or in what its transitions come to. */
export function needs(){
  const still=state.safe || reduceMotion;
  return {
    plan:!still && (state.director || visualisers().some(style=>DEPTH_MODES.includes(style.mode))),
    path:!still && photoShown() && wantsRoute() && (state.photoMode!=='off' || state.photoAmount>0)
  };
}
// Seconds to draw before an excerpt: the waveform shows its last nine.
export const leadIn=()=>visualisers().some(style=>style.mode==='wave') ? 9 : 1;

// `work`, or the reason of `signal` as soon as that is aborted.
export const orAborted=(work,signal)=>!signal ? work : new Promise((resolve,reject)=>{
  const stop=()=>reject(signal.reason);
  if(signal.aborted) return stop();
  signal.addEventListener('abort',stop,{once:true});
  work.then(resolve,reject).finally(()=>signal.removeEventListener('abort',stop));
});

function missing(tried){
  const {plan,path}=needs(), file=state.audioFile, jobs=[];
  const lacks=(what,work)=>{ if(!tried.has(what)){ tried.add(what); jobs.push(work); } };
  if(plan && !planFor(file)) lacks('plan',()=>prepareDirector(file).catch(error=>console.warn('Director',error)));
  if(path && !state.photoPath) lacks('path',()=>prepareRoute(file));
  return jobs;
}
/* Null if everything is there. Otherwise it resolves once it is, or can't be had:
   see shortfall(). An abort rejects at once and ends what `say` is told, though
   the analysis runs on. `say` gets what is being waited for. */
export function prepareTake({signal,say=()=>{}}={}){
  // Part of an export that has been through this. Nothing may change by now.
  if(holding()) return null;
  const tried=new Set();
  let clip=videoLoading();
  let jobs=missing(tried);
  if(!jobs.length && !clip) return null;
  return orAborted((async()=>{
    // One that can't be read brings back the clip before it, another wait.
    for(let last;clip && clip!==last && !signal?.aborted;clip=videoLoading()){
      say('Loading the video background…');
      await (last=clip);
      // Whether it shows decides what is needed.
      tried.clear(); jobs=missing(tried);
    }
    // The project may have come to need more while this waited.
    for(;jobs.length && !signal?.aborted;jobs=missing(tried)){
      say('Analysing the song…');
      await Promise.all(jobs.map(work=>work()));
    }
  })(),signal);
}

// What the picture goes without as the song couldn't be analysed, for the user. ''
// if nothing. Only true once nothing is being analysed.
export function shortfall(){
  const {plan,path}=needs(), lost=[];
  if(path && state.photoPath?.even) lost.push(state.photoMove && state.photoAmount>0
    ? 'the photo moves evenly' : 'photo transitions don’t follow the music');
  if(plan && !planFor(state.audioFile)) lost.push(state.director
    ? 'the Director’s camera stands still' : 'the visualiser moves without its hits');
  return lost.length ? `The song couldn’t be analysed, so ${lost.join(' and ')}.` : '';
}
