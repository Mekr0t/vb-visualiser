import {looks,lookValues} from './looks.js';
import {arrange} from './arrange.js';
import {initTimeline} from './timeline.js';
import { THEMES, MODES, DEPTH_MODES, LYRIC_FONTS, LYRIC_ANIMS, reduceMotion } from './config.js';
import {ART_MODES} from './config.js';
import {artScene} from './art.js';
import {depthScene} from './depth.js';
import { state } from './state.js';
import { $, loadImageFile, fmtTime, isAudioFile, isVideoFile } from './utils.js';
import { video, videoReady, loadVideo, setVideoRate, initVideoBg, onVideoStatus } from './videobg.js';
import { audio, graph, ensureAudioGraph, loadFile, setStatus } from './audio.js';
import { buildCustomBg, refreshArt, reframeBackgrounds } from './assets.js';
import { onPaletteChange } from './palette.js';
import { lyr, fetchFromLRCLIB, clearLyrics, ingestLrcFile, ingestLyricsText, openLyricsModal, closeLyricsModal, runModalSearch, lyrStatus, restoreSync, saveSync, onLyricsChange, wordsFullyTimed,
estimateWordTimes, countEstimated, snapWordsToOnsets } from './lyrics.js';
import { getOnsets, clearOnsetCache } from './onsets.js';
import { initEditor, openEditor, closeEditor, isEditorOpen, stampCursor, paintPlayhead, moveEditorCursor } from './editor.js';
import { initRecorder, isRecording, stopRecording } from './recorder.js';
import { buildSpokeColors, startRenderLoop, setIntroStyle } from './render.js';
import { sculpture } from './sculpture.js';
import { optics } from './optics.js';
import {prepareDirector,currentShot} from './director.js';
import { loadPrefs, savePrefs, queueSavePrefs, clearPrefs } from './prefs.js';
import { DEMO, demoBlocks, demoRefuse, initDemo, sampleTrack } from './demo.js';
import {readProject,initProjects,startProject,leaveProject,queueProject} from './projects.js';

/* ---------------- saved settings ----------------
   Must run before anything below: every section forces its controls back in
   line with `state` on load, so restoring into `state` first means the whole
   UI picks the saved values up without any extra wiring.
   render.js built its theme caches at import time, so rebuild them here. */
loadPrefs();
let restored=DEMO.enabled?null:await readProject();
let fromLibrary=!!restored;
buildSpokeColors();

/* ---------------- file picking ---------------- */
const dz=$('dropzone'), fi=$('fileInput');

// The LRCLIB lookup needs the duration *and* the final title/artist, which
// arrive from two independent async sources. Waiting on both beats guessing a
// delay — a slow tag read used to mean searching for the filename instead.
let metaReady=false, tagsSettled=false;
let sampleFile=null;
let smartStart=false, pendingDraft=null;
for(const option of $('launchChoice').children) option.onclick=()=>{
  smartStart=option.dataset.launch==='smart';
  setIntroStyle(smartStart?'Liquid Chrome':null);
  $('welcome').textContent=smartStart?'Example · Liquid Chrome':'Live style preview';
  paintLook();
  for(const other of $('launchChoice').children)
    other.setAttribute('aria-pressed',String(other===option));
};
const project=$('projectName');
project.addEventListener('keydown',e=>{ if(e.key==='Enter') project.blur(); });
project.addEventListener('change',()=>{ project.value=project.value.trim(); });
function showStart(visible){
  if(!visible) setIntroStyle(null);
  $('smartCreate').hidden=visible;
  $('welcome').hidden=!visible || DEMO.enabled;
  $('startPanel').hidden=$('welcome').hidden;
  document.body.classList.toggle('starting',visible && !DEMO.enabled);
  $('nextSteps').hidden=visible;
}
showStart(true);
for(const id of ['startAudio','replaceSample','exportPick']){
  $(id).onclick=()=>{if(!DEMO.enabled) fi.click();};
}
$('startSample').onclick=async()=>{
  const button=$('startSample'), before=state.audioFile;
  button.disabled=true;
  button.textContent='Loading sample…';
  try{
    const {file,text}=await sampleTrack();
    if(state.audioFile!==before) return;
    sampleFile=file;
    handleTrackFile(file);
    if(text && !lyr.loaded){
      ingestLyricsText(text,'sample');
      if(!state.lyrics) $('tLyrics').click();
    }
  }catch{
    if(state.audioFile===before) setStatus('Sample unavailable. Choose a song from your device.',true);
  }finally{
    button.disabled=false;
    button.textContent='Try a sample with lyrics';
  }
};

// Central entry point for a new track: reset lyrics, then load.
// The LRCLIB auto-fetch waits on both signals tracked below.
// Nothing is reset until the file is known to be loadable — otherwise
// picking the wrong file would silently throw away loaded lyrics.
function handleTrackFile(f){
  if(!f) return;
  if(!isAudioFile(f)){
    setStatus(`"${f.name}" isn't an audio file`,true);
    return;
  }
  if(state.hasTrack) saveSync();
  leaveProject();
  fromLibrary=false;
  restored=null;
  metaReady=false; tagsSettled=false;
  pendingDraft=smartStart && !$('startPanel').hidden ? f : null;
  if(state.hasTrack) project.value='';
  clearOnsetCache();     // onsets belong to the track that was analysed
  if(state.hasTrack){
    clearLyrics();
    lyr.offsetMs=0;
    $('lyrOff').value=0;
    $('lyrOffVal').textContent='0.00 s';
  }
  state.recFrom=state.recTo=0;
  state.recRange=false;
  $('tRecRange').checked=false;
  $('tRecRange').dispatchEvent(new Event('change'));
  loadFile(f);
}

// Same path as the upload button — see applyBackgroundImage. A dropped image
// used to skip the framing reset and leave its controls hidden, so it silently
// inherited the previous picture's crop with no way to see or undo it.
function useAsBackground(f){
  loadImageFile(f, img=>{
    applyBackgroundImage(img);
    setStatus('Background set from '+f.name);
  });
}

dz.addEventListener('click',()=>fi.click());
dz.addEventListener('keydown',e=>{if(e.key==='Enter'||e.key===' '){e.preventDefault();fi.click();}});
/* Every file input is drained after use. A file input only fires 'change' when
   its value actually changes, so without this, picking the same file twice —
   reloading a track after clearing its lyrics, say — is silently inert. Take
   the File first: clearing the input doesn't invalidate a reference already
   held, but it does empty the list. */
function takeFile(input){
  const f=input.files[0];
  input.value='';
  return f;
}
fi.addEventListener('change',()=>handleTrackFile(takeFile(fi)));

