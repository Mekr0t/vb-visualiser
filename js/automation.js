// Loaded only by the loopback pipeline server, in place of main.js.
import { state } from './state.js';
import { THEMES } from './config.js';
import { audio, loadFile } from './audio.js';
import { applySettings, directorSchema } from './prefs.js';
import { refreshArt } from './assets.js';
import { buildSpokeColors, startRenderLoop } from './render.js';
import { ingestLyricsText, lyr, estimateWordTimes, snapWordsToOnsets,
  wordsFullyTimed, outOfOrderRows } from './lyrics.js';
import { getOnsets } from './onsets.js';
import { initRecorder, startRecording } from './recorder.js';

function settings(patch){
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

window.pipeline={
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
  async preview(time,warmup=1.5){
    audio.pause();
    await seek(Math.max(0,time-warmup));
    await audio.play();
    await new Promise((resolve,reject)=>{
      const timer=setTimeout(()=>{ clearInterval(poll); reject(new Error('Preview timed out')); },10000);
      const poll=setInterval(()=>{
        if(audio.currentTime>=time || audio.ended){ clearInterval(poll); clearTimeout(timer); resolve(); }
      },10);
    });
    audio.pause();
    await new Promise(resolve=>requestAnimationFrame(()=>requestAnimationFrame(resolve)));
    return audio.currentTime;
  },
  record({from=0,to=audio.duration,fps=30}){
    state.recRange=true; state.recFrom=from; state.recTo=to;
    startRecording(fps);
  },
};
initRecorder();
startRenderLoop();
