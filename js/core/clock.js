/*
  Where the render path gets its time, randomness and audio analysis.

  Live (the normal app) every helper is a straight pass-through to the thing it
  replaces: the <audio> element, performance.now(), Math.random() and the Web
  Audio analysers. Offline rendering (offline.js) flips `clock.offline` and
  supplies virtual values instead, so a frame depends only on the track, the
  settings, the frame number and the seed.

  Only what the frame loop reads goes through here. UI code that reads
  audio.currentTime to react to the user keeps reading the element.
*/
import { audio, graph } from '../audio/audio.js';

export const clock = {
  offline:false,
  media:0,             // virtual track position, seconds
  wall:0,              // virtual frame timestamp, ms
  step:1,              // 60 fps frames per rendered frame, see dyn.step
  random:null,         // seeded generator
  analyser:null,       // emulated stand-ins for graph.analyser / beatAnalyser
  beatAnalyser:null
};

export const mediaTime    = () => clock.offline ? clock.media : audio.currentTime;
export const mediaPaused  = () => clock.offline ? false : audio.paused;
export const wallMs       = () => clock.offline ? clock.wall : performance.now();
export const rand         = () => clock.offline ? clock.random() : Math.random();
export const analyser     = () => clock.offline ? clock.analyser : graph.analyser;
export const beatAnalyser = () => clock.offline ? clock.beatAnalyser : graph.beatAnalyser;

// Small, fast, and good enough for sparks and film grain.
export function mulberry32(seed){
  let a=seed>>>0;
  return ()=>{
    a=(a+0x6D2B79F5)>>>0;
    let t=a;
    t=Math.imul(t^(t>>>15), t|1);
    t^=t+Math.imul(t^(t>>>7), t|61);
    return ((t^(t>>>14))>>>0)/4294967296;
  };
}