// whole-app drag & drop
let dragDepth=0;
document.addEventListener('dragenter',e=>{
  e.preventDefault();
  dragDepth++;
  dz.classList.add('drag');
});
document.addEventListener('dragover',e=>e.preventDefault());
document.addEventListener('dragleave',e=>{
  e.preventDefault();
  dragDepth=Math.max(0,dragDepth-1);
  if(dragDepth===0) dz.classList.remove('drag');
});
document.addEventListener('drop',e=>{
  dragDepth=0;
  dz.classList.remove('drag');
  if($('exportDialog').open){e.preventDefault();return;}
  const dt=e.dataTransfer;
  const f=dt && dt.files[0];
  if(!f){
    /* Not a file. preventDefault() used to run before we knew that, and
       preventDefault anywhere in the propagation path cancels a field's own
       insertion — so dragging selected lyrics into the paste box, the one
       control that exists to receive them, silently did nothing at all.
       Text dropped into a field stays the browser's business; text dropped
       anywhere else can only have been meant for the app, so take it as
       lyrics rather than discarding it. */
    if(e.target instanceof Element && e.target.closest('textarea,input')) return;
    const text=dt ? dt.getData('text/plain') : '';
    if(!text.trim()) return;
    e.preventDefault();
    if(demoBlocks('lyrics')){ demoRefuse('lyrics'); return; }
    ingestLyricsText(text,'dropped text');
    return;
  }
  e.preventDefault();
  // Route by what the file actually is. Anything unrecognised says so rather
  // than disappearing into a silent early return.
  // Video is tested before audio: .webm and .ogg are containers that can hold
  // either, and the audio extension list claims them.
  if(/\.(lrc|txt)$/i.test(f.name)){
    if(demoBlocks('lyrics')) return demoRefuse('lyrics');
    ingestLrcFile(f);
  }
  else if(isVideoFile(f)) useAsVideoBg(f);
  else if(isAudioFile(f)){
    if(demoBlocks('audio')) return demoRefuse('audio');
    handleTrackFile(f);
  }
  else if(f.type.startsWith('image')) useAsBackground(f);
  else setStatus(`Can't use "${f.name}" — drop audio, video, an image, or a .lrc`,true);
});

/* ---------------- meta inputs ---------------- */
$('titleInput').addEventListener('input',e=>state.title=e.target.value);
$('artistInput').addEventListener('input',e=>state.artist=e.target.value);
// The value is hardcoded in the markup, so a restored watermark has to be
// pushed back into the field — otherwise the canvas shows the saved handle
// while the box shows "VB", and the next keystroke clobbers it.
$('wmInput').value=state.wmText;
$('wmInput').addEventListener('input',e=>state.wmText=e.target.value);

/* ---------------- transport ---------------- */
const playBtn=$('playBtn');
function setPlayIcon(playing){
  $('iconPlay').style.display=playing?'none':'block';
  $('iconPause').style.display=playing?'block':'none';
  playBtn.setAttribute('aria-label',playing?'Pause':'Play');
}
playBtn.addEventListener('click',()=>{
  if(!state.hasTrack) { fi.click(); return; }
  ensureAudioGraph(); graph.actx.resume();
  audio.paused?audio.play():audio.pause();
});
audio.addEventListener('play',()=>setPlayIcon(true));
audio.addEventListener('pause',()=>setPlayIcon(false));
audio.addEventListener('ended',()=>setPlayIcon(false));

const seek=$('seek'); let seeking=false;
const energy=$('energy'), direction=$('direction');
function paintDirection(){
  const scene=state.director && currentShot(state.audioFile,audio.currentTime);
  if(scene && !energy.hidden)
    direction.textContent=state.safe||reduceMotion?'Camera paused for reduced motion':scene.label+' · Markers show energy jumps';
}
async function updateDirector(){
  const file=state.audioFile;
  energy.hidden=true;
  direction.hidden=!state.director;
  direction.textContent=file?'Analysing track…':'Load a track for automatic camera moves';
  if(!file) return;
  try{
    const plan=await prepareDirector(file);
    if(file!==state.audioFile) return;
    energy.width=Math.min(12000,Math.max(1000,plan.wave.length*4));
    const c=energy.getContext('2d'), {width:w,height:h}=energy;
    c.clearRect(0,0,w,h);
    const bins=w/4;
    for(let i=0;i<bins;i++){
      const bin=Math.floor(i*plan.wave.length/bins);
      let level=plan.wave[bin];
      for(let j=bin+1;j<(i+1)*plan.wave.length/bins;j++) level=Math.max(level,plan.wave[j]);
      const size=4+(h-8)*level;
      c.fillStyle=plan.energy[bin]>.67?'#d9a44a':'#80848f';
      c.fillRect(i*4,(h-size)/2,3,size);
    }
    c.fillStyle='#fff';
    if(state.director) for(const cut of plan.cuts) c.fillRect(w*cut/plan.duration,0,3,h);
    energy.hidden=false;
    paintDirection();
  }catch{
    if(file===state.audioFile) direction.textContent='Audio analysis failed. Turn off Director to export.';
  }
}
$('director').checked=state.director;
$('director').addEventListener('change',e=>{state.director=e.target.checked;updateDirector();});
audio.addEventListener('loadedmetadata',updateDirector);
$('tSafe').addEventListener('change',()=>queueMicrotask(paintDirection));
updateDirector();
seek.addEventListener('input',()=>{
  seeking=true;
  if(audio.duration>0) audio.currentTime=seek.value/seek.max*audio.duration;
});
seek.addEventListener('change',()=>{
  if(audio.duration>0) audio.currentTime=seek.value/seek.max*audio.duration;
  seeking=false;
});
audio.addEventListener('timeupdate',()=>{
  if(!seeking && audio.duration>0) seek.value=audio.currentTime/audio.duration*seek.max;
  $('timeLabel').textContent=fmtTime(audio.currentTime)+' / '+fmtTime(audio.duration);
  paintDirection();
  paintPlayhead();
});
function tryAutoFetchLyrics(){
  // The demo ships its own lyrics. Relying on `lyr.loaded` alone would be a race
  // against the tag read, so it's stated outright.
  if(DEMO.enabled || fromLibrary || state.audioFile===sampleFile) return;
  if(!metaReady || !tagsSettled) return;
  if(!state.hasTrack || lyr.loaded) return;
  // Hand-synced work beats anything the auto-fetch would find, so a saved
  // sync for this exact file wins and the network call is skipped entirely.
  if(restoreSync()){
    lyrStatus(`Restored your saved sync (${lyr.lines.length} lines)`);
    return;
  }
  fetchFromLRCLIB();
}
audio.addEventListener('loadedmetadata',()=>{
  showStart(false);
  project.placeholder=state.fileName?.replace(/\.[^.]+$/,'')||'Untitled project';
  const sample=state.audioFile===sampleFile;
  $('trackName').textContent=sample?'Sample track':state.audioFile?.name||'';
  $('replaceSample').hidden=!sample;
  if(sample && lyr.timed.length) audio.currentTime=Math.max(0,lyr.timed[0].time);
  if(lyr.plain && !lyr.edited && lyr.loaded)
    ingestLyricsText(lyr.lines.map(l=>l.text).join('\n'),lyr.source);
  paintLyricJump();
  $('timeLabel').textContent='0:00 / '+fmtTime(audio.duration);
  $('trackSummary').textContent=state.audioFile?.name||'';
  $('pickLabel').textContent='Change audio';
  $('pickHint').hidden=true;
  $('sec-track').open=activeTool==='track';
  metaReady=true;
  tryAutoFetchLyrics();
  if(pendingDraft && pendingDraft===state.audioFile){
    pendingDraft=null;
    showTool('style');
    $('smartCreate').click();
  }
});
audio.addEventListener('error',()=>{
  metaReady=false;
  $('player').classList.remove('loaded');
  showStart(true);
  setStatus(DEMO.enabled?'Could not play the demo track.':'Cannot play this file. Try another MP3 or WAV.',true);
});
audio.addEventListener('vb:tagsdone',()=>{
  tagsSettled=true;
  tryAutoFetchLyrics();
});

