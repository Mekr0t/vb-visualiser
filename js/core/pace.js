/*
  When a frame loop has to draw at all.

  Two things make most frames unnecessary: displays faster than the 60 fps the
  motion is tuned for, and a paused track, whose picture stands still. A gate
  answers both for one loop: the stage's in render.js, or the one a dialog with
  live views runs in its place.

  Whether a paused picture can change is decided by comparing everything a frame
  reads with the last time. No control has to announce itself, so a new one
  can't forget to. When in doubt, it draws.
*/
import {THEMES} from './config.js';
import {state} from './state.js';
import {audio} from '../audio/audio.js';
import {dyn} from '../audio/beat.js';
import {particleCount} from '../render/particles.js';
import {lyr} from '../lyrics/lyrics.js';
import {sequence} from '../edit/looks.js';
import {planFor} from '../audio/director.js';
import {video} from '../render/videobg.js';
import {isRecording} from '../export/recorder.js';

/* ---------------- frame rate ---------------- */

/* Every second, third or fourth frame of a faster display, never a mix, which
   would judder: 55 fps at 165 Hz, 72 at 144, 60 at 120 and 240. Up to 100 Hz
   every frame is drawn, since every other one would be too few.

   The display's own interval shows only after a frame that wasn't drawn:
   drawing can be what made the others late. */
export function createPacer(){
  let last=-Infinity, drawn=-Infinity, skipped=false;
  const gaps=[];
  return now=>{
    if(skipped){
      gaps.push(now-last);
      if(gaps.length>8) gaps.shift();
    }
    const least=gaps.length && Math.min(...gaps)>9.5 ? 9 : 13;
    last=now;
    skipped=now>=drawn && now-drawn<least;
    if(!skipped) drawn=now;
    return !skipped;
  };
}

/* ---------------- standing still ---------------- */

// How long to go on after the last change. Lines fade in, trails fade out, and
// a video frame arrives some time after its seek. Film grain stops along with
// the rest: a paused picture is a still.
export const SETTLE=3000;

let asked=0, restless=false;
// Something that isn't an input made the picture stale, a lost canvas say.
export function redraw(){ asked++; }
// The frame being drawn has motion of its own, whatever the song is doing.
export function moving(){ restless=true; }

// Text drawn before its web font arrived.
document.fonts.addEventListener('loadingdone',redraw);

function inputs(){
  const {custom,auto,image}=THEMES;
  return [asked, ...Object.values(state), state.customAccents.join(),
    custom.bg,custom.accents.join(), auto.bg,auto.accents.join(),
    image.bg,image.accents.join(),
    audio.currentTime,audio.duration,audio.paused,audio.seeking,audio.readyState,
    // Every edit of the lines makes a new `timed`.
    lyr.timed,lyr.loaded,lyr.plain,lyr.offsetMs,
    planFor(state.audioFile),
    video.currentTime,video.readyState,video.seeking,video.videoWidth,
    sequence.file,sequence.cuts,
    ...sequence.cuts.flatMap(c=>[c,c.time,c.name,c.transition,c.photo,c.style])];
}

const inMotion=()=>!state.hasTrack || !audio.paused || restless ||
  dyn.pulse>.001 || dyn.flash>.001 || dyn.shakeAmp>0 ||
  (state.videoBg && !video.paused);

/* Returns gate(now, ...more): whether the loop it belongs to should draw this
   animation frame. `more` is what that loop reads besides the shared inputs.
   Recording takes every frame. Particles are the stage's alone. */
export function createGate({stage=false}={}){
  const paced=createPacer();
  let seen=[], until=0;
  return (now,...more)=>{
    if(!isRecording()){
      if(!paced(now)) return false;
      if(inMotion() || (stage && particleCount())) until=now+SETTLE;
      else{
        const read=inputs().concat(more);
        if(read.length!==seen.length || read.some((v,i)=>!Object.is(v,seen[i]))) until=now+SETTLE;
        seen=read;
        if(now>=until) return false;
      }
    }
    restless=false;
    return true;
  };
}
