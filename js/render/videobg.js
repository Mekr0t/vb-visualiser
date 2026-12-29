import { state } from '../core/state.js';
import { audio } from '../audio/audio.js';
import { whenFree } from '../core/take.js';
import { clock } from '../core/clock.js';
import { isExporting, recWindow } from '../export/recorder.js';

/*
  Video background.

  Just a <video> kept off-screen and blitted into the canvas each frame, which
  means it needs nothing special from the recorder — captureStream is already
  reading the canvas, so whatever lands there lands in the export.

  Three rules it can't break:
  - always muted. The track is the audio; a second source would be recorded on
    top of it.
  - always follows the audio's transport. Play, pause and seek all mirror
    across, so a take started twice produces the same frames both times.
  - never blocks. A video that won't decode leaves the previous background
    alone and says so, rather than dropping the stage to black.
*/

export const video = document.createElement('video');
video.muted = true;            // non-negotiable — see above
video.loop = true;
video.playsInline = true;
video.preload = 'auto';

let url = null, loading = null;
let statusFn = () => {};
export function onVideoStatus(fn){ statusFn = fn; }

// True once there's a decoded frame to draw. Anything earlier would paint a
// blank rectangle over whatever background was already working.
export function videoReady(){
  return !!(state.videoBg && state.videoShown && video.readyState >= 2 && video.videoWidth > 0);
}

/* A seek takes the frame away until the new one is decoded, and whatever is
   underneath would flash through. So the frame there is gets copied first. */
let held = null;
export function holdFrame(){
  if(video.readyState < 2 || !video.videoWidth) return;   // the copy there is stays
  held ??= document.createElement('canvas');
  if(held.width !== video.videoWidth || held.height !== video.videoHeight){
    held.width = video.videoWidth;
    held.height = video.videoHeight;
  }
  held.getContext('2d').drawImage(video,0,0);
}

// What to draw of the video: itself, the copy while it seeks, or null. An export
// awaits its seeks and gets no copy.
export function videoFrame(){
  if(videoReady()){
    // Looping round is a seek too, and one nothing announces.
    if(!video.paused && !clock.offline &&
       video.duration - video.currentTime < 0.1*video.playbackRate) holdFrame();
    return video;
  }
  return !clock.offline && state.videoBg && state.videoShown ? held : null;
}

// Tells whoever goes by state.videoShown, see photoShown() in photo-cuts.js.
function shows(on){
  state.videoShown = on;
  document.dispatchEvent(new Event('vb:video'));
}

/* For an export or a recording about to begin: null, or a promise of the clip
   that is on its way being there or not coming. A phone may load none until it is
   played, so the wait has an end. */
let arriving = null, arrived = () => {};
export const videoLoading = ()=>loading && (state.videoBg || arriving.asked) ? arriving.done : null;
function expect(asked){
  arrived();
  arriving = {asked, done:new Promise(resolve=>{ arrived=resolve; setTimeout(resolve,8000); })};
}

// `take` runs once there is a frame to show; `quiet` leaves the status alone, for
// putting back the clip that one the user picked has pushed out.
export function loadVideo(file, take, quiet){
  if(!file) return;
  if(loading) URL.revokeObjectURL(loading);      // superseded before it loaded
  const next = loading = URL.createObjectURL(file);
  expect(!!take);
  shows(false);

  video.onloadeddata = () => {
    if(url) URL.revokeObjectURL(url);
    url = next;
    loading = null;
    // Too late for a take that didn't wait any longer: it goes on without.
    whenFree(()=>{
      if(url!==next || loading) return;
      shows(true);
      take?.();
    },{asked:!!take || quiet});
    arrived();
    video.playbackRate = state.vidRate;
    syncToAudio();
    if(!quiet) statusFn(`${video.videoWidth}×${video.videoHeight} · ${fmt(video.duration)}`);
  };
  video.onerror = () => {
    held = null;
    URL.revokeObjectURL(next);
    if(loading === next) loading = null;
    arrived();
    statusFn(`Couldn't decode "${file.name}" — try MP4 (H.264) or WebM`, true);
    // The element has lost the video it showed before.
    if(video.sourceFile && video.sourceFile !== file) loadVideo(video.sourceFile, null, true);
  };
  video.src = next;
  video.load();
  held = null;                                   // it was of the video before
}

function fmt(s){
  if(!isFinite(s)) return '?';
  s = Math.max(0, Math.floor(s));
  return `${Math.floor(s/60)}:${String(s%60).padStart(2,'0')}`;
}

// Puts a video the project already had in place, or none. Whether it shows is
// up to state.videoBg, which stays as it is.
export function restoreVideo(file){
  if(!file) return clearVideo();
  video.sourceFile = file;                       // saved with the project from now on
  loadVideo(file);
}

function clearVideo(){
  video.sourceFile=null;
  video.onloadeddata = video.onerror = null;
  if(loading){ URL.revokeObjectURL(loading); loading = null; }
  arrived();
  shows(false);
  video.pause();
  video.removeAttribute('src');
  video.load();
  held = null;
  if(url){ URL.revokeObjectURL(url); url = null; }
  statusFn('');
}

export function setVideoRate(r){
  state.vidRate = r;
  if(video.src) video.playbackRate = r;
}

/* Mirrors the audio's position onto the video. Modulo its own duration, since
   a 6-second loop behind a 3-minute song has wrapped many times over.
   A seek cancels the one under way, and a drag along the timeline asks faster
   than they land. So the next waits for the last, though not for good: one may
   never land. A recording begins as soon as the audio is at its start, so that
   seek of the video doesn't wait. */
let again = false, since = 0;      // the audio moved on meanwhile, and when it first did
let start = null;                  // of the recording that is about to begin
function syncToAudio(){
  // An export seeks what it shows. The seek that puts that back comes here.
  if(clock.offline && state.videoBg && state.videoShown){ again = true; return; }
  if(!video.src || !isFinite(video.duration) || video.duration <= 0) return;
  // A seek before there is data gets stuck on iPhone (see audio.js), and
  // onloadeddata comes back here. A seek under way lowers readyState too.
  if(video.readyState < 2 && !video.seeking) return;
  const t = (audio.currentTime || 0) % video.duration;
  // While it seeks, currentTime is where it is heading.
  const off = Math.abs(video.currentTime - t) > 0.35;
  if(!again) since = performance.now();
  again = off && video.seeking && performance.now()-since < 3000 &&
    !(start !== null && Math.abs(audio.currentTime-start) <= 0.01);
  if(off && !again){ holdFrame(); video.currentTime = t; }
  if(state.videoBg && !audio.paused) video.play().catch(()=>{});
}

export function initVideoBg(){
  audio.addEventListener('play', ()=>{ if(state.videoBg) video.play().catch(()=>{}); });
  audio.addEventListener('pause', ()=>video.pause());
  // Seeking is where drift would otherwise show, and it's also how a recording
  // starts — so this is what makes two takes of the same range identical.
  audio.addEventListener('seeked', syncToAudio);
  // Firefox may finish few of the audio's seeks during a drag.
  audio.addEventListener('seeking', syncToAudio);
  video.addEventListener('seeked', ()=>{ if(again && !clock.offline){ again = false; syncToAudio(); } });
  document.addEventListener('vb:recording', ()=>{      // told of its end too
    start = isExporting() ? recWindow().from : null;
    if(video.seeking) syncToAudio();
  });
  audio.addEventListener('emptied', ()=>video.pause());
}
