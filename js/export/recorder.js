import { state } from '../core/state.js';
import { $, fmtTime, parseTime } from '../core/utils.js';
import { audio, graph, ensureAudioGraph } from '../audio/audio.js';
import {planarFrame} from './video-frame.js';
import {prepareStructure} from '../audio/structure.js';
import {prepareDirector} from '../audio/director.js';
import {songLines} from '../ui/sections.js';
import {prepareTake,shortfall} from '../edit/prepare.js';
import {hold} from '../core/take.js';
import {pickHighlight} from '../audio/highlight.js';
import {FORMATS} from '../core/format.js';
import {OUTPUTS,planBatch,runBatch,exportTime} from './batch.js';

/*
  In-browser export.

  Live recording pulls frames straight off the stage's canvas and the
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
let release=()=>{};    // lets go of the files of the last export of several
let unroll=null;       // calls off a take that has not begun to roll, saying why
let letGo=()=>{};      // ends the hold on what the take is made of, see core/take.js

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

/* Which frame rates an MP4 can be made at here. Both encoders existing says
   little: Firefox has them and still can't encode AAC. */
async function probeMP4(){
  try{
    const {videoConfig,audioConfig}=await import('./mp4.js');
    const {W,H}=FORMATS.vertical;     // the wide one has as many pixels
    const can=async(Encoder,config)=>{
      try{ return (await Encoder.isConfigSupported(config)).supported; }catch{ return false; }
    };
    const [aac,at30,at60]=await Promise.all([can(AudioEncoder,audioConfig(48000,2)),
      can(VideoEncoder,videoConfig(30,W,H)),can(VideoEncoder,videoConfig(60,W,H))]);
    return {30:aac && at30, 60:aac && at60, aac};
  }catch{ return {30:false,60:false}; }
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
// From the click on, so also while a take is only about to roll or a file is made.
export const isExporting=()=>!!rec || !!$('exportDialog')?.open;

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

const fileBase=()=>($('projectName').value.trim() || `${(state.artist&&state.artist!=='Unknown artist')?state.artist+' - ':''}${state.title||'visualizer'}`)
  .replace(/[\\/:*?"<>|]/g,'_');
// To go after what was saved.
const noted=()=>{ const text=shortfall(); return text && '. '+text; };
const megabytes=blob=>`${(blob.size/1048576).toFixed(1)} MB`;

function save(blob,mime,name=`${fileBase()}.${extFor(mime)}`){
  const url=URL.createObjectURL(blob);
  const a=document.createElement('a');
  a.href=url; a.download=name;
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

// The take is over before anyone is told, so undo and the format come back.
function cleanup(){
  rec=null; unroll=null;
  letGo();
  capture?.stop(); capture=null;
  clearInterval(ticker); ticker=null;
  $('recBtn').classList.remove('recording');
  $('recBtn').textContent='Record in real time';
  document.dispatchEvent(new Event('vb:recording'));
}

export function stopRecording(){
  if(!rec) return;
  // Only another song calls this so early, and its range is painted by now.
  if(unroll){ unroll('Recording cancelled: the song changed'); return; }
  if(rec.state!=='inactive') rec.stop();   // onstop assembles and downloads
  audio.pause();
}

export function startRecording(fps){
  if(isRecording()) { stopRecording(); return; }
  if(unroll){ unroll('Recording cancelled'); return; }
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
      videoBitsPerSecond: fps>=60 ? 12e6 : 8e6   // 1080p either way needs the headroom
    });
  }catch(err){
    cleanup();
    recStatus('Could not start the recorder — '+err.message,true);
    return;
  }

  forget();
  release();
  const file=state.audioFile, was=audio.currentTime;
  // A take that came to nothing leaves the song where it was.
  const back=()=>{ if(file===state.audioFile && audio.currentTime!==was) audio.currentTime=was; };
  let lacking='';
  chunks=[]; warned=false;
  rec.ondataavailable=e=>{ if(e.data && e.data.size) chunks.push(e.data); };
  rec.onerror=e=>{
    recStatus('Recording failed — '+((e.error&&e.error.name)||'unknown error'),true);
    cleanup();
    audio.pause();
    back();
  };
  rec.onstop=()=>{
    cleanup();
    const blob=new Blob(chunks,{type:mime});
    chunks=[];
    if(!blob.size){ recStatus('Nothing was captured',true); return; }
    save(blob,mime);
    recStatus(`Saved ${extFor(mime).toUpperCase()} · ${megabytes(blob)}`+lacking,!!lacking);
  };

  // Roll from the in point (the top of the track unless a range is set) —
  // seeking first also avoids a frozen first frame.
  const win=recWindow();
  stopAt = state.recRange && win.to>win.from ? win.to : null;

  const begin=()=>{
    unroll=null;                       // rolling: from here a stop saves
    // The editor's slow-motion aid must never leak into an export.
    audio.playbackRate=1;
    letGo=hold('recording');
    lacking=noted();
    try{rec.start(1000);}
    catch(error){cleanup();back();recStatus(error.message,true);return;}
    startedAt=performance.now();
    audio.play().catch(()=>{if(isRecording()) stopRecording();});
    $('recBtn').classList.add('recording');
    $('recBtn').textContent='Stop & save';
    clearInterval(ticker);
    ticker=setInterval(tick,250);
    tick();
  };
  audio.pause();
  const waiting=new AbortController();
  unroll=why=>{
    waiting.abort();
    audio.removeEventListener('seeked',begin);
    document.removeEventListener('visibilitychange',roll);
    cleanup();
    back();
    recStatus(why,true);
  };
  $('otherWays').open=true;            // the way to stop it stays in sight
  $('recBtn').textContent='Cancel recording';
  document.dispatchEvent(new Event('vb:recording'));   // undo and the rest stand down meanwhile
  const roll=()=>{
    // After a wait the tab may be hidden, where only frozen frames would come.
    if(document.hidden) return document.addEventListener('visibilitychange',roll,{once:true});
    if(Math.abs(audio.currentTime-win.from)<=0.01) return begin();
    audio.addEventListener('seeked',begin,{once:true});
    audio.currentTime=win.from;
  };
  // Not before everything it goes by is there, or the video would start standing still.
  const take=rec, ready=prepareTake({signal:waiting.signal,say:recStatus});
  if(!ready) return roll();
  ready.then(()=>{ if(rec===take) roll(); },error=>{ if(rec===take) unroll?.(error.message); });
}

// `changed` saves a range that was set without an event of its own.
export function initRecorder({changed=()=>{}}={}){
  const btn=$('recBtn');
  const canRecord=isSupported();
  // Null until the browser has answered; nothing is offered or ruled out before.
  let encodes=globalThis.VideoEncoder && globalThis.AudioEncoder ? null : {30:false,60:false};
  const bestButtons=document.querySelectorAll('#bestSeg button');
  let picked=null;               // the range Best part chose, while it is in use
  let finding=0, ticket=0;       // the length being looked for
  let custom=false;              // Custom was the last length chosen
  function summary(){
    const {W,H}=FORMATS[state.format];
    const ready=state.hasTrack && Number.isFinite(audio.duration) && audio.duration>0 && !audio.error;
    const {from,to}=recWindow();
    const valid=ready && to>from;
    const multi=state.multiExport;
    const plan=planBatch(state,{duration:ready?audio.duration:0,range:{from,to}});
    const count=plan.filter(o=>o.valid).length;
    $('mp4Btn').disabled=!(multi?count:valid) || !encodes?.[state.recFps];
    $('mp4Btn').textContent=!multi?'Export MP4':count?`Export ${count} MP4${count>1?'s':''}`:'Export MP4s';
    $('multiRows').hidden=!multi;
    for(const o of plan) $(o.key+'Length').textContent=!ready?''
      :o.choice==='skip'?'Not exported'
      :!o.valid?'End must come after the start'
      :o.choice==='full'?`Full song · ${length(o)}`
      :!state.recRange?`No range set: full song · ${length(o)}`
      :`${fmtTime(o.from)}–${fmtTime(o.to)} · ${length(o)}`;
    $('recFormatHint').hidden=!multi;
    $('recFormatHint').textContent=`Real time records one file, in the project’s ${FORMATS[state.format].label}, over the selected range.`;
    btn.disabled=!rec && (!valid || !canRecord);
    $('fullSong').disabled=!ready;
    $('shortClip').disabled=!ready || audio.duration<=10;
    $('customRange').disabled=!ready;
    const inUse=ready && state.recRange && !custom && picked?.file===state.audioFile &&
      state.recFrom===picked.from && state.recTo===picked.to;
    // One length is pressed: a range that is nothing else's is a custom one, and
    // so is any other once Custom was chosen for it.
    const clip=state.recRange && !custom && !inUse && Math.abs(to-from-10)<.001;
    for(const [id,on] of [['fullSong',!state.recRange],['shortClip',clip],
                          ['customRange',state.recRange && !inUse && !clip]]){
      $(id).classList.toggle('on',on);
      $(id).setAttribute('aria-pressed',String(on));
    }
    bestButtons.forEach(b=>{
      const length=+b.dataset.best, on=inUse && picked.length===length;
      b.disabled=!ready || length>=audio.duration;
      b.classList.toggle('on',on);
      b.classList.toggle('busy',finding===length);
      b.setAttribute('aria-pressed',String(on));
    });
    $('bestSeg').setAttribute('aria-busy',String(!!finding));
    $('exportPick').hidden=ready || !document.body.classList.contains('starting');
    const lacks=encodes && !encodes[state.recFps];
    const insecure=!globalThis.isSecureContext;
    const reason=insecure?'MP4 export needs HTTPS or localhost.'
      :encodes?.aac===false?'MP4 needs AAC sound, which this browser can\'t encode.'
      :'This browser can\'t encode MP4 video.';
    const way=(insecure?' Open the app that way':' Try Edge or Chrome on Windows or Mac')+(canRecord?', or record in real time below.':'.');
    const unavailable=encodes?.[30]
      ? `MP4 at ${state.recFps} fps is unavailable here. Choose 30 fps.`
      : reason+way;
    $('exportSummary').textContent=!ready?'Add a playable song to export your video.'
      :multi?(lacks?unavailable:planned(plan))
      :!valid?'Choose an end time after the start.'
      :lacks?unavailable
      :[state.recRange?'Clip':'Full song',length({from,to}),state.recFps+' fps',W+' × '+H].join(' · ');
  }
  const length=({from,to})=>fmtTime(Math.ceil(to-from-.001));
  // A line for every file asked for, whether it can be made or not.
  const planned=plan=>plan.filter(o=>o.choice!=='skip').map(o=>{
    const {W,H}=FORMATS[o.format];
    return o.valid ? [o.label,length(o),state.recFps+' fps',W+' × '+H].join(' · ')
      : `${o.label} · end must come after the start`;
  }).join('\n') || 'Choose at least one file to export.';
  for(const event of ['emptied','loadedmetadata','error','durationchange']) audio.addEventListener(event,summary);
  document.addEventListener('vb:format',summary);
  /* The browser may hold a download back to ask first, long after save() has
     let its address go, so each file of several stays on offer here. */
  const files=$('exportFiles');
  let urls=[];
  release=()=>{
    urls.forEach(url=>URL.revokeObjectURL(url));
    urls=[];
    files.replaceChildren();
    files.hidden=true;
  };
  audio.addEventListener('emptied',release);
  function offer(blob,name){
    const link=document.createElement('a'), size=document.createElement('span');
    urls.push(link.href=URL.createObjectURL(blob));
    link.download=link.textContent=name;
    size.textContent=megabytes(blob);
    const item=document.createElement('li');
    item.append(link,size);
    files.append(item);
    files.hidden=false;
  }

  const dialog=$('exportDialog'), heading=dialog.querySelector('strong');
  $('mp4Btn').addEventListener('click',async()=>{
    if(rec || dialog.open || !encodes?.[state.recFps]) return;
    // Read once: every file of a run belongs to the same choices.
    const range=recWindow(), multi=state.multiExport, fps=state.recFps, file=state.audioFile;
    if(!state.hasTrack || !Number.isFinite(audio.duration)) return recStatus('Load a track first',true);
    const jobs=multi ? planBatch(state,{duration:audio.duration,range}).filter(o=>o.valid) : [];
    if(multi ? !jobs.length : !(range.to>range.from))
      return recStatus('End must come after the start',true);
    const name=fileBase();
    const controller=new AbortController(), {signal}=controller;
    const stop=()=>controller.abort();
    const bar=dialog.querySelector('progress');
    bar.removeAttribute('value');
    dialog.querySelector('button').onclick=stop;
    dialog.oncancel=e=>{e.preventDefault(); stop();};
    audio.addEventListener('emptied',stop);   // the next file would be another song's
    forget();
    release();
    heading.textContent='Rendering MP4';
    const time=$('exportTime');
    time.textContent='';
    let first=null, painted=-Infinity;
    const progress=v=>{
      bar.value=v;
      const now=performance.now();
      if(v>0) first??={v,at:now};
      if(now-painted<1000 && v<1) return;    // more often would only flicker
      painted=now;
      time.textContent=exportTime(v,first?(now-first.at)/1000:0,first?.v);
    };
    dialog.showModal();
    let letGo=()=>{};
    try{
      // Once for all the files, which are then made of the same.
      await prepareTake({signal,say:text=>{ heading.textContent=text; }});
      letGo=hold('export');
      const lacking=noted();
      if(heading.textContent!=='Rendering MP4') heading.textContent='Rendering MP4';
      const {makeMP4}=await import('./mp4.js');
      const render=(span,progress)=>makeMP4(span,fps,signal,progress);
      if(!multi){
        const blob=await render(range,progress);
        save(blob,'video/mp4');
        recStatus(`Saved MP4 · ${megabytes(blob)}`+lacking,!!lacking);
      }else{
        // Not imported above: render.js imports this module.
        const {withFormat}=await import('../render/render.js');
        const {saved,failed,cancelled}=await runBatch(jobs,{signal,progress,
          starting(job,i,count){
            heading.textContent=`Rendering ${i+1} of ${count} · ${job.label}`;
            recStatus(heading.textContent);
          },
          render:(job,progress)=>withFormat(job.format,()=>render(job,progress)),
          save(job,blob){
            const filename=`${name} ${job.tag}.mp4`;
            save(blob,'video/mp4',filename);
            if(file===state.audioFile) offer(blob,filename);
          }});
        const report=[
          cancelled && 'Export cancelled.',
          saved.length && `Saved ${saved.map(j=>j.label).join(' and ')}${lacking||'.'}`,
          ...failed.map(({job,error})=>`${job.label} failed: ${error.message}`)
        ].filter(Boolean).join(' ');
        recStatus(report||'Export cancelled',cancelled||failed.length>0||!!lacking);
      }
    }catch(error){
      if(!signal.aborted) $('otherWays').open=true;     // where that recording is
      recStatus(signal.aborted?'Export cancelled':`MP4 failed: ${error.message} Try real-time recording.`,true);
    }finally{
      audio.removeEventListener('emptied',stop);
      dialog.close();
      letGo();
    }
  });

  $('tMulti').checked=state.multiExport;
  $('tMulti').addEventListener('change',e=>{ state.multiExport=e.target.checked; summary(); });
  for(const {key} of OUTPUTS){
    $(key).value=state[key];
    $(key).addEventListener('change',e=>{ state[key]=e.target.value; summary(); });
  }

  const paintFps=()=>document.querySelectorAll('#fpsSeg button')
    .forEach(x=>x.classList.toggle('on',+x.dataset.fps===state.recFps));
  document.querySelectorAll('#fpsSeg button').forEach(b=>{
    b.addEventListener('click',()=>{
      if(rec) return;                // switching mid-take would desync the stream
      state.recFps=+b.dataset.fps;
      paintFps();
      summary();
    });
  });
  paintFps();                        // reflect a restored preference

  btn.addEventListener('click',()=>startRecording(state.recFps));

  // Folded away unless it is the only way to a file.
  const other=$('otherWays');
  const settled=()=>{
    if(!encodes[30] && !encodes[60]) other.open=true;
    summary();
  };
  if(encodes) settled();
  else probeMP4().then(found=>{ encodes=found; settled(); });
  if(canRecord && extFor(bestMime())!=='mp4') $('recHint').append(' It saves a WebM file here, not MP4.');
  other.querySelector('summary').addEventListener('click',e=>{ if(rec) e.preventDefault(); });

  /* --- in / out points --- */
  const rangeRow=$('recRangeRow'), fromIn=$('recFrom'), toIn=$('recTo');
  const paintRange=()=>{
    summary();
    rangeRow.hidden=!state.recRange;
    fromIn.value=fmtTime(state.recFrom);
    toIn.value=state.recTo?fmtTime(state.recTo):'';
    if(rec) return;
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
      state.recRange=true;
      custom=false;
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
    if(rec) return;
    forget();
    state.recRange=custom=false;
    paintRange();
  };
  $('shortClip').onclick=()=>{
    if(rec) return;
    forget();
    state.recFrom=Math.max(0,Math.floor(Math.min(audio.currentTime,audio.duration-10)));
    state.recTo=state.recFrom+10;
    state.recRange=true;
    custom=false;
    paintRange();
  };
  $('customRange').onclick=()=>{
    if(rec) return;
    forget();
    state.recRange=custom=true;
    paintRange();
  };
  // Another song starts over, from outside this panel.
  document.addEventListener('vb:range',()=>{ forget(); custom=false; paintRange(); });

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
