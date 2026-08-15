import { state } from './state.js';
import { $, fmtTime, parseTime } from './utils.js';
import { audio, graph, ensureAudioGraph } from './audio.js';

/*
  In-browser export.

  `cv.captureStream()` pulls frames straight off the 1080x1920 canvas and the
  Web Audio graph feeds a MediaStreamDestination, so what lands in the file is
  the render itself — not a picture of this browser window. That means the
  console, the cursor, the OS notification that arrives mid-take and the size
  of the display all stay out of the video, which is the whole reason this
  exists: screen recording could never promise any of that.

  It records in real time (a 3-minute song takes 3 minutes) because the canvas
  is driven by the audio clock. Offline rendering would need the whole visual
  pipeline decoupled from playback — that's the WebCodecs path, not this one.
*/

// Most-preferred first. MP4 is worth trying: it's the one container every
// social app and editor takes without a re-encode. Chrome 126+ and Safari
// can do it; everyone else falls back to WebM, which TikTok also accepts.
const MIME_CANDIDATES = [
  'video/mp4;codecs=avc1.42E01E,mp4a.40.2',
  'video/mp4',
  'video/webm;codecs=vp9,opus',
  'video/webm;codecs=vp8,opus',
  'video/webm'
];

export function bestMime(){
  if(typeof MediaRecorder==='undefined') return null;
  return MIME_CANDIDATES.find(m=>{
    try{ return MediaRecorder.isTypeSupported(m); }catch(_){ return false; }
  }) || null;
}

export function isSupported(){
  return typeof MediaRecorder!=='undefined'
      && typeof HTMLCanvasElement.prototype.captureStream==='function'
      && !!bestMime();
}

let rec=null, chunks=[], ticker=null, startedAt=0, warned=false, stopAt=null;

// The window this take covers. Falls back to the whole track.
export function recWindow(){
  const dur=isFinite(audio.duration)?audio.duration:0;
  if(!state.recRange) return {from:0, to:dur};
  const from=Math.max(0,Math.min(state.recFrom, dur||state.recFrom));
  const to=state.recTo>from ? state.recTo : dur;
  return {from, to};
}

export function isRecording(){ return !!rec && rec.state==='recording'; }

function recStatus(msg,warn){
  const el=$('recStatus');
  if(!el) return;
  el.textContent=msg||'';
  el.classList.toggle('warn',!!warn);
}

// The recorder taps the source node rather than the analyser chain, so the
// file gets the same audio the speakers do regardless of what the visual
// analysers are doing. Connecting once and leaving it is silent — a
// MediaStreamDestination doesn't feed the output device.
function audioTracks(){
  if(!graph.streamDest){
    graph.streamDest=graph.actx.createMediaStreamDestination();
    graph.src.connect(graph.streamDest);
  }
  return graph.streamDest.stream.getAudioTracks();
}

function extFor(mime){ return mime.includes('mp4')?'mp4':'webm'; }

