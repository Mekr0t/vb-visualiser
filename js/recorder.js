import { state } from './state.js';
import { $, fmtTime, parseTime } from './utils.js';
import { audio, graph, ensureAudioGraph } from './audio.js';
import {planarFrame} from './video-frame.js';
import {prepareStructure} from './structure.js';
import {prepareDirector} from './director.js';
import {songLines} from './sections.js';
import {pickHighlight} from './highlight.js';

/*
  In-browser export.

  Live recording pulls frames straight off the 1080x1920 canvas and the
  Web Audio graph feeds a MediaStreamDestination, so what lands in the file is
  the render itself — not a picture of this browser window. That means the
  console, the cursor, the OS notification that arrives mid-take and the size
  of the display all stay out of the video, which is the whole reason this
  exists: screen recording could never promise any of that.

  It records in real time (a 3-minute song takes 3 minutes) because the canvas
  is driven by the audio clock. The separate MP4 button uses mp4.js to
  step through the same renderer without playback.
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
let capture=null;
let forget=()=>{};     // drops a Best part still being looked for; see initRecorder

function liveVideo(canvas,fps){
  if(!globalThis.MediaStreamTrackGenerator || !globalThis.VideoFrame){
    const [track]=canvas.captureStream(fps).getVideoTracks();
    return {track,stop:()=>track.stop()};
  }
  const track=new MediaStreamTrackGenerator({kind:'video'});
  const writer=track.writable.getWriter();
  let raf, next=0, closed=false;
  const interval=1000/fps;
  function push(now){
    if(closed) return;
    raf=requestAnimationFrame(push);
    if(!isRecording() || now<next || writer.desiredSize<=0) return;
    next=Math.max(next+interval,now+interval*.5);
    const frame=planarFrame(canvas,Math.round(now*1000),Math.round(interval*1000));
    writer.write(frame).catch(()=>{if(!closed) stopRecording();}).finally(()=>frame.close());
  }
  raf=requestAnimationFrame(push);
  return {track,stop(){
    closed=true;
    cancelAnimationFrame(raf);
    writer.close().catch(()=>{});
    track.stop();
  }};
}

// The window this take covers. Falls back to the whole track.
export function recWindow(){
  const dur=isFinite(audio.duration)?audio.duration:0;
  if(!state.recRange) return {from:0, to:dur};
  const from=Math.max(0,Math.min(state.recFrom, dur||state.recFrom));
  const to=state.recTo ? Math.min(state.recTo,dur) : dur;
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
  const base=($('projectName').value.trim() || `${(state.artist&&state.artist!=='Unknown artist')?state.artist+' - ':''}${state.title||'visualizer'}`)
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
  capture?.stop(); capture=null;
  clearInterval(ticker); ticker=null;
  $('recBtn').classList.remove('recording');
  $('recBtn').textContent='Record in real time';
  document.dispatchEvent(new Event('vb:recording'));
}

export function stopRecording(){
  if(!rec) return;
  if(rec.state!=='inactive') rec.stop();   // onstop assembles and downloads
  audio.pause();
}

export function startRecording(fps){
  if(isRecording()) { stopRecording(); return; }
  if(rec || $('exportDialog')?.open) return;
  if(!state.hasTrack){ recStatus('Load a track first',true); return; }
  if(!(recWindow().to>recWindow().from)){ recStatus('Invalid recording range',true); return; }
  if(!isSupported()){ recStatus('This browser can’t record — use Clean screen instead',true); return; }

  ensureAudioGraph();
  graph.actx.resume();

  const mime=bestMime();
  const canvas=$('cv');
  try{
    capture=liveVideo(canvas,fps);
    const stream=new MediaStream([capture.track,...audioTracks()]);
    rec=new MediaRecorder(stream,{
      mimeType:mime,
      videoBitsPerSecond: fps>=60 ? 12e6 : 8e6   // 1080x1920 needs the headroom
    });
  }catch(err){
    cleanup();
    rec=null;
    recStatus('Could not start the recorder — '+err.message,true);
    return;
  }

  forget();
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
    try{rec.start(1000);}
    catch(error){cleanup();rec=null;recStatus(error.message,true);return;}
    startedAt=performance.now();
    audio.play().catch(()=>{if(isRecording()) stopRecording();});
    $('recBtn').classList.add('recording');
    $('recBtn').textContent='Stop & save';
    document.dispatchEvent(new Event('vb:recording'));   // undo stands down meanwhile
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

// `changed` saves a range that was set without an event of its own.
export function initRecorder({changed=()=>{}}={}){
  const btn=$('recBtn');
  const canRecord=isSupported();
  const canEncode=!!(globalThis.VideoEncoder && globalThis.AudioEncoder);
  const bestButtons=document.querySelectorAll('#bestSeg button');
  let picked=null;               // the range Best part chose, while it is in use
  let finding=0, ticket=0;       // the length being looked for
  function summary(){
    const ready=state.hasTrack && Number.isFinite(audio.duration) && audio.duration>0 && !audio.error;
    const {from,to}=recWindow();
    const valid=ready && to>from;
    $('mp4Btn').disabled=!valid || !canEncode;
    btn.disabled=!isRecording() && (!valid || !canRecord);
    $('fullSong').disabled=!ready;
    $('shortClip').disabled=!ready || audio.duration<=10;
    $('fullSong').setAttribute('aria-pressed',String(!state.recRange));
    $('shortClip').setAttribute('aria-pressed',String(state.recRange && Math.abs(to-from-10)<.001));
    const inUse=ready && state.recRange && picked?.file===state.audioFile &&
      state.recFrom===picked.from && state.recTo===picked.to;
    bestButtons.forEach(b=>{
      const length=+b.dataset.best, on=inUse && picked.length===length;
      b.disabled=!ready || length>=audio.duration;
      b.classList.toggle('on',on);
      b.classList.toggle('busy',finding===length);
      b.setAttribute('aria-pressed',String(on));
    });
    $('bestSeg').setAttribute('aria-busy',String(!!finding));
    $('exportPick').hidden=ready || !document.body.classList.contains('starting');
    $('exportSummary').textContent=!ready?'Add a playable song to export your video.'
      :!valid?'Choose an end time after the start.'
      :!canEncode?'MP4 encoding is unavailable here. '+(canRecord?'Use real-time recording below.':'Try a browser with WebCodecs.')
      :[state.recRange?'Clip':'Full song',fmtTime(Math.ceil(to-from-.001)),state.recFps+' fps','1080 × 1920'].join(' · ');
  }
  for(const event of ['emptied','loadedmetadata','error','durationchange']) audio.addEventListener(event,summary);
  const dialog=$('exportDialog');
  $('mp4Btn').addEventListener('click',async()=>{
    if(rec || dialog.open) return;
    const range=recWindow();
    if(!state.hasTrack || !Number.isFinite(audio.duration)) return recStatus('Load a track first',true);
    if(!(range.to>range.from)) return recStatus('End must come after the start',true);
    const controller=new AbortController();
    const bar=dialog.querySelector('progress');
    bar.removeAttribute('value');
    dialog.querySelector('button').onclick=()=>controller.abort();
    dialog.oncancel=e=>{e.preventDefault(); controller.abort();};
    forget();
    dialog.showModal();
    try{
      const {makeMP4}=await import('./mp4.js');
      const blob=await makeMP4(range,state.recFps,controller.signal,v=>{bar.value=v;});
      save(blob,'video/mp4');
      recStatus(`Saved MP4 · ${(blob.size/1048576).toFixed(1)} MB`);
    }catch(error){
      recStatus(controller.signal.aborted?'Export cancelled':`MP4 failed: ${error.message} Try real-time recording.`,true);
    }finally{dialog.close();}
  });

  const paintFps=()=>document.querySelectorAll('#fpsSeg button')
    .forEach(x=>x.classList.toggle('on',+x.dataset.fps===state.recFps));
  document.querySelectorAll('#fpsSeg button').forEach(b=>{
    b.addEventListener('click',()=>{
      if(isRecording()) return;      // switching mid-take would desync the stream
      state.recFps=+b.dataset.fps;
      paintFps();
      summary();
    });
  });
  paintFps();                        // reflect a restored preference

  btn.addEventListener('click',()=>startRecording(state.recFps));

  /* --- in / out points --- */
  const rangeRow=$('recRangeRow'), fromIn=$('recFrom'), toIn=$('recTo');
  const paintRange=()=>{
    summary();
    rangeRow.hidden=!state.recRange;
    fromIn.value=fmtTime(state.recFrom);
    toIn.value=state.recTo?fmtTime(state.recTo):'';
    if(isRecording()) return;
    if(state.recRange && Number.isFinite(audio.duration)){
      const w=recWindow();
      recStatus(w.to>w.from
        ? `Will export ${fmtTime(w.from)}–${fmtTime(w.to)} (${fmtTime(w.to-w.from)})`
        : 'End must come after the start',w.to<=w.from);
    }else recStatus('');
  };
  // A range chosen by hand, another track, a recording or an export overrules
  // one still being looked for.
  forget=()=>{
    if(!finding) return;
    finding=0; ticket++;
    summary();
    recStatus('');
  };
  audio.addEventListener('emptied',forget);
  async function findBest(length){
    const file=state.audioFile;
    if(finding || rec || dialog.open || !file) return;
    const mine=++ticket;
    finding=length;
    summary();
    recStatus('Finding the best part…');
    try{
      const lines=songLines();
      const {sections}=await prepareStructure(file,lines);
      const plan=await prepareDirector(file);
      if(mine!==ticket || file!==state.audioFile) return;
      finding=0;
      const best=pickHighlight({duration:audio.duration,sections,energy:plan.energy,lines,length});
      picked={file,length,from:best.start,to:best.end};
      state.recFrom=best.start;
      state.recTo=best.end;
      state.recRange=$('tRecRange').checked=true;
      paintRange();
      audio.currentTime=best.start;
      recStatus(`Best part: ${best.label} · ${fmtTime(best.start)}–${fmtTime(best.end)}`);
      changed();
    }catch(error){
      if(mine!==ticket || file!==state.audioFile) return;
      finding=0;
      summary();
      console.warn('Best part',error);
      recStatus('Couldn’t analyse this song. Set From and To by hand.',true);
    }
  }
  bestButtons.forEach(b=>b.addEventListener('click',()=>findBest(+b.dataset.best)));

  $('fullSong').onclick=()=>{
    if(isRecording()) return;
    forget();
    state.recRange=$('tRecRange').checked=false;
    paintRange();
  };
  $('shortClip').onclick=()=>{
    if(isRecording()) return;
    forget();
    state.recFrom=Math.max(0,Math.floor(Math.min(audio.currentTime,audio.duration-10)));
    state.recTo=state.recFrom+10;
    state.recRange=$('tRecRange').checked=true;
    paintRange();
  };
  $('tRecRange').checked=state.recRange;
  $('tRecRange').addEventListener('change',e=>{ forget(); state.recRange=e.target.checked; paintRange(); });

  // Typing a time is fiddly mid-flow, so each field can also take the playhead.
  document.querySelectorAll('#recRangeRow .rr-set').forEach(b=>{
    b.addEventListener('click',()=>{
      forget();
      const t=audio.currentTime||0;
      if(b.dataset.t==='from') state.recFrom=t; else state.recTo=t;
      paintRange();
    });
  });
  const commit=(input,key)=>{
    forget();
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
