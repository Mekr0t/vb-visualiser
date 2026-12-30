import { state } from '../core/state.js';
import { $, isAudioFile, appleTouch, clamp } from '../core/utils.js';
import { refreshArt } from '../render/assets.js';
import { whenFree } from '../core/take.js';

export const audio = new Audio();

/* Until the first tap, iPhone and iPad load no more than the metadata. A seek
   then, with no player behind it, never finishes: WebKit goes on reporting the
   position asked for and only queues every later seek. So until there is data a
   position is held here, and set once there is. */
let held=null, hasData=false;
let forgetSpots=()=>{};      // called for each new song
if(appleTouch){
  const native=Object.getOwnPropertyDescriptor(HTMLMediaElement.prototype,'currentTime');
  // Below 'auto', a seek makes WebKit create the player without a tap.
  audio.preload='metadata';
  Object.defineProperty(audio,'currentTime',{configurable:true,
    get:()=>held??native.get.call(audio),
    set(time){
      // readyState also drops to 1 during an ordinary seek, hence hasData.
      if(hasData || audio.readyState!==1 || !Number.isFinite(+time)){
        held=null;
        native.set.call(audio,time);
        return;
      }
      held=clamp(+time,0,audio.duration);
      setTimeout(()=>audio.dispatchEvent(new Event('timeupdate')));   // repaints the timeline
    }});
  // Added before any of the app's own listeners, so these run first.
  audio.addEventListener('loadedmetadata',()=>{
    // Moves nothing; it is only there to get the player created.
    if(audio.readyState===1) native.set.call(audio,native.get.call(audio));
  });
  audio.addEventListener('loadeddata',()=>{
    hasData=true;
    if(held===null) return;
    const time=held;
    held=null;
    native.set.call(audio,time);
  });
}else{
  /* Firefox, told to start at certain MP3 frames, is missing the bytes earlier
     frames keep for them (the bit reservoir), and that decode error is fatal for
     the element, though playing through is fine. So the song is loaded again,
     unseen by the rest of the app, and goes on just before the bad spot. */
  const BACK=.2;     // the widest run of such frames met is 0.18 s
  const native=Object.getOwnPropertyDescriptors(HTMLMediaElement.prototype);
  const get=name=>native[name].get.call(audio);
  const seekTo=time=>native.currentTime.set.call(audio,time);
  let spots=[],      // where starting has failed, in this song
      loaded=false,  // it got as far as its metadata
      tries=0,       // recoveries since the app last sought
      asked=null,    // a seek made after the decoder failed, before the event
      reload=null;   // while loading again: what to go back to
  const failed=()=>loaded && audio.error?.code===3;
  const dodge=time=>{
    let t=clamp(+time,0,reload?.duration??get('duration')), spot;
    // There is nothing further back than 0.
    while(t>0 && (spot=spots.find(s=>Math.abs(t-s)<BACK-.001))!==undefined) t=Math.max(0,spot-BACK);
    return t;
  };
  const reset=()=>{ loaded=false; asked=reload=null; };
  forgetSpots=()=>{ spots=[]; tries=0; reset(); };

  // Meanwhile the app reads what it would have read, and may still play or pause.
  Object.defineProperties(audio,{
    currentTime:{configurable:true,
      get:()=>reload?reload.at:asked??get('currentTime'),
      set(time){
        if(!loaded || !Number.isFinite(+time)) return seekTo(time);
        tries=0;
        const t=dodge(time);
        if(reload) reload.at=t;
        // Sought now, the position would no longer say where decoding failed.
        else if(failed()) asked=t;
        else seekTo(t);
      }},
    duration:{configurable:true,get:()=>reload?reload.duration:get('duration')},
    paused:{configurable:true,get:()=>reload?!reload.playing:get('paused')}
  });
  audio.play=()=>{
    if(!reload) return native.play.value.call(audio);
    reload.playing=true;
    return Promise.resolve();
  };
  audio.pause=()=>{
    if(reload) reload.playing=false;
    else native.pause.value.call(audio);
  };

  // Added before any of the app's own listeners, so these can keep events from them.
  audio.addEventListener('error',e=>{
    // Anything else, or a file that keeps failing, is the app's to report.
    if(reload || !failed() || tries===3) return reset();
    e.stopImmediatePropagation();
    tries++;
    const spot=get('currentTime'), playing=!get('paused');
    spots.push(spot);
    reload={at:dodge(asked??spot),playing,was:playing,rate:get('playbackRate'),duration:get('duration')};
    asked=null;
    audio.src=currentURL;
  });
  audio.addEventListener('loadedmetadata',e=>{
    if(!reload){ loaded=true; return; }
    e.stopImmediatePropagation();
    const {at,playing,was,rate}=reload;
    reload=null;
    seekTo(at);
    audio.playbackRate=rate;     // loading put it back to 1
    // The app never saw it stop, so it only needs telling if it stays stopped.
    const stopped=()=>audio.dispatchEvent(new Event('pause'));
    if(playing) audio.play().catch(stopped);
    else if(was) stopped();
  });
  for(const type of ['abort','emptied','loadstart','durationchange','timeupdate',
                     'seeking','seeked','play','pause','waiting','ended'])
    audio.addEventListener(type,e=>{ if(reload) e.stopImmediatePropagation(); });
}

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
  held=null; hasData=false;     // one song's position is not the next one's
  forgetSpots();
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
      onSuccess:tag=>whenFree(()=>{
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
          img.onload = ()=>whenFree(()=>{
            URL.revokeObjectURL(url);
            if(token!==loadToken) return;
            state.tagArt = img;
            refreshArt();
            audio.dispatchEvent(new Event('vb:artdone'));
          });
          img.onerror = ()=>{
            URL.revokeObjectURL(url);
            if(token===loadToken) audio.dispatchEvent(new Event('vb:artdone'));
          };
          img.src = url;
        }
      }),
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