/* ---------------- mode & themes ---------------- */
function setMode(m){
  state.mode=m;
  document.querySelectorAll('#modeSeg button').forEach(b=>b.classList.toggle('on',b.dataset.mode===m));
  // Only meaningful in Type mode, so it doesn't sit there confusing the others.
  $('typeSourceField').hidden = m!=='type';
  queueSavePrefs();
  paintSectionSummaries();   // buttons don't fire the console's input/change hook
}
$('typeSource').value=state.typeSource;
$('typeSource').addEventListener('change',e=>state.typeSource=e.target.value);
document.querySelectorAll('#modeSeg button').forEach(b=>b.addEventListener('click',()=>setMode(b.dataset.mode)));
// The markup hardcodes Bars as active; repaint for a saved mode. Painting
// directly rather than via setMode so merely booting doesn't write prefs.
document.querySelectorAll('#modeSeg button')
  .forEach(b=>b.classList.toggle('on',b.dataset.mode===state.mode));
$('typeSourceField').hidden = state.mode!=='type';

// Mode stays clickable while the visualiser is off — you may well be setting
// it up before switching back on — but it's dimmed to show it isn't doing
// anything right now.
function paintVisualiser(){
  $('tVisualiser').checked=state.visualiser;
  $('modeSeg').classList.toggle('inert',!state.visualiser);
  paintSectionSummaries();
}
$('tVisualiser').addEventListener('change',e=>{
  state.visualiser=e.target.checked;
  paintVisualiser();
});
paintVisualiser();

const themeRow=$('themeRow');
Object.entries(THEMES).forEach(([key,t])=>{
  const b=document.createElement('button');
  b.className='theme-btn';
  b.dataset.theme=key;
  b.innerHTML=`<span class="sw"></span>${t.label}`;
  b.addEventListener('click',()=>setTheme(key));
  themeRow.appendChild(b);
});

// Auto and Custom change under us, so the swatches are painted from the live
// theme objects rather than baked into the markup once.
function paintThemes(){
  document.querySelectorAll('.theme-btn').forEach(b=>{
    const t=THEMES[b.dataset.theme];
    b.classList.toggle('on',b.dataset.theme===state.theme);
    b.classList.toggle('pending',t.dynamic==='auto'&&!t.ready);
    b.querySelector('.sw').style.background=
      `linear-gradient(135deg,${t.accents[0]},${t.accents[1]})`;
  });
  const t=THEMES[state.theme];
  $('themeHint').textContent =
    t.dynamic==='auto'
      ? (t.ready ? (t.mono?'Taken from the cover art — it reads as monochrome.'
                         :'Taken from the cover art.')
                 : 'Load a track with cover art, or upload one, and this follows it.')
      : t.dynamic==='custom' ? 'Your colours. Accents run brightest to darkest.' : '';
  $('customColors').hidden = t.dynamic!=='custom';
}

function setTheme(k){
  state.theme=k;
  buildSpokeColors();
  paintThemes();
  queueSavePrefs();
  paintSectionSummaries();
}

/* --- custom theme pickers --- */
const ccInputs=[$('cc0'),$('cc1'),$('cc2')], ccBg=$('ccBg');
function syncCustomToTheme(){
  THEMES.custom.accents=state.customAccents.slice();
  THEMES.custom.bg=state.customBgColor;
  ccInputs.forEach((el,i)=>el.value=state.customAccents[i]);
  ccBg.value=state.customBgColor;
  if(state.theme==='custom') buildSpokeColors();
  paintThemes();
}
ccInputs.forEach((el,i)=>el.addEventListener('input',e=>{
  state.customAccents[i]=e.target.value;
  syncCustomToTheme();
}));
ccBg.addEventListener('input',e=>{ state.customBgColor=e.target.value; syncCustomToTheme(); });

// Seeds the pickers from whatever the cover art produced, so Auto becomes a
// starting point you can edit rather than an all-or-nothing switch.
$('ccFromArt').addEventListener('click',()=>{
  const a=THEMES.auto;
  if(!a.ready){ $('themeHint').textContent='No cover art to sample yet.'; return; }
  state.customAccents=a.accents.slice();
  state.customBgColor=a.bg;
  syncCustomToTheme();
  queueSavePrefs();
});

// Re-derived whenever the cover art changes. Cover framing applies to ID3 art
// too, not just uploads, so its controls follow whether any art exists at all.
onPaletteChange(()=>{
  if(state.theme==='auto') buildSpokeColors();
  paintThemes();
  showFraming('coverFrameCtl', !!state.art);
});

syncCustomToTheme();
paintThemes();

/* ---------------- lyrics controls ---------------- */
$('tLyrics').checked=state.lyrics;
$('tLyrics').addEventListener('change',e=>state.lyrics=e.target.checked);
function firstLyric(){
  return lyr.timed.find(line=>line.text.trim() && line.time-lyr.offsetMs/1000<audio.duration);
}
function paintLyricJump(){
  $('lyricJump').textContent=firstLyric()?(state.lyrics?'Play first line':'Show lyrics')
    :lyr.loaded?'Check timing':'Add lyrics';
}
onLyricsChange(paintLyricJump);
$('tLyrics').addEventListener('change',paintLyricJump);
$('lyrOff').addEventListener('input',()=>queueMicrotask(paintLyricJump));
$('lyricJump').onclick=()=>{
  const first=firstLyric();
  if(!first){
    showTool('lyrics');
    $('tLyrics').focus({preventScroll:true});
    return;
  }
  if(!state.lyrics) $('tLyrics').click();
  audio.currentTime=Math.max(0,first.time-lyr.offsetMs/1000-.15);
  if(audio.paused) playBtn.click();
};
// Opens the search popup instead of blindly re-fetching — lets you pick
// a different match when the auto-fetch found nothing, or found the wrong song.
$('lyrFetchBtn').addEventListener('click',()=>{
  const q=((state.artist && state.artist!=='Unknown artist')?state.artist+' ':'')+(state.title||'');
  openLyricsModal(q.trim());
  runModalSearch(q.trim());
});

$('lyrModalClose').addEventListener('click',closeLyricsModal);
$('lyrModal').addEventListener('click',e=>{ if(e.target.id==='lyrModal') closeLyricsModal(); });
$('lyrModalSearchBtn').addEventListener('click',()=>runModalSearch($('lyrModalQuery').value));
$('lyrModalQuery').addEventListener('keydown',e=>{
  if(e.key==='Enter'){ e.preventDefault(); runModalSearch(e.target.value); }
});

const lyrAnimSel=$('lyrAnim');
Object.entries(LYRIC_ANIMS).forEach(([key,a])=>{
  const o=document.createElement('option');
  o.value=key; o.textContent=a.label;
  lyrAnimSel.appendChild(o);
});
// The word-based effects can't run without per-word timings, so say so rather
// than letting someone pick one and see nothing change.
function paintAnimHint(){
  const a=LYRIC_ANIMS[state.lyrAnim]||LYRIC_ANIMS.none;
  const haveWords=lyr.lines.some(l=>wordsFullyTimed(l));
  const est=countEstimated();
  $('quickTiming').hidden=!lyr.loaded || lyr.plain || haveWords ||
    !['poster','roll','phrase','satellite','editorial','depth','stamp','mirror','offset'].includes(state.lyrAnim);
  $('lyrAnimHint').textContent = state.lyrAnim==='depth'
    ? 'Across all cuts. Add word timings for 3D words. Syllables are estimated unless timestamped inside a word.'
    : state.lyrAnim==='satellite'
    ? 'Knot and Alloy wrap the line in 3D. Estimate word timings for a solo word in front.'
    : state.lyrAnim==='stills'
    ? 'Full lines fade in over the landscape. Word timings pulse the divider.'
    : ['poster','roll','editorial','stamp','mirror','offset'].includes(state.lyrAnim)
    ? (haveWords?'Moves with timed words. Lines without word timings enter as a block.'
       :'Estimate word timings below for individual moves. Otherwise whole lines animate.')
    : state.lyrAnim==='phrase'
    ? 'Shows short phrases with word timings. Otherwise shows one full line.'
    : !a.word
    ? (state.lyrAnim==='sweep'
        ? 'Fills each line as it plays — follows word timings when the line has them.'
        : 'The active line is drawn plain.')
    : haveWords
      ? (est ? `Driven by word timings — ${est} line${est===1?'':'s'} estimated.`
             : 'Driven by word timings.')
      : 'Needs word timings — estimate them below, or tap them in Edit & sync (Words).';
  $('lyrAnimHint').classList.toggle('warn', !!a.word && !haveWords);
  // Estimation needs real line timings to divide up; there's nothing honest
  // to do with lyrics whose line timing was itself approximated.
  const btn=$('lyrEstimateBtn');
  btn.disabled = !lyr.loaded || lyr.plain;
  btn.textContent = est ? 'Re-estimate word timings' : 'Estimate word timings';
}
lyrAnimSel.value=state.lyrAnim;
lyrAnimSel.addEventListener('change',e=>{ state.lyrAnim=e.target.value; paintAnimHint(); });
onLyricsChange(paintAnimHint);
paintAnimHint();

