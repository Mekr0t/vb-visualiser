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

/* Optional ID3 reader (title / artist / cover art). The app works without it,
   but a plain `ready` flag meant losing the race to the CDN was silent and
   total: drop a file before the script lands — a cold load, a slow link, a
   blocked CDN — and the whole tag branch was skipped, so title, artist and
   the embedded cover art all fell back to the filename, and the Auto palette
   had nothing to sample. A promise lets the reader wait for it instead of
   happening to check at the wrong moment.

   It never rejects: a missing or blocked CDN resolves to null and the filename
   fallback stands, which is the same outcome as before minus the race. The
   timeout is for the third case, a CDN that accepts the connection and then
   says nothing — onerror never fires there, so without it every track load
   would hang on the tag read forever. */
const TAGS_SRC='https://cdnjs.cloudflare.com/ajax/libs/jsmediatags/3.9.5/jsmediatags.min.js';
const TAGS_LOAD_TIMEOUT=4000;
const tagsLib=new Promise(resolve=>{
  const s=document.createElement('script');
  s.src=TAGS_SRC;
  // Pinned: this is the app's only third-party code, and it is handed every
  // audio file the user opens.
  s.integrity='sha384-JpTt7qxVx1X/pHeYiCfqFdKRu2HF1MBGr1kEXtbNIGwwryGWMbbW78onU3bdkAHZ';
  s.crossOrigin='anonymous';
  s.onload=()=>resolve(window.jsmediatags||null);
  s.onerror=()=>resolve(null);
  document.head.appendChild(s);
  setTimeout(()=>resolve(null),TAGS_LOAD_TIMEOUT);
});

let currentURL=null;
// Bumped per load so a slow tag read from an abandoned track can't overwrite
// the metadata (or the cover art) of the one that replaced it.
let loadToken=0;

// Loads an audio file into the player. Metadata-dependent follow-ups
// (e.g. the LRCLIB auto-fetch) are wired up in main.js via events,
// so this module stays lyrics-agnostic. Fires 'vb:tagsdone' on the audio
// element once title/artist have settled — from the ID3 tags if they read in
// time, otherwise from the filename fallback.
export function loadFile(file, opts){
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
  if(opts?.metadata){
    state.title=opts.metadata.title;
    state.artist=opts.metadata.artist;
  }
  syncMetaInputs();

  $('filename').style.display='block';
  $('filename').textContent = file.name;

  let settled=false;
  const tagsDone=(coverPending=false)=>{
    if(settled) return;
    settled=true;
    if(token===loadToken) audio.dispatchEvent(new CustomEvent('vb:tagsdone',{detail:{coverPending}}));
  };

  tagsLib.then(lib=>{
    if(token!==loadToken) return;       // a newer track already took over
    if(!lib){ tagsDone(); return; }     // no reader — filename fallback stands
    // A big file (or a wedged read) must not stall the follow-ups forever.
    setTimeout(tagsDone, 2500);
    lib.read(file,{
      onSuccess(tag){
        if(token!==loadToken) return;   // a newer track already took over
        const t=tag.tags;
        if(!opts?.metadata && t.title) state.title=t.title;
        if(!opts?.metadata && t.artist) state.artist=t.artist;
        syncMetaInputs();
        tagsDone(!!t.picture);           // art decodes separately; automation can await vb:artdone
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
            audio.dispatchEvent(new Event('vb:artdone'));
          };
          img.onerror = ()=>{
            URL.revokeObjectURL(url);
            if(token===loadToken) audio.dispatchEvent(new Event('vb:artdone'));
          };
          img.src = url;
        }
      },
      onError(){ tagsDone(); }          // keep filename fallback
    });
  });

  ensureAudioGraph();
  graph.actx.resume();
  // A page that loads a track by itself rather than because someone picked one
  // has no user gesture to spend, so asking to play would fail every time and
  // greet the visitor with a warning. The caller says so and sets its own status.
  if(opts && opts.autoplay === false) return;
  audio.play()
    .then(()=>setStatus(''))
    .catch(()=>setStatus('Autoplay blocked — press play',true));
}

export function syncMetaInputs(){
  $('titleInput').value  = state.title;
  $('artistInput').value = state.artist;
}
