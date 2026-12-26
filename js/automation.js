// Loaded only by the loopback pipeline server, in place of main.js.
import {planarFrame} from './export/video-frame.js';
import { state } from './core/state.js';
import { THEMES, DEPTH_MODES } from './core/config.js';
import {prepareDirector} from './audio/director.js';
import { audio, loadFile } from './audio/audio.js';
import { applySettings, validateSettings, currentPrefs, directorSchema } from './core/prefs.js';
import { refreshArt } from './render/assets.js';
import { buildSpokeColors, startRenderLoop, resetRenderState } from './render/render.js';
import { ingestLyricsText, lyr, estimateWordTimes, snapWordsToOnsets,
  wordsFullyTimed, outOfOrderRows } from './lyrics/lyrics.js';
import { getOnsets } from './audio/onsets.js';
import { initRecorder, startRecording } from './export/recorder.js';
import { beginOffline } from './export/offline.js';

const defaultPrefs=structuredClone(currentPrefs());
function settings(patch,{replace=false}={}){
  // A candidate is a complete look relative to a fresh page. Partial calls
  // remain available to tools/tests, but must not contaminate the next review.
  validateSettings(patch);
  // The pipeline's checks, encoder and review pages are for vertical video.
  if('format' in patch) throw new TypeError('The pipeline renders vertical video only');
  if(replace) applySettings(structuredClone(defaultPrefs));
  applySettings(patch);
  THEMES.custom.bg=state.customBgColor;
  THEMES.custom.accents=[...state.customAccents];
  buildSpokeColors();
}

async function seek(time){
  if(Math.abs(audio.currentTime-time)<0.005) return;
  await new Promise((resolve,reject)=>{
    const timer=setTimeout(()=>{ cleanup(); reject(new Error('Audio seek timed out')); },10000);
    const cleanup=()=>{ clearTimeout(timer); audio.removeEventListener('seeked',done); };
    const done=()=>{ cleanup(); resolve(); };
    audio.addEventListener('seeked',done,{once:true});
    audio.currentTime=time;
  });
}

function download(blob,name){
  const url=URL.createObjectURL(blob);
  const a=document.createElement('a');
  a.href=url; a.download=name;
  document.body.appendChild(a); a.click(); a.remove();
  setTimeout(()=>URL.revokeObjectURL(url),60000);
}

// Through a VideoFrame, like the encoder, and deliberately not getImageData():
// after a few of those Chromium moves a GPU canvas to the CPU, whose
// antialiasing differs, so hashing would change the very pixels being hashed.
async function hashCanvas(canvas){
  const frame=new VideoFrame(canvas,{timestamp:0});
  let data;
  try{
    data=new Uint8Array(frame.allocationSize());
    await frame.copyTo(data);
  }finally{ frame.close(); }
  const digest=await crypto.subtle.digest('SHA-1',data);
  return Array.from(new Uint8Array(digest),b=>b.toString(16).padStart(2,'0')).join('');
}

// Raw Annex B H.264: no container, ffmpeg adds that along with the audio.
async function createEncoder(fps,chunks){
  if(typeof VideoEncoder==='undefined') throw new Error('This browser has no WebCodecs VideoEncoder');
  const config={codec:fps>30?'avc1.64002A':'avc1.640028', width:1080, height:1920,
    bitrate:12e6, framerate:fps, avc:{format:'annexb'}};
  if(!(await VideoEncoder.isConfigSupported(config)).supported)
    throw new Error(`H.264 encoding (${config.codec}, 1080x1920, ${fps} fps) is not supported ` +
      'by this browser; use another browser channel or --render realtime');
  let failure=null;
  const encoder=new VideoEncoder({
    output:chunk=>{ const bytes=new Uint8Array(chunk.byteLength); chunk.copyTo(bytes); chunks.push(bytes); },
    error:error=>{ failure=error; }
  });
  encoder.configure(config);
  return {encoder, check(){ if(failure) throw new Error('Video encoding failed: '+failure.message); }};
}

// Resolves when the encoder has taken something off its queue.
function drained(encoder){
  return new Promise((resolve,reject)=>{
    const done=()=>{ clearTimeout(timer); resolve(); };
    const timer=setTimeout(()=>{
      encoder.removeEventListener('dequeue',done);
      reject(new Error('Video encoder stalled'));
    },30000);
    encoder.addEventListener('dequeue',done,{once:true});
  });
}