$('lyrOff').addEventListener('input',e=>{
  lyr.offsetMs=+e.target.value;
  $('lyrOffVal').textContent=(lyr.offsetMs/1000).toFixed(2)+' s';
});
$('lyrOff').value=lyr.offsetMs;
$('lyrOffVal').textContent='0.00 s';

// Syllable weighting places the words; the audio pass then pulls them onto
// what the singer actually did. The second pass wins on held notes and tempo
// changes but can be misled by ad-libs and hard melisma, so which passes run
// is a choice rather than a fixed pipeline.
let estimating=false;
function paintEstMode(){
  document.querySelectorAll('#estModeSeg button')
    .forEach(b=>b.classList.toggle('on',b.dataset.mode===state.estimateMode));
  $('estModeHint').textContent = state.estimateMode==='audio'
    ? 'Snaps to the vocal in the recording. Best on most lines; ad-libs and heavy melisma can throw it.'
    : 'Word lengths only — instant, and evenly paced. Steadier when the audio pass gets a line wrong.';
}
document.querySelectorAll('#estModeSeg button').forEach(b=>{
  b.addEventListener('click',()=>{
    if(estimating) return;
    state.estimateMode=b.dataset.mode;
    paintEstMode();
    queueSavePrefs();
  });
});
paintEstMode();
$('quickTiming').addEventListener('click',()=>$('lyrEstimateBtn').click());

$('lyrEstimateBtn').addEventListener('click',async()=>{
  if(estimating) return;
  if(!lyr.loaded){ lyrStatus('Load some lyrics first',true); return; }
  if(lyr.plain){
    lyrStatus('Line timing is approximated — estimating words inside it would only compound the guess',true);
    return;
  }

  const n=estimateWordTimes();
  if(!n && !countEstimated()){
    lyrStatus('Every line already has real word timings');
    paintAnimHint();
    return;
  }
  paintAnimHint();

  if(state.estimateMode!=='audio'){
    lyrStatus(`Estimated ${n} line${n===1?'':'s'} from syllables`);
    return;
  }
  if(!state.audioFile){
    lyrStatus(`Estimated ${n} line${n===1?'':'s'} from syllables — load the track to refine against the audio`,true);
    return;
  }

  estimating=true;
  const btn=$('lyrEstimateBtn');
  const label=btn.textContent;
  btn.disabled=true; btn.textContent='Analysing audio…';
  lyrStatus(`Estimated ${n} line${n===1?'':'s'} — analysing the vocal for onsets…`);
  try{
    const onsets=await getOnsets(state.audioFile);
    const refined=snapWordsToOnsets(onsets);
    // Edit & sync is hidden in the demo, so don't send anyone looking for it.
    const check = DEMO.enabled ? '' : ' — check them in Edit & sync';
    lyrStatus(refined
      ? `Snapped ${refined} line${refined===1?'':'s'} to ${onsets.times.length} vocal onsets${check}`
      : `Estimated ${n} line${n===1?'':'s'}; the audio didn't shift anything`);
  }catch(err){
    lyrStatus(`Estimated ${n} line${n===1?'':'s'} from syllables — audio analysis failed (${err.message})`,true);
  }finally{
    estimating=false;
    btn.disabled=false; btn.textContent=label;
    paintAnimHint();
  }
});

initEditor();
$('lyrEditBtn').addEventListener('click',openEditor);

$('lrcFileBtn').addEventListener('click',()=>$('lrcInput').click());
$('lrcInput').addEventListener('change',e=>ingestLrcFile(takeFile(e.target)));

$('lrcPasteBtn').addEventListener('click',()=>{
  const area=$('lrcPasteArea'), apply=$('lrcApplyBtn');
  const show=area.hasAttribute('hidden');
  area.toggleAttribute('hidden',!show);
  apply.toggleAttribute('hidden',!show);
  if(show) area.focus();
});
$('lrcApplyBtn').addEventListener('click',()=>{
  ingestLyricsText($('lrcPasteArea').value,'pasted');
  $('lrcPasteArea').setAttribute('hidden','');
  $('lrcApplyBtn').setAttribute('hidden','');
});

function nudgeOffset(ms){
  // Clamp read off the slider so the [ ] keys can always reach its full range.
  const lim=+$('lyrOff').max||3000;
  lyr.offsetMs=Math.max(-lim,Math.min(lim,lyr.offsetMs+ms));
  $('lyrOff').value=lyr.offsetMs;
  $('lyrOffVal').textContent=(lyr.offsetMs/1000).toFixed(2)+' s';
}

/* ---------------- lyric typography ---------------- */
// A webfont is only fetched once something in the DOM uses it, and assigning
// ctx.font does NOT count — canvas silently draws in a fallback face instead.
// Force the downloads so picking a font shows the real thing right away.
function preloadLyricFonts(){
  if(!document.fonts) return;
  for(const f of Object.values(LYRIC_FONTS)){
    const fam=f.stack.split(',')[0].trim();
    if(!fam.startsWith('"')) continue;          // system stacks need no fetch
    document.fonts.load(`${f.active} 54px ${fam}`).catch(()=>{});
    if(f.ghost!==f.active) document.fonts.load(`${f.ghost} 34px ${fam}`).catch(()=>{});
  }
}
preloadLyricFonts();

const lyrFontSel=$('lyrFont');
Object.entries(LYRIC_FONTS).forEach(([key,f])=>{
  const o=document.createElement('option');
  o.value=key;
  o.textContent=f.label;
  o.style.fontFamily=f.stack;   // preview the face in the dropdown itself
  lyrFontSel.appendChild(o);
});
lyrFontSel.value=state.lyrFont;
lyrFontSel.addEventListener('change',e=>state.lyrFont=e.target.value);

const lyrColor=$('lyrColor'), lyrThemeColor=$('tLyrThemeColor');
// The swatch is meaningless while the theme is driving the colour, so grey it
// out rather than letting it show a value that isn't being used.
function syncColorEnabled(){ lyrColor.disabled=state.lyrThemeColor; }
lyrColor.value=state.lyrColor;
lyrThemeColor.checked=state.lyrThemeColor;
syncColorEnabled();
lyrColor.addEventListener('input',e=>state.lyrColor=e.target.value);
lyrThemeColor.addEventListener('change',e=>{
  state.lyrThemeColor=e.target.checked;
  syncColorEnabled();
});

