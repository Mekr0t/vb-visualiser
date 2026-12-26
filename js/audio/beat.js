import { state } from '../core/state.js';
import { graph } from './audio.js';
import { mediaPaused, beatAnalyser } from '../core/clock.js';

/*
  Spectral flux onset detection:
  - dedicated analyser with smoothing 0 (the visual analyser is
    smoothed for pretty motion, which flattens transients)
  - flux = sum of positive spectral differences in the low/mid
    bins (~43–1030 Hz at fft 1024 / 44.1 kHz) between frames
  - fires when flux exceeds an adaptive threshold based on the
    rolling average, with a 200 ms refractory period
  - returns "strength" (how far above threshold, 0–1) on a beat,
    or -1 otherwise; the render loop uses strength to drive
    particles, shake amplitude and flash intensity
*/

/* Per-frame dynamics shared with the render loop and particles.

   `step` is how many 60 fps frames this frame actually covers, set by the
   render loop before anything reads it. Every motion constant in the app was
   tuned against a 60 fps frame, so scaling by it keeps those numbers meaning
   what they say instead of rewriting them all in per-second units — and stops
   the visuals running at double speed on a 120 Hz display and in slow motion
   on a machine that drops frames. The scrolling waveform already worked this
   way, on its own clock; this is the same rule for everything else. */
export const dyn = {
  flash:0, pulse:0, loudness:0, shakeAmp:0, rotA:0, step:1
};

// Exponential decay per 60 fps step. At 120 Hz each frame decays half as much,
// so the flash lasts the same wall-clock time either way.
function decay(){
  dyn.flash *= Math.pow(0.92, dyn.step);
  dyn.pulse *= Math.pow(0.94, dyn.step);
}

const fluxHist=[];
const prevBass=new Float32Array(24);
let lastBeat=0;
let armed=false;   // false = the reference spectrum is stale and must be reseeded

// Back to the state of a freshly loaded page. lastBeat goes far into the past
// so an offline take, whose clock starts at 0, can fire on its first beat.
export function resetBeat(){
  Object.assign(dyn,{flash:0, pulse:0, loudness:0, shakeAmp:0, rotA:0, step:1});
  fluxHist.length=0;
  prevBass.fill(0);
  lastBeat=-1e9;
  armed=false;
}

export function detectBeat(now){
  const an=beatAnalyser();
  if(!an || mediaPaused()){
    decay();
    armed=false;
    return -1;
  }
  an.getByteFrequencyData(graph.beatFreq);

  // First frame after a pause/seek: the previous spectrum belongs to a
  // different moment in the track, so differencing against it would read as
  // one enormous transient. Reseed and skip a frame instead.
  if(!armed){
    prevBass.set(graph.beatFreq.subarray(0,24));
    fluxHist.length=0;
    armed=true;
    decay();
    return -1;
  }

  let flux=0, loud=0;
  for(let i=1;i<24;i++){
    const v=graph.beatFreq[i];
    const d=v-prevBass[i];
    if(d>0) flux+=d;
    prevBass[i]=v;
    loud+=v;
  }
  dyn.loudness = loud/(23*255);

  fluxHist.push(flux);
  if(fluxHist.length>90) fluxHist.shift();
  let mean=0;
  for(const f of fluxHist) mean+=f;
  mean/=fluxHist.length;

  // slider: 0% → strict (k=2.8), 100% → eager (k=1.1)
  const k = 2.8 - (state.sensV/100)*1.7;
  const thr = mean*k + 8;

  let strength=-1;
  if(flux>thr && flux>20 && now-lastBeat>200){
    lastBeat=now;
    strength=Math.min(1,(flux-thr)/Math.max(thr,1));
    dyn.flash=Math.min(1,0.8+strength*0.5);
    dyn.pulse=dyn.flash;
  }
  decay();
  return strength;
}
