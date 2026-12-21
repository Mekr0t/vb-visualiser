/*
  Offline (faster or slower than real time, never tied to it) frame stepping.

  Nothing plays: the track is decoded up front, the two AnalyserNodes are
  emulated over those samples, and the caller asks for frame i. See clock.js
  for what the renderer reads while this is active.
*/
import { LYRIC_FONTS } from './config.js';
import { state } from './state.js';
import { audio, graph, ensureAudioGraph } from './audio.js';
import { clock, mulberry32 } from './clock.js';
import { renderFrame, resetRenderState, startRenderLoop, stopRenderLoop } from './render.js';
import { video, videoReady } from './videobg.js';

/* ---------------- analyser emulation ---------------- */

// In-place iterative radix-2 FFT; re.length must be a power of two.
export function fft(re,im){
  const n=re.length;
  for(let i=1,j=0;i<n;i++){
    let bit=n>>1;
    for(;j&bit;bit>>=1) j^=bit;
    j^=bit;
    if(i<j){
      let t=re[i]; re[i]=re[j]; re[j]=t;
      t=im[i]; im[i]=im[j]; im[j]=t;
    }
  }
  for(let len=2;len<=n;len<<=1){
    const ang=-2*Math.PI/len, wr=Math.cos(ang), wi=Math.sin(ang);
    for(let i=0;i<n;i+=len){
      let cr=1, ci=0;
      for(let k=i;k<i+len/2;k++){
        const m=k+len/2;
        const xr=re[m]*cr-im[m]*ci, xi=re[m]*ci+im[m]*cr;
        re[m]=re[k]-xr; im[m]=im[k]-xi;
        re[k]+=xr; im[k]+=xi;
        const next=cr*wr-ci*wi;
        ci=cr*wi+ci*wr; cr=next;
      }
    }
  }
}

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
  return {samples:mono, rate:buffer.sampleRate};
}

/* ---------------- session ---------------- */

// A web font arriving halfway through a take would change the text mid-video,
// and between two takes would make them differ.
async function loadFonts(){
  const lyric=LYRIC_FONTS[state.lyrFont]||LYRIC_FONTS.grotesk;
  const wanted=[
    '500 32px "Space Grotesk"', '700 46px "Space Grotesk"',
    `${lyric.active} 54px ${lyric.stack}`, `${lyric.ghost} 34px ${lyric.stack}`
  ];
  let timer;
  await Promise.race([
    Promise.allSettled(wanted.map(f=>document.fonts.load(f))).then(()=>document.fonts.ready),
    new Promise(resolve=>{ timer=setTimeout(resolve,8000); })
  ]);
  clearTimeout(timer);
}

function seekVideo(t){
  if(Math.abs(video.currentTime-t)<1e-4 && !video.seeking) return;
  return new Promise((resolve,reject)=>{
    const done=()=>{ clearTimeout(timer); resolve(); };
    const timer=setTimeout(()=>{
      video.removeEventListener('seeked',done);
      reject(new Error('Video background seek timed out'));
    },10000);
    video.addEventListener('seeked',done,{once:true});
    video.currentTime=t;
  });
}

let busy=false;

/* Puts the renderer into offline mode. Returns {frame(i), end()}; frame(i)
   draws the canvas for track time from + i/fps. end() must always be called. */
export async function beginOffline({from=0, fps=30, seed=1}={}){
  if(busy) throw new Error('An offline render is already running');
  if(!state.hasTrack || !state.audioFile) throw new Error('Load a track first');
  busy=true;
  let audioData;
  try{
    ensureAudioGraph();
    audioData=await decodeMono(state.audioFile);
    await loadFonts();
  }catch(error){ busy=false; throw error; }

  const wasRunning=stopRenderLoop();
  audio.pause();
  if(state.videoBg) video.pause();

  Object.assign(clock,{offline:true, media:from, wall:0, step:60/fps,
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
    async frame(i){
      clock.media=from+i/fps;
      clock.wall=i*1000/fps;
      if(videoReady() && video.duration>0){
        // Where a live take would be: seeked to the in point, then playing at
        // the chosen rate. At rate 1 this is media time mod duration.
        await seekVideo((from+(clock.media-from)*state.vidRate)%video.duration);
      }
      renderFrame(clock.wall);
    },
    end(){
      clock.offline=false;
      clock.analyser=clock.beatAnalyser=clock.random=null;
      resetRenderState();      // no virtual timestamps left behind for live
      busy=false;
      if(wasRunning) startRenderLoop();
    }
  };
}