$('tLyrCaps').checked=state.lyrCaps;
$('tLyrCaps').addEventListener('change',e=>state.lyrCaps=e.target.checked);

// Same refresh-desync guard as the other sliders: force DOM back to state.
[['lyrSize','lyrSizeVal','lyrSize'],
 ['lyrPos','lyrPosVal','lyrPos'],
 ['lyrOutline','lyrOutlineVal','lyrOutline'],
 ['fxTrails','fxTrailsVal','fxTrails'],
 ['fxZoom','fxZoomVal','fxZoom'],
 ['fxGlitch','fxGlitchVal','fxGlitch'],
 ['fxVignette','fxVignetteVal','fxVignette'],
 ['fxGrain','fxGrainVal','fxGrain']].forEach(([id,valId,key])=>{
  const el=$(id), out=$(valId);
  el.value=state[key];
  out.textContent=state[key]+'%';
  el.addEventListener('input',e=>{
    state[key]=+e.target.value;
    out.textContent=state[key]+'%';
  });
});

/* ---------------- layer toggles ---------------- */
// Some browsers restore a checkbox's last checked state on refresh
// without firing 'change', which would leave it out of sync with state
// (which always starts from these defaults). Force every toggle back in
// line with state on load, same fix as the sliders below.
$('tFlash').checked=state.flash;
$('tParticles').checked=state.particles;
$('tShake').checked=state.shake;
$('tCard').checked=state.card;
$('tArtBg').checked=state.artBg;
$('tWm').checked=state.wm;
$('tSafe').checked=state.safe;
$('tFlash').addEventListener('change',e=>state.flash=e.target.checked);
$('tParticles').addEventListener('change',e=>state.particles=e.target.checked);
$('tShake').addEventListener('change',e=>state.shake=e.target.checked);
$('tCard').addEventListener('change',e=>state.card=e.target.checked);
$('tArtBg').addEventListener('change',e=>state.artBg=e.target.checked);
$('tWm').addEventListener('change',e=>state.wm=e.target.checked);
$('tSafe').addEventListener('change',e=>state.safe=e.target.checked);
$('sens').addEventListener('input',e=>{
  state.sensV=+e.target.value;
  $('sensVal').textContent=state.sensV+'%';
});
$('bgDark').addEventListener('input',e=>{
  state.bgDarkness=+e.target.value;
  $('bgDarkVal').textContent=state.bgDarkness+'%';
});
$('shakeInt').addEventListener('input',e=>{
  state.shakeIntensity=+e.target.value;
  $('shakeVal').textContent=state.shakeIntensity+'%';
});
// Some browsers restore a slider's last DOM position on refresh without
// firing 'input', which would leave the thumb out of sync with both the
// label and state (which always start from these defaults). Force all
// sliders back in line with state on load.
$('sens').value=state.sensV;
$('sensVal').textContent=state.sensV+'%';
$('bgDark').value=state.bgDarkness;
$('bgDarkVal').textContent=state.bgDarkness+'%';
$('shakeInt').value=state.shakeIntensity;
$('shakeVal').textContent=state.shakeIntensity+'%';

/* ---------------- custom assets ---------------- */
// Library projects restore images as well as toggles.
$('tCustomBg').checked=state.customBg;
$('tCoverArt').checked=state.useCustomArt;
/* --- framing for the two uploaded images --- */
// A crop belongs to the picture it was made for, so every new upload starts
// from a clean frame rather than inheriting the last one's zoom and pan.
function resetFraming(p){
  Object.assign(state,{[p+'Fit']:'cover',[p+'Zoom']:100,[p+'X']:0,[p+'Y']:0});
  // Through setVideoRate, not by assigning state.vidRate: that's the only
  // thing that touches video.playbackRate, and setting the state alone left
  // the buttons reading 1x while the clip carried on at 0.25x.
  if(p==='vid') setVideoRate(1);
  paintFraming(p);
  reframeBackgrounds();
}

function paintFraming(p){
  $(p+'Zoom').value=state[p+'Zoom'];
  $(p+'ZoomVal').textContent=state[p+'Zoom']+'%';
  $(p+'X').value=state[p+'X'];  $(p+'XVal').textContent=state[p+'X'];
  $(p+'Y').value=state[p+'Y'];  $(p+'YVal').textContent=state[p+'Y'];
  document.querySelectorAll('#'+p+'FitSeg button')
    .forEach(b=>b.classList.toggle('on',b.dataset.fit===state[p+'Fit']));
  // Panning does nothing when the whole image already fits, so don't offer it
  const panless = state[p+'Fit']==='contain' && state[p+'Zoom']<=100;
  $(p+'X').disabled=panless;
  $(p+'Y').disabled=panless;
  if(p==='vid'){
    document.querySelectorAll('#vidRateSeg button')
      .forEach(b=>b.classList.toggle('on',+b.dataset.rate===state.vidRate));
  }
}

function wireFraming(p){
  // Video is drawn live from the element, so only the prerendered image
  // backgrounds need rebuilding when their framing moves.
  const apply=()=>{ paintFraming(p); if(p!=='vid') reframeBackgrounds(); };
  ['Zoom','X','Y'].forEach(k=>{
    $(p+k).addEventListener('input',e=>{ state[p+k]=+e.target.value; apply(); });
  });
  document.querySelectorAll('#'+p+'FitSeg button').forEach(b=>{
    b.addEventListener('click',()=>{ state[p+'Fit']=b.dataset.fit; apply(); });
  });
  $(p+'FrameReset').addEventListener('click',()=>resetFraming(p));
  if(p==='vid'){
    document.querySelectorAll('#vidRateSeg button').forEach(b=>{
      b.addEventListener('click',()=>{ setVideoRate(+b.dataset.rate); paintFraming('vid'); });
    });
  }
  paintFraming(p);
}
wireFraming('bg');
wireFraming('cover');
wireFraming('vid');
// Declared, not assigned, so the palette hook below can call it whenever the
// art arrives regardless of where that lands relative to this section.
function showFraming(id,on){ $(id).hidden=!on; }

// Everything a new background image needs, wherever it came from. Both the
// picker and a drop go through here: the crop belongs to the picture it was
// made for, and the framing panel has to be showing or an inherited one can't
// even be seen, let alone reset.
function applyBackgroundImage(img){
  resetFraming('bg');
  buildCustomBg(img);
  state.customBg=true;
  $('tCustomBg').checked=true;
  showFraming('bgFrame',true);
  queueProject();
}
$('bgBtn').addEventListener('click',()=>$('bgInput').click());
$('bgInput').addEventListener('change',e=>{
  loadImageFile(takeFile(e.target), applyBackgroundImage);
});
$('tCustomBg').addEventListener('change',e=>{
  if(e.target.checked && !state.customBgCanvas){
    e.target.checked=false;
    $('bgInput').click();   // nothing uploaded yet — open the picker
    return;
  }
  state.customBg=e.target.checked;
});
/* --- video background --- */
onVideoStatus((msg,warn)=>{
  $('vidStatus').textContent=msg||'';
  $('vidStatus').classList.toggle('warn',!!warn);
});
function useAsVideoBg(file){
  resetFraming('vid');
  loadVideo(file,()=>{
    $('tVideoBg').checked=true;
    showFraming('vidFrameCtl',true);
    queueProject();
  });
}
$('vidBtn').addEventListener('click',()=>$('vidInput').click());
$('vidInput').addEventListener('change',e=>{ const f=takeFile(e.target); if(f) useAsVideoBg(f); });
$('tVideoBg').checked=state.videoBg;
$('tVideoBg').addEventListener('change',e=>{
  if(e.target.checked && !video.src){
    e.target.checked=false;
    $('vidInput').click();       // nothing loaded yet — open the picker
    return;
  }
  state.videoBg=e.target.checked;
  if(state.videoBg && !audio.paused) video.play().catch(()=>{});
  else video.pause();
});
initVideoBg();