function save(blob,mime){
  const base=`${(state.artist&&state.artist!=='Unknown artist')?state.artist+' - ':''}${state.title||'visualizer'}`
    .replace(/[\\/:*?"<>|]/g,'_');
  const url=URL.createObjectURL(blob);
  const a=document.createElement('a');
  a.href=url; a.download=`${base}.${extFor(mime)}`;
  document.body.appendChild(a); a.click(); a.remove();
  setTimeout(()=>URL.revokeObjectURL(url),2000);
}

function tick(){
  if(!isRecording()) return;
  // Out point. Checked here rather than on timeupdate so a paused-then-seeked
  // take can't sail past the end of the window unnoticed.
  if(stopAt!=null && audio.currentTime>=stopAt){ stopRecording(); return; }
  const el=(performance.now()-startedAt)/1000;
  const win=recWindow();
  const total=isFinite(win.to-win.from)?` / ${fmtTime(win.to-win.from)}`:'';
  if(!warned) recStatus(`● Recording ${fmtTime(el)}${total} — keep this tab visible`);
}

function cleanup(){
  clearInterval(ticker); ticker=null;
  $('recBtn').classList.remove('recording');
  $('recBtn').textContent='Record video';
}

export function stopRecording(){
  if(!rec) return;
  if(rec.state!=='inactive') rec.stop();   // onstop assembles and downloads
  audio.pause();
}

export function startRecording(fps){
  if(isRecording()) { stopRecording(); return; }
  if(!state.hasTrack){ recStatus('Load a track first',true); return; }
  if(!isSupported()){ recStatus('This browser can’t record — use Clean screen instead',true); return; }

  ensureAudioGraph();
  graph.actx.resume();

  const mime=bestMime();
  const canvas=$('cv');
  const stream=new MediaStream([
    ...canvas.captureStream(fps).getVideoTracks(),
    ...audioTracks()
  ]);

  try{
    rec=new MediaRecorder(stream,{
      mimeType:mime,
      videoBitsPerSecond: fps>=60 ? 12e6 : 8e6   // 1080x1920 needs the headroom
    });
  }catch(err){
    rec=null;
    recStatus('Could not start the recorder — '+err.message,true);
    return;
  }

  chunks=[]; warned=false;
  rec.ondataavailable=e=>{ if(e.data && e.data.size) chunks.push(e.data); };
  rec.onerror=e=>{
    recStatus('Recording failed — '+((e.error&&e.error.name)||'unknown error'),true);
    cleanup(); rec=null;
  };
  rec.onstop=()=>{
    cleanup();
    const blob=new Blob(chunks,{type:mime});
    chunks=[];
    rec=null;
    if(!blob.size){ recStatus('Nothing was captured',true); return; }
    save(blob,mime);
    recStatus(`Saved ${extFor(mime).toUpperCase()} · ${(blob.size/1048576).toFixed(1)} MB`);
  };

  // Roll from the in point (the top of the track unless a range is set) —
  // seeking first also avoids a frozen first frame.
  const win=recWindow();
  stopAt = state.recRange && win.to>win.from ? win.to : null;

  const begin=()=>{
    // The editor's slow-motion aid must never leak into an export.
    audio.playbackRate=1;
    rec.start(1000);                 // 1 s chunks keep memory predictable
    startedAt=performance.now();
    audio.play().catch(()=>{});
    $('recBtn').classList.add('recording');
    $('recBtn').textContent='Stop & save';
    clearInterval(ticker);
    ticker=setInterval(tick,250);
    tick();
  };
  audio.pause();
  if(Math.abs(audio.currentTime-win.from)>0.01){
    audio.addEventListener('seeked',begin,{once:true});
    audio.currentTime=win.from;
  }else{
    begin();
  }
}

export function initRecorder(){
  const btn=$('recBtn');
  if(!isSupported()){
    btn.disabled=true;
    recStatus('This browser can’t record video — use Clean screen and a screen recorder',true);
  }else{
    recStatus(`Exports ${extFor(bestMime()).toUpperCase()} at 1080×1920`);
  }

  const paintFps=()=>document.querySelectorAll('#fpsSeg button')
    .forEach(x=>x.classList.toggle('on',+x.dataset.fps===state.recFps));
  document.querySelectorAll('#fpsSeg button').forEach(b=>{
    b.addEventListener('click',()=>{
      if(isRecording()) return;      // switching mid-take would desync the stream
      state.recFps=+b.dataset.fps;
      paintFps();
    });
  });
  paintFps();                        // reflect a restored preference

  btn.addEventListener('click',()=>startRecording(state.recFps));

  /* --- in / out points --- */
  const rangeRow=$('recRangeRow'), fromIn=$('recFrom'), toIn=$('recTo');
  const paintRange=()=>{
    rangeRow.hidden=!state.recRange;
    fromIn.value=fmtTime(state.recFrom);
    toIn.value=state.recTo?fmtTime(state.recTo):'';
    if(state.recRange){
      const w=recWindow();
      recStatus(w.to>w.from
        ? `Will export ${fmtTime(w.from)}–${fmtTime(w.to)} (${fmtTime(w.to-w.from)})`
        : 'End must come after the start',w.to<=w.from);
    }
  };
  $('tRecRange').checked=state.recRange;
  $('tRecRange').addEventListener('change',e=>{ state.recRange=e.target.checked; paintRange(); });

  // Typing a time is fiddly mid-flow, so each field can also take the playhead.
  document.querySelectorAll('#recRangeRow .rr-set').forEach(b=>{
    b.addEventListener('click',()=>{
      const t=audio.currentTime||0;
      if(b.dataset.t==='from') state.recFrom=t; else state.recTo=t;
      paintRange();
    });
  });
  const commit=(input,key)=>{
    const raw=input.value.trim();
    if(!raw && key==='recTo'){ state.recTo=0; paintRange(); return; }  // blank = to the end
    const t=parseTime(raw);
    if(t==null){
      paintRange();                       // restore the field first…
      recStatus(`"${raw}" isn’t a time — use m:ss`,true);   // …then say why
      return;
    }
    state[key]=t;
    paintRange();
  };
  fromIn.addEventListener('change',()=>commit(fromIn,'recFrom'));
  toIn.addEventListener('change',()=>commit(toIn,'recTo'));
  paintRange();

  // Playing to the end is the normal way a take finishes.
  audio.addEventListener('ended',()=>{ if(isRecording()) stopRecording(); });

  // A hidden tab stops rAF, so the canvas — and therefore the video — freezes
  // while the audio keeps going. Say so rather than handing back a dead take.
  document.addEventListener('visibilitychange',()=>{
    if(document.hidden && isRecording()){
      warned=true;
      recStatus('Tab was hidden — those frames are frozen in the recording',true);
    }
  });

  audio.addEventListener('pause',()=>{
    if(isRecording() && !warned) recStatus('Paused — still recording. Stop & save, or press play.',true);
  });
}