// `warmup` seconds before `from` are drawn but neither encoded nor hashed.
async function renderOffline({from=0,to=audio.duration,fps=30,seed=1,warmup=0,encode=true,
    hashFrames=false}={}){
  if(!(fps>0 && fps<=60)) throw new Error('fps must be in 1..60');
  const total=Math.round((to-from)*fps);
  if(!(from>=0 && total>0)) throw new Error('Render range must have positive duration');
  const canvas=document.getElementById('cv');
  const chunks=[], hashes=[];
  const started=performance.now();
  const video=encode?await createEncoder(fps,chunks):null;
  let session;
  try{
    session=await beginOffline({from,fps,seed,warmup});
    for(let i=-session.warmFrames;i<0;i++) await session.frame(i);
    for(let i=0;i<total;i++){
      await session.frame(i);
      if(hashFrames) hashes.push(await hashCanvas(canvas));
      if(!video) continue;
      video.check();
      const frame=planarFrame(canvas,Math.round(i*1e6/fps),Math.round(1e6/fps));
      try{ video.encoder.encode(frame,{keyFrame:i%Math.round(fps*2)===0}); }
      finally{ frame.close(); }
      while(video.encoder.encodeQueueSize>4) await drained(video.encoder);
    }
    if(video){
      await video.encoder.flush();
      video.check();
      download(new Blob(chunks,{type:'video/h264'}),'offline.h264');
    }
  }finally{
    session?.end();
    if(video && video.encoder.state!=='closed') video.encoder.close();
  }
  const stats={frames:total, fps, warmupFrames:session.warmFrames, font:session.font,
    wallSeconds:(performance.now()-started)/1000,
    bytes:chunks.reduce((n,c)=>n+c.length,0)};
  console.log(`Offline render: ${total} frames in ${stats.wallSeconds.toFixed(1)} s`);
  if(hashFrames) stats.hashes=hashes;
  return stats;
}

window.pipeline={
  renderOffline,
  schema:directorSchema,
  async load({song,name,lyrics,cover,title,artist,instrumental=false}){
    const response=await fetch(song);
    if(!response.ok) throw new Error('Cannot load audio');
    const file=new File([await response.blob()],name||song.split('/').pop());
    const ready=new Promise((resolve,reject)=>{
      audio.addEventListener('loadedmetadata',resolve,{once:true});
      audio.addEventListener('error',()=>reject(new Error('Audio decode failed')),{once:true});
    });
    let artDone;
    const artReady=new Promise(resolve=>{ artDone=resolve; });
    audio.addEventListener('vb:artdone',artDone,{once:true});
    const tags=new Promise(resolve=>audio.addEventListener('vb:tagsdone',e=>resolve(e.detail),{once:true}));
    loadFile(file,{autoplay:false});
    await ready;
    // Wait for ID3 fallback before accepting explicit metadata and art.
    const metadata=await tags;
    if(metadata?.coverPending){
      let timer;
      await Promise.race([artReady,new Promise(resolve=>{timer=setTimeout(resolve,5000);})]);
      clearTimeout(timer);
    }
    audio.removeEventListener('vb:artdone',artDone);
    if(title) state.title=title;
    if(artist) state.artist=artist;
    if(cover){
      const img=new Image(); img.src=cover; await img.decode();
      state.customArt=img; state.useCustomArt=true; refreshArt();
    }
    if(lyrics) ingestLyricsText(await (await fetch(lyrics)).text(),'pipeline');
    const lines=lyr.lines.filter(l=>l.text.trim());
    const synced=lyr.loaded && !lyr.plain && lines.length>0 &&
      lines.every(l=>Number.isFinite(l.time) && l.time>=0 && l.time<audio.duration) &&
      outOfOrderRows().size===0;
    const stats={};
    if(synced){ estimateWordTimes(); snapWordsToOnsets(await getOnsets(file),stats); }
    state.lyrics=!instrumental;
    let coverData=null;
    if(state.art){
      const canvas=document.createElement('canvas');
      const scale=Math.min(1,1024/Math.max(state.art.width,state.art.height));
      canvas.width=Math.max(1,Math.round(state.art.width*scale));
      canvas.height=Math.max(1,Math.round(state.art.height*scale));
      canvas.getContext('2d').drawImage(state.art,0,0,canvas.width,canvas.height);
      coverData=canvas.toDataURL('image/jpeg',0.9);
    }
    return {duration:audio.duration,title:state.title,artist:state.artist,
      lyrics:lines.map(l=>({time:l.time,text:l.text})),synced,
      fullyTimedLines:lines.filter(wordsFullyTimed).length,onsets:stats,
      cover:coverData};
  },
  settings,
  async preview(time,warmup=state.mode==='wave'?9:1.5){
    if(!Number.isFinite(time) || time<0 || time>=audio.duration ||
       !Number.isFinite(warmup) || warmup<0) throw new Error('Invalid preview time or warmup');
    audio.pause();
    if(DEPTH_MODES.includes(state.mode)) await prepareDirector(state.audioFile);
    await seek(Math.max(0,time-warmup));
    // Neither trails nor particles from another candidate belong to this still.
    resetRenderState();
    await audio.play();
    await new Promise((resolve,reject)=>{
      const timer=setTimeout(()=>{
        clearInterval(poll); audio.pause(); reject(new Error('Preview timed out'));
      },(Math.min(warmup,time)+5)*1000);
      const poll=setInterval(()=>{
        if(audio.currentTime>=time || audio.ended){ clearInterval(poll); clearTimeout(timer); resolve(); }
      },10);
    });
    audio.pause();
    // The loop skips some frames of a fast display.
    await new Promise(resolve=>setTimeout(()=>requestAnimationFrame(()=>requestAnimationFrame(resolve)),50));
    return audio.currentTime;
  },
  async record({from=0,to=audio.duration,fps=30}){
    if(DEPTH_MODES.includes(state.mode)) await prepareDirector(state.audioFile);
    state.recRange=true; state.recFrom=from; state.recTo=to;
    startRecording(fps);
  },
};
initRecorder();
startRenderLoop();