$('coverBtn').addEventListener('click',()=>$('coverInput').click());
$('coverInput').addEventListener('change',e=>{
  loadImageFile(takeFile(e.target), img=>{
    state.customArt=img;
    state.useCustomArt=true;
    $('tCoverArt').checked=true;
    resetFraming('cover');
    refreshArt();
    showFraming('coverFrameCtl',true);
    queueProject();
  });
});
$('tCoverArt').addEventListener('change',e=>{
  if(e.target.checked && !state.customArt){
    e.target.checked=false;
    $('coverInput').click();
    return;
  }
  state.useCustomArt=e.target.checked;
  refreshArt();
});

/* ---------------- recording ---------------- */
initRecorder();
// Loading a different track mid-take would splice two songs into one file.
audio.addEventListener('emptied',()=>{ if(isRecording()) stopRecording(); });

/* ---------------- clean mode ---------------- */
const cleanHint=$('cleanHint');
let hintTimer=null;
$('cleanBtn').addEventListener('click',e=>{ e.stopPropagation(); enterClean(); });
let previewFocus;
function enterClean(){
  previewFocus=document.activeElement;
  document.body.classList.add('clean');
  $('stage').focus({preventScroll:true});
  cleanHint.classList.add('show');
  clearTimeout(hintTimer);
  hintTimer=setTimeout(()=>cleanHint.classList.remove('show'),2600);
}
function exitClean(){
  if(!document.body.classList.contains('clean')) return;
  document.body.classList.remove('clean');
  cleanHint.classList.remove('show');
  previewFocus?.focus({preventScroll:true});
}
// #stage is the whole viewport once the console is hidden, so this really is
// "tap anywhere" — #phone alone left a dead zone either side of the 9:16 frame.
$('stage').addEventListener('click',()=>{
  if(document.body.classList.contains('clean')) exitClean();
});

/* ---------------- keyboard ---------------- */
document.addEventListener('keydown',e=>{
  if($('exportDialog').open || $('projectsDialog').open) return;
  if(e.key==='Escape' && !$('lyrModal').hidden){ closeLyricsModal(); return; }
  if(e.key==='Escape' && isEditorOpen()){ closeEditor(); return; }
  /* A focused control owns the keys it already answers to. Claiming Space
     globally meant tabbing to any checkbox or button and pressing it played
     the track instead of activating what you focused — i.e. the whole console
     was unusable without a mouse. Each shortcut below now steps aside for
     whatever element would otherwise consume the same key. */
  const el=e.target, tag=el.tagName;
  const inputType = tag==='INPUT' ? el.type : '';
  // Text fields and <select> take letters, arrows, Enter and Space alike —
  // typing (or type-ahead) must never reach a shortcut.
  const typing = tag==='TEXTAREA' || tag==='SELECT'
    || (tag==='INPUT' && /^(text|search|number|email|url|password)$/.test(inputType));
  // Everything else that answers to Space or Enter by itself.
  const activatable = tag==='BUTTON' || tag==='SUMMARY' || tag==='A'
    || (tag==='INPUT' && /^(checkbox|radio|button|submit|file|color)$/.test(inputType))
    || el.getAttribute('role')==='button';
  // Sliders own the arrow keys — including the editor's own seek bar.
  const slider = tag==='INPUT' && inputType==='range';
  // Enter is the tap key while syncing — but never while editing a line's
  // words, and never in place of activating the button you're focused on.
  if(isEditorOpen() && e.key==='Enter' && !typing && !activatable){
    e.preventDefault(); stampCursor(); return;
  }
  if(typing || e.ctrlKey || e.metaKey || e.altKey) return;
  // With the editor open, keep the keys that help you sync (play/pause,
  // offset nudge) and drop the ones that would reshuffle the canvas mid-take.
  if(isEditorOpen()){
    if(e.code==='Space'){ if(activatable) return; e.preventDefault(); playBtn.click(); }
    else if(e.key==='['){ nudgeOffset(-100); }
    else if(e.key===']'){ nudgeOffset(+100); }
    // Reposition without stamping — the fix for a missed word, as opposed
    // to a mistimed one.
    else if(e.key==='ArrowRight' && !slider){ e.preventDefault(); moveEditorCursor(1); }
    else if(e.key==='ArrowLeft' && !slider){ e.preventDefault(); moveEditorCursor(-1); }
    return;
  }
  if(e.code==='Space'){
    if(activatable) return;      // let the focused control take it
    e.preventDefault(); playBtn.click();
  }
  else if(e.key==='m'||e.key==='M') setMode(MODES[(MODES.indexOf(state.mode)+1)%MODES.length]);
  else if(e.key==='t'||e.key==='T'){
    const keys=Object.keys(THEMES);
    setTheme(keys[(keys.indexOf(state.theme)+1)%keys.length]);
  }
  else if(e.key==='l'||e.key==='L'){
    state.lyrics=!state.lyrics;
    $('tLyrics').checked=state.lyrics;
    paintLyricJump();
    queueSavePrefs();
  }
  else if(e.key==='v'||e.key==='V'){
    state.visualiser=!state.visualiser;
    paintVisualiser();
    queueSavePrefs();
  }
  else if(e.key==='['){ nudgeOffset(-100); }
  else if(e.key===']'){ nudgeOffset(+100); }
  else if(e.key==='c'||e.key==='C'){
    document.body.classList.contains('clean')?exitClean():enterClean();
  }
  else if(e.key==='Escape') exitClean();
});

/* ---------------- collapsible sections ---------------- */
const sections=[...document.querySelectorAll('#console details.sec')];
sections.forEach(d=>{
  d.open=state.openSections.includes(d.id);
  d.addEventListener('toggle',()=>{
    state.openSections=sections.filter(x=>x.open).map(x=>x.id);
    queueSavePrefs();
  });
});

// A folded section should still say what's set inside it, or folding just
// hides information. Only for the ones where the answer isn't obvious from
// the canvas at a glance.
function paintSectionSummaries(){
  const f=LYRIC_FONTS[state.lyrFont];
  $('sumLyrStyle').textContent=`${f?f.label:''} · ${state.lyrSize}%`;
  const t=THEMES[state.theme];
  const mode=state.mode==='eclipse'?'Black Hole':state.mode.charAt(0).toUpperCase()+state.mode.slice(1);
  $('sumVisuals').textContent=`${state.visualiser?mode:'Off'} · ${t?t.label:''}`;
  $('sumBg').textContent = state.videoBg ? 'Video'
    : state.customBg ? 'Image'
    : state.artBg ? 'Album art'
    : 'None';
  const on=[['Trails',state.fxTrails],['Zoom',state.fxZoom],['Glitch',state.fxGlitch],
            ['Vignette',state.fxVignette],['Grain',state.fxGrain]]
    .filter(([,v])=>v>0).map(([n])=>n);
  $('sumFx').textContent = on.length ? on.join(' · ') : 'None';
}

/* ---------------- resizable console ---------------- */
const PANEL_MIN=240, PANEL_MAX=640, PANEL_DEFAULT=300;
const resizer=$('panelResize');

