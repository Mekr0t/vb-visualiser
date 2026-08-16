import { state } from './state.js';
import { $, isAudioFile } from './utils.js';
import { refreshArt } from './assets.js';

export const audio = new Audio();

// Populated by ensureAudioGraph(); imported wherever analyser data is read.
export const graph = {
  actx:null,
  src:null,                                      // MediaElementSource — also the recorder's tap point
  analyser:null, freqData:null, timeData:null,   // smoothed → pretty visuals
  beatAnalyser:null, beatFreq:null,              // unsmoothed → sharp transients
  streamDest:null                                // lazily created by the recorder
};

export function ensureAudioGraph(){
  if(graph.actx) return;
  const actx = new (window.AudioContext||window.webkitAudioContext)();
  const src = actx.createMediaElementSource(audio);

  const analyser = actx.createAnalyser();
  analyser.fftSize = 2048;
  analyser.smoothingTimeConstant = 0.82;
  src.connect(analyser);
  analyser.connect(actx.destination);

  const beatAnalyser = actx.createAnalyser();
  beatAnalyser.fftSize = 1024;
  beatAnalyser.smoothingTimeConstant = 0;
  src.connect(beatAnalyser);

  graph.actx = actx;
  graph.src = src;
  graph.analyser = analyser;
  graph.freqData = new Uint8Array(analyser.frequencyBinCount);
  graph.timeData = new Uint8Array(analyser.fftSize);
  graph.beatAnalyser = beatAnalyser;
  graph.beatFreq = new Uint8Array(beatAnalyser.frequencyBinCount);
}

export function setStatus(msg,warn){
  const el=$('status');
  el.textContent=msg||'';
  el.classList.toggle('warn',!!warn);
}

// Optional ID3 reader (title / artist / cover art). App works fine without it.
let tagsReady=false;
(function(){
  const s=document.createElement('script');
  s.src='https://cdnjs.cloudflare.com/ajax/libs/jsmediatags/3.9.5/jsmediatags.min.js';
  s.onload=()=>{tagsReady=true;};
  s.onerror=()=>{tagsReady=false;};
  document.head.appendChild(s);
})();

let currentURL=null;
// Bumped per load so a slow tag read from an abandoned track can't overwrite
// the metadata (or the cover art) of the one that replaced it.
let loadToken=0;

// Loads an audio file into the player. Metadata-dependent follow-ups
// (e.g. the LRCLIB auto-fetch) are wired up in main.js via events,
// so this module stays lyrics-agnostic. Fires 'vb:tagsdone' on the audio
// element once title/artist have settled — from the ID3 tags if they read in
// time, otherwise from the filename fallback.
export function loadFile(file){
  if(!isAudioFile(file)) return;
  const token = ++loadToken;
  if(currentURL) URL.revokeObjectURL(currentURL);
  currentURL = URL.createObjectURL(file);
  audio.src = currentURL;
  state.hasTrack = true;
  state.fileName = file.name;
  state.audioFile = file;   // kept for offline analysis (onset detection)
  state.tagArt = null;
  refreshArt();

  // Fallback metadata from filename: "Artist - Title.mp3"
  const base = file.name.replace(/\.[^.]+$/,'');
  const parts = base.split(' - ');
  state.title  = parts.length>1 ? parts.slice(1).join(' - ') : base;
  state.artist = parts.length>1 ? parts[0] : 'Unknown artist';
  syncMetaInputs();

  $('filename').style.display='block';
  $('filename').textContent = file.name;

  let settled=false;
  const tagsDone=()=>{
    if(settled) return;
    settled=true;
    if(token===loadToken) audio.dispatchEvent(new Event('vb:tagsdone'));
  };

  if(tagsReady && window.jsmediatags){
    // A big file (or a wedged read) must not stall the follow-ups forever.
    setTimeout(tagsDone, 2500);
    window.jsmediatags.read(file,{
      onSuccess(tag){
        if(token!==loadToken) return;   // a newer track already took over
        const t=tag.tags;
        if(t.title)  state.title  = t.title;
        if(t.artist) state.artist = t.artist;
        syncMetaInputs();
        tagsDone();                     // art decodes separately; don't wait on it
        if(t.picture){
          const bytes = new Uint8Array(t.picture.data);
          const blob = new Blob([bytes],{type:t.picture.format});
          const url = URL.createObjectURL(blob);  // local, so a later load can't revoke it
          const img = new Image();
          img.onload = ()=>{
            URL.revokeObjectURL(url);
            if(token!==loadToken) return;
            state.tagArt = img;
            refreshArt();
          };
          img.onerror = ()=>URL.revokeObjectURL(url);
          img.src = url;
        }
      },
      onError(){ tagsDone(); }          // keep filename fallback
    });
  }else{
    tagsDone();
  }

  ensureAudioGraph();
  graph.actx.resume();
  audio.play()
    .then(()=>setStatus(''))
    .catch(()=>setStatus('Autoplay blocked — press play',true));
}

export function syncMetaInputs(){
  $('titleInput').value  = state.title;
  $('artistInput').value = state.artist;
}
