import { state } from './state.js';
import { $ } from './utils.js';
import { refreshArt } from './assets.js';

export const audio = new Audio();

// Populated by ensureAudioGraph(); imported wherever analyser data is read.
export const graph = {
  actx:null,
  analyser:null, freqData:null, timeData:null,   // smoothed → pretty visuals
  beatAnalyser:null, beatFreq:null               // unsmoothed → sharp transients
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

let currentURL=null, artURL=null;

// Loads an audio file into the player. Metadata-dependent follow-ups
// (e.g. the LRCLIB auto-fetch) are wired up in main.js via events,
// so this module stays lyrics-agnostic.
export function loadFile(file){
  if(!file || !file.type.startsWith('audio')) return;
  if(currentURL) URL.revokeObjectURL(currentURL);
  if(artURL){ URL.revokeObjectURL(artURL); artURL=null; }
  currentURL = URL.createObjectURL(file);
  audio.src = currentURL;
  state.hasTrack = true;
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

  if(tagsReady && window.jsmediatags){
    window.jsmediatags.read(file,{
      onSuccess(tag){
        const t=tag.tags;
        if(t.title)  state.title  = t.title;
        if(t.artist) state.artist = t.artist;
        syncMetaInputs();
        if(t.picture){
          const bytes = new Uint8Array(t.picture.data);
          const blob = new Blob([bytes],{type:t.picture.format});
          artURL = URL.createObjectURL(blob);
          const img = new Image();
          img.onload = ()=>{
            state.tagArt = img;
            refreshArt();
            URL.revokeObjectURL(artURL);
            artURL=null;
          };
          img.onerror = ()=>{ URL.revokeObjectURL(artURL); artURL=null; };
          img.src = artURL;
        }
      },
      onError(){/* keep filename fallback */}
    });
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