function applyPanelWidth(px,save=true){
  state.panelW=Math.round(Math.min(PANEL_MAX,Math.max(PANEL_MIN,px)));
  document.documentElement.style.setProperty('--panel-w',state.panelW+'px');
  resizer.setAttribute('aria-valuenow',state.panelW);
  if(save) queueSavePrefs();
}
applyPanelWidth(state.panelW,false);   // honour a restored width

// Tracked with a flag and window-level listeners rather than pointer capture
// alone: capture can refuse (and then the drag would silently do nothing),
// and this keeps working when the pointer runs ahead of the handle.
let dragging=false;
function endDrag(){
  if(!dragging) return;
  dragging=false;
  resizer.classList.remove('dragging');
  document.body.classList.remove('resizing');
  queueSavePrefs();
}
resizer.addEventListener('pointerdown',e=>{
  e.preventDefault();
  dragging=true;
  try{ resizer.setPointerCapture(e.pointerId); }catch(_){/* capture is a nicety */}
  resizer.classList.add('dragging');
  document.body.classList.add('resizing');
});
addEventListener('pointermove',e=>{
  if(!dragging) return;
  applyPanelWidth(e.clientX-$('console').getBoundingClientRect().left,false);
});
addEventListener('pointerup',endDrag);
addEventListener('pointercancel',endDrag);
resizer.addEventListener('dblclick',()=>applyPanelWidth(PANEL_DEFAULT));
resizer.addEventListener('keydown',e=>{
  const step=e.shiftKey?40:10;
  if(e.key==='ArrowLeft'){ e.preventDefault(); applyPanelWidth(state.panelW-step); }
  else if(e.key==='ArrowRight'){ e.preventDefault(); applyPanelWidth(state.panelW+step); }
  else if(e.key==='Home'){ e.preventDefault(); applyPanelWidth(PANEL_DEFAULT); }
});

/* ---------------- settings persistence ---------------- */
// One delegated pair beats threading a save call through twenty handlers:
// every control in the panel is an input/select/checkbox, and the save is
// debounced so dragging a slider doesn't hammer localStorage.
const onConsoleEdit=()=>{ queueSavePrefs(); paintSectionSummaries(); };
$('console').addEventListener('input',onConsoleEdit);
$('console').addEventListener('change',onConsoleEdit);
paintSectionSummaries();

// The pagehide save below would otherwise write the current settings straight
// back out as the page unloads, quietly undoing the reset.
let resetting=false;
$('resetPrefsBtn').addEventListener('click',()=>{
  resetting=true;
  clearPrefs();
  // Reloading is the honest way to get every control back to its default —
  // the defaults live in state.js and the DOM syncs from there on boot.
  location.reload();
});

// Keep the same controls for manual edits, shortcuts and preset changes.
function applyLook(look){
  applyStyle(look[1],look[2],lookValues(look));
}
function applyStyle(mode,theme,values){
  setMode(mode);
  setTheme(theme);
  for(const [id,value] of Object.entries(values)){
    const el=$(id);
    if(el.type==='checkbox') el.checked=value;
    else el.value=value;
    el.dispatchEvent(new Event(el.type==='range'||el.type==='color'?'input':'change',{bubbles:true}));
  }
  paintLook();
}
function captureStyle(){
  const {mode,theme}=state;
  const values={};
  for(const id of [...Object.keys(lookValues(looks[0])),'director']){
    const el=$(id);
    values[id]=el.type==='checkbox'?el.checked:el.value;
  }
  return ()=>applyStyle(mode,theme,values);
}
let variation=0;
audio.addEventListener('loadedmetadata',()=>{ variation=0; });
$('smartCreate').onclick=async()=>{
  const file=state.audioFile;
  if(!file || !metaReady || audio.error) return;
  const button=$('smartCreate');
  if(isRecording()) return setStatus('Finish recording before creating an edit.',true);
  button.disabled=true;
  $('smartLabel').textContent='Analysing…';
  try{
    const plan=await prepareDirector(file);
    if(file!==state.audioFile || audio.error || !metaReady) return;
    if(isRecording() || $('exportDialog').open) return;
    const offset=lyr.offsetMs/1000;
    const lines=state.lyrics && !lyr.plain ? lyr.timed.map((line,i)=>({
      time:line.time-offset,
      end:(lyr.timed[i+1]?.time??line.time+8)-offset,
      words:wordsFullyTimed(line),
      text:line.text
    })).filter(l=>l.text.trim() && l.end>0 && l.time<audio.duration) : [];
    const draft=arrange({...plan,duration:audio.duration},lines,variation);
    const base=looks.find(look=>look[0]===draft.base);
    const values={...lookValues(base),director:!reduceMotion&&!state.safe};
    const applied=timeline.applyDraft(file,draft.cuts,
      ()=>applyStyle(base[1],base[2],values),captureStyle());
    if(!applied) return setStatus('Finish moving the block and try again.',true);
    queueProject();
    variation++;
    $('styleFilter').value='all';
    filterLooks();
    if(audio.ended) audio.currentTime=0;
    if(state.studio) expandTimeline(true);
  }catch(error){
    if(file===state.audioFile) setStatus('Could not create an edit. Check the audio or choose a style manually.',true);
    console.warn('Smart Create',error);
  }finally{
    button.disabled=false;
    $('smartLabel').textContent='Smart Create';
  }
};
let timeline;
function paintLook(){
  const cut=timeline?.current();
  const automatic=smartStart && !$('startPanel').hidden;
  let name='Custom';
  [...$('lookGrid').children].forEach((button,i)=>{
    const look=looks[i];
    const match=state.mode===look[1] && state.theme===look[2] &&
      Object.entries(lookValues(look)).every(([id,value])=>{
        const el=$(id);
        return el.type==='checkbox'?el.checked===value:el.value===String(value);
      });
    if(match) name=look[0];
    button.setAttribute('aria-pressed',String(!automatic && (cut?look[0]===cut.name:match)));
  });
  $('activeLook').textContent=automatic?'Automatic selection':cut?'Scene · '+cut.name:'Base · '+name;
  $('baseNotice').hidden=!cut;
  $('baseNotice').textContent=cut?cut.name+' is active. Manual style controls affect the base only.':'';
  $('styleHelp').textContent=cut?'Choosing a style replaces this scene.':'';
}
for(const look of looks){
  const [name,mode,theme]=look, b=document.createElement('button');
  const cv=document.createElement('canvas');
  cv.width=300; cv.height=148;
  const c=cv.getContext('2d'), palette=THEMES[theme];
  function preview(t){
    c.save();
    c.fillStyle=palette.bg; c.fillRect(0,0,300,148);
    const ink=c.createLinearGradient(0,0,300,0);
    palette.accents.forEach((v,i)=>ink.addColorStop(i/2,v));
    c.strokeStyle=ink;
    if(ART_MODES.includes(mode)){
      c.translate(150,74);
      c.scale(.16,.16);
      c.translate(-540,0);
      artScene(c,mode,palette.accents,0,t,.55,.42,'TYPE HELIX');
    }else if(DEPTH_MODES.includes(mode)){
      c.translate(150,74);
      c.scale(.16,.16);
      c.translate(-540,0);
      depthScene(c,mode,palette.accents,0,t,.6,.6,.5+.48*Math.sin(t*3),t*.22);
    }else if(mode==='eclipse'||mode==='crystal'){
      c.translate(150,74);
      c.scale(.16,.16);
      c.translate(-540,0);
      optics(c,mode,palette.accents,0,t,.55,.5);
    }else if(mode==='knot'||mode==='alloy'){
      c.translate(150,74);
      c.scale(.16,.16);
      c.translate(-540,0);
      if(look[3]==='editorial'){
        c.font='900 260px serif';
        c.fillStyle=palette.accents[1];
        c.fillText('Aa',30,-120);
      }
      if(look[3]==='depth'){
        c.font='400 300px Anton, Impact, sans-serif';
        c.fillStyle=palette.accents[1];
        c.fillText('TYPE',220,-140,640);
      }
      sculpture(c,mode,palette.accents,0,t,.5,.5,look[3]==='satellite'
        ? {text:'SATELLITE',phase:t*.12,color:palette.accents[1]} : null);
      if(look[3]==='depth'){
        c.fillStyle='#fff';
        c.fillText('DEPTH',200,310+32*Math.sin(4*t),680);
      }
    }else if(mode==='ring'){
      c.shadowBlur=14; c.shadowColor=palette.accents[0];
      for(let i=0;i<6;i++){
        c.beginPath();
        for(let j=0;j<=180;j++){
          const u=j*Math.PI/90, r=47+5*Math.sin(9*u+i+t*4)+3*Math.sin(21*u+i/2-t*3);
          c.lineTo(150+r*Math.cos(u),74+r*Math.sin(u));
        }
        c.stroke();
      }
    }else if(mode==='silk'){
      c.globalAlpha=.6;
      for(let i=0;i<30;i++){
        c.beginPath();
        for(let x=0;x<=300;x+=3) c.lineTo(x,74+39*Math.sin(x/47+i/13+t)+17*Math.cos(x/27-i/15-t));
        c.stroke();
      }
    }else{
      c.lineWidth=4; c.lineCap='round';
      for(let x=28;x<275;x+=7){
        const h=7+Math.abs(Math.sin(x/31+t)*Math.cos(x/17-2*t))*48;
        c.beginPath(); c.moveTo(x,74-h); c.lineTo(x,74+h); c.stroke();
      }
    }
    c.restore();
  }
  preview(1);
  let timer;
  function animate(){
    if(timer||reduceMotion) return;
    const start=performance.now();
    timer=setInterval(()=>{
      if(!b.isConnected || !b.getClientRects().length || $('exportDialog').open) return stop();
      preview(1+(performance.now()-start)/1000);
    },83);
  }
  function stop(){
    if(!timer) return;
    clearInterval(timer); timer=null; preview(1);
  }
  b.addEventListener('pointerenter',animate);
  b.addEventListener('pointerleave',stop);
  b.addEventListener('focus',()=>{if(b.matches(':focus-visible')) animate();});
  b.addEventListener('blur',stop);
  b.append(cv,name);
  b.addEventListener('click',()=>{
    if(smartStart && !$('startPanel').hidden) document.querySelector('[data-launch=manual]').click();
    if(!timeline.replace(name)) applyLook(look);
  });
  $('lookGrid').append(b);
}

