/*
  Offline (faster or slower than real time, never tied to it) frame stepping.

  Nothing plays: the track is decoded up front, the two AnalyserNodes are
  emulated over those samples, and the caller asks for frame i. See clock.js
  for what the renderer reads while this is active.
*/
import { LYRIC_FONTS } from '../core/config.js';
import {hold} from '../core/take.js';
import {trackCuts,cutStyle} from '../edit/looks.js';
import {prepareTake,orAborted} from '../edit/prepare.js';
import { state } from '../core/state.js';
import { audio, graph, ensureAudioGraph } from '../audio/audio.js';
import { clock, mulberry32 } from '../core/clock.js';
import { renderFrame, resetRenderState, startRenderLoop, stopRenderLoop } from '../render/render.js';
import { video, videoReady, holdFrame } from '../render/videobg.js';
import { lyr } from '../lyrics/lyrics.js';
import { fft } from '../audio/fft.js';

export { fft };

/* ---------------- analyser emulation ---------------- */

/* The parts of AnalyserNode the renderer uses, following the Web Audio spec's
   processing steps (Blackman window, magnitude / fftSize, smoothing, dB, byte
   scaling). `time` returns the position in seconds; the window is the fftSize
   samples ending there.

   Like the real node, asking twice about the same instant returns the same
   data rather than smoothing a second time. */
export function createAnalyser(samples, rate,
    {fftSize, smoothing=0, minDb=-100, maxDb=-30}, time=()=>clock.media){
  const bins=fftSize/2;
  const win=new Float64Array(fftSize);
  for(let i=0;i<fftSize;i++){
    const a=2*Math.PI*i/fftSize;
    win[i]=0.42-0.5*Math.cos(a)+0.08*Math.cos(2*a);
  }
  const re=new Float64Array(fftSize), im=new Float64Array(fftSize);
  const smoothed=new Float64Array(bins), bytes=new Uint8Array(bins);
  let last=null;
  const first=()=>Math.round(time()*rate)-fftSize;
  const sample=i=>(i>=0 && i<samples.length) ? samples[i] : 0;
  return {
    fftSize, frequencyBinCount:bins,
    reset(){ smoothed.fill(0); last=null; },
    getByteFrequencyData(out){
      const start=first();
      if(start!==last){
        last=start;
        for(let i=0;i<fftSize;i++){ re[i]=sample(start+i)*win[i]; im[i]=0; }
        fft(re,im);
        for(let k=0;k<bins;k++){
          const mag=Math.hypot(re[k],im[k])/fftSize;
          smoothed[k]=smoothing*smoothed[k]+(1-smoothing)*mag;
          const db=20*Math.log10(smoothed[k]);       // -Infinity for silence
          bytes[k]=Math.max(0,Math.min(255, Math.floor(255*(db-minDb)/(maxDb-minDb))));
        }
      }
      out.set(bytes.subarray(0,out.length));
    },
    getByteTimeDomainData(out){
      const start=first();
      for(let i=0;i<out.length && i<fftSize;i++)
        out[i]=Math.max(0,Math.min(255, Math.floor(128*(1+sample(start+i)))));
    }
  };
}

// Decoded on the live context, so the sample rate (and therefore which
// frequency lands in which bin) matches what the live analysers see.
async function decodeMono(file){
  const buffer=await graph.actx.decodeAudioData(await file.arrayBuffer());
  const mono=new Float32Array(buffer.length);
  for(let c=0;c<buffer.numberOfChannels;c++){
    const data=buffer.getChannelData(c);
    for(let i=0;i<mono.length;i++) mono[i]+=data[i]/buffer.numberOfChannels;
  }
  return {samples:mono, rate:buffer.sampleRate, buffer};
}

/* ---------------- session ---------------- */

// Every character the take can draw, in both cases, without repeats. A web font
// is split by unicode range, and only the files the text needs get loaded.
function takeText(){
  const text=[...lyr.lines.map(l=>l.text), state.title, state.artist, state.wmText].join(' ');
  return Array.from(new Set(text+text.toUpperCase()+text.toLowerCase()+' 0123456789:\u2026')).join('');
}

// A web font arriving halfway through a take would change the text mid-video,
// and between two takes would make them differ. Returns whether the lyric font
// and Space Grotesk (card, watermark) are really there, as {family, loaded,
// missing}: family is the lyric font, a missing one is drawn in a fallback face.
async function loadFonts(){
  const lyric=LYRIC_FONTS[state.lyrFont]||LYRIC_FONTS.grotesk;
  const text=takeText();
  const styled=[`${lyric.active} 54px ${lyric.stack}`, `${lyric.ghost} 34px ${lyric.stack}`];
  const ui=['500 32px "Space Grotesk"', '700 46px "Space Grotesk"'];
  const wanted=[...ui, ...styled];
  for(const style of new Set(trackCuts(state.audioFile).map(cutStyle))){
    const face=LYRIC_FONTS[style.lyrFont];
    wanted.push(`${face.active} 54px ${face.stack}`, `${face.ghost} 34px ${face.stack}`);
    if(style.lyrAnim==='editorial') wanted.push('400 120px "Anton"');
  }
  if(state.lyrAnim==='editorial') wanted.push('400 120px "Anton"');
  let timer;
  await Promise.race([
    Promise.allSettled(wanted.map(f=>document.fonts.load(f,text))).then(()=>document.fonts.ready),
    new Promise(resolve=>{ timer=setTimeout(resolve,8000); })
  ]);
  clearTimeout(timer);
  const quoted=lyric.stack.match(/^"([^"]+)"/);
  const family=quoted ? quoted[1] : 'system-ui';
  // check() alone is true for a family nobody declared.
  const there=(name,fonts)=>
    [...document.fonts].some(f=>f.family.replace(/["']/g,'')===name && f.status==='loaded')
    && fonts.every(f=>document.fonts.check(f,text));
  const missing=new Set();
  if(quoted && !there(family,styled)) missing.add(family);
  if(!there('Space Grotesk',ui)) missing.add('Space Grotesk');
  return {family, loaded:!missing.size, missing:[...missing]};
}

// Also while it seeks, as after a drag along the timeline: it has no frame then.
const videoThere=()=>videoReady() || !!(state.videoBg && state.videoShown && video.seeking);

function seekVideo(t){
  if(Math.abs(video.currentTime-t)<1e-4 && !video.seeking) return;
  return new Promise((resolve,reject)=>{
    const done=()=>{
      if(video.seeking) return;      // that was the seek before this one
      clearTimeout(timer);
      video.removeEventListener('seeked',done);
      resolve();
    };
    const timer=setTimeout(()=>{
      video.removeEventListener('seeked',done);
      reject(new Error('Video background seek timed out'));
    },10000);
    video.addEventListener('seeked',done);
    video.currentTime=t;
  });
}

let busy=false;

/* Puts the renderer into offline mode. Returns {frame(i), end(), warmFrames,
   font}; frame(i) draws the canvas for track time from + i/fps. end() must
   always be called.

   `warmup` seconds (as far as the track start allows) lead up to `from`, so
   history such as the scrolling waveform and trails is not empty there. The
   caller draws them as frame(-warmFrames) .. frame(-1), in order.

   An aborted `signal` ends the preparations. What the frames are drawn from is
   ready by then and stays as it is until end(), see take.js. */
export async function beginOffline({from=0, fps=30, seed=1, warmup=0, signal}={}){
  if(busy) throw new Error('An offline render is already running');
  if(!state.hasTrack || !state.audioFile) throw new Error('Load a track first');
  if(!(warmup>=0)) throw new Error('warmup must be zero or more seconds');
  const warmFrames=Math.floor(Math.min(warmup,from)*fps+1e-6);
  busy=true;
  let audioData, font, release;
  try{
    ensureAudioGraph();
    await prepareTake({signal});
    signal?.throwIfAborted();
    release=hold('export');
    audioData=await orAborted(decodeMono(state.audioFile),signal);
    font=await orAborted(loadFonts(),signal);
  }catch(error){ busy=false; release?.(); throw error; }

  const wasRunning=stopRenderLoop();
  const backgroundTime=videoThere()?video.currentTime:null;
  audio.pause();
  if(state.videoBg) video.pause();

  Object.assign(clock,{offline:true, media:from-warmFrames/fps, wall:0, step:60/fps,
    random:mulberry32(seed)});
  const config=node=>({fftSize:node.fftSize,
    minDb:node.minDecibels, maxDb:node.maxDecibels});
  // The live visuals smooth once per 60 Hz frame. Raising the constant to the
  // number of those frames each output frame covers keeps the same decay in
  // seconds at any export frame rate.
  clock.analyser=createAnalyser(audioData.samples, audioData.rate,
    {...config(graph.analyser),
     smoothing:Math.pow(graph.analyser.smoothingTimeConstant, clock.step)});
  clock.beatAnalyser=createAnalyser(audioData.samples, audioData.rate,
    {...config(graph.beatAnalyser), smoothing:graph.beatAnalyser.smoothingTimeConstant});
  resetRenderState();

  return {
    warmFrames, font, audioBuffer:audioData.buffer,
    async frame(i){
      clock.media=from+i/fps;
      clock.wall=(i+warmFrames)*1000/fps;
      if(videoThere() && video.duration>0){
        // Where a live take would be: seeked to the in point, then playing at
        // the chosen rate. At rate 1 this is media time mod duration.
        const at=(from+(clock.media-from)*state.vidRate)%video.duration;
        await seekVideo(at<0 ? at+video.duration : at);
      }
      renderFrame(clock.wall);
    },
    end(){
      if(backgroundTime!==null && videoThere()){ holdFrame(); video.currentTime=backgroundTime; }
      clock.offline=false;
      clock.analyser=clock.beatAnalyser=clock.random=null;
      resetRenderState();      // no virtual timestamps left behind for live
      busy=false;
      release();
      if(wasRunning) startRenderLoop();
    }
  };
}