const collections={
  '3d':['galaxy','tunnel','shatter','eclipse','crystal','knot','alloy','mercury'],
  type:['depth','satellite','editorial','offset','stamp','mirror','poster','roll'],
  art:ART_MODES,
  minimal:['silk','horizon','bars','ring']
};
function filterLooks(){
  const key=$('styleFilter').value;
  let count=0;
  [...$('lookGrid').children].forEach((button,i)=>{
    const look=looks[i];
    button.hidden=key!=='all' && !collections[key].includes(look[key==='type'?3:1]);
    if(!button.hidden) count++;
  });
  $('styleCount').textContent=count;
}
$('styleFilter').addEventListener('change',filterLooks);
filterLooks();

const groups={style:[], track:['track'], lyrics:['lyrics','lyrstyle'], export:['export'],
  edit:['visuals','beat','effects','overlays','bg','cover','app']};
const tools=[...document.querySelectorAll('button[data-tool]')];
const titles={style:'Styles',track:'Audio',lyrics:'Lyrics',edit:'Adjust',export:'Export'};
document.querySelector('[data-tool=track]').hidden=DEMO.enabled;
document.querySelector('[data-lane=track]').disabled=DEMO.enabled;
let activeTool='style';
function showTool(key){
  activeTool=key;
  $('console').dataset.toolPanel=key;
  $('toolTitle').textContent=titles[key];
  $('backToStyle').hidden=key==='style';
  if(key==='style') paintLook();
  for(const b of tools) b.setAttribute('aria-pressed',String(b.dataset.tool===key));
  for(const d of sections) d.classList.toggle('inactive',!groups[key].includes(d.id.slice(4)));
  $('looks').hidden=key!=='style';
  if(key!=='style') $('sec-'+groups[key][0]).open=true;
  $('console').scrollTop=0;
}
for(const b of tools) b.addEventListener('click',()=>showTool(b.dataset.tool));
for(const b of $('laneLabels').children) b.onclick=()=>showTool(b.dataset.lane);
$('backToStyle').onclick=()=>showTool('style');
timeline=initTimeline(paintLook,showTool);
function expandTimeline(open){
  $('player').classList.toggle('expanded',open);
  $('timelineToggle').setAttribute('aria-expanded',String(open));
  $('timelineToggle').title=open?'Hide editing lanes':'Show editing lanes in Studio';
  if(!open) timeline.fit();
}
function setWorkspace(studio){
  state.studio=studio;
  document.body.classList.toggle('quick',!studio);
  for(const button of $('workspace').children)
    button.setAttribute('aria-pressed',String((button.dataset.space==='studio')===studio));
  expandTimeline(studio);
  showTool(!studio && activeTool==='edit'?'style':activeTool);
  paintLook();
}
for(const button of $('workspace').children) button.onclick=()=>{
  setWorkspace(button.dataset.space==='studio');
  queueSavePrefs();
};
$('timelineToggle').onclick=()=>{
  if(!state.studio){
    setWorkspace(true);
    queueSavePrefs();
  }else expandTimeline(!$('player').classList.contains('expanded'));
};
$('smartEdit').onclick=()=>{
  if(!$('player').classList.contains('expanded')) $('timelineToggle').click();
  $('nextLook').focus();
};
setWorkspace(state.studio);
$('console').addEventListener('change',paintLook);
document.addEventListener('keydown',paintLook);

/* ---------------- go ---------------- */
// Last line of defence for work in flight: both saves are debounced, so a tab
// closed inside that window would otherwise lose the tail.
addEventListener('pagehide',()=>{ saveSync(); if(!resetting) savePrefs(); });

initProjects(DEMO.enabled,isRecording);
audio.addEventListener('loadedmetadata',()=>{
  startProject(restored);
  restored=null;
});
if(restored){
  const {files,data}=restored;
  const image=async file=>{
    const img=new Image();
    img.sourceFile=file;
    img.src=URL.createObjectURL(file);
    try{ await img.decode(); return img; }
    finally{ URL.revokeObjectURL(img.src); }
  };
  try{
    if(files.cover){
      state.customArt=await image(files.cover);
      showFraming('coverFrameCtl',true);
    }
    if(files.background){
      buildCustomBg(await image(files.background));
      showFraming('bgFrame',true);
    }
    if(files.video){
      const on=state.videoBg;
      video.sourceFile=files.video;
      loadVideo(files.video,()=>{
        state.videoBg=on;
        if(!on) video.pause();
        $('tVideoBg').checked=on;
        showFraming('vidFrameCtl',true);
      });
    }
    loadFile(files.audio,{autoplay:false,metadata:data.options});
  }catch{
    $('storageHint').textContent='Some project media could not be opened. The saved version is unchanged.';
  }
}
startRenderLoop();
initDemo();
