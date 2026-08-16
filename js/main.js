import { THEMES, MODES, LYRIC_FONTS, LYRIC_ANIMS } from './config.js';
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
import { buildSpokeColors, startRenderLoop } from './render.js';
import { loadPrefs, savePrefs, queueSavePrefs, clearPrefs } from './prefs.js';

/* ---------------- saved settings ----------------
   Must run before anything below: every section forces its controls back in
   line with `state` on load, so restoring into `state` first means the whole
   UI picks the saved values up without any extra wiring.
   render.js built its theme caches at import time, so rebuild them here. */
loadPrefs();
buildSpokeColors();

/* ---------------- file picking ---------------- */
const dz=$('dropzone'), fi=$('fileInput');

// The LRCLIB lookup needs the duration *and* the final title/artist, which
// arrive from two independent async sources. Waiting on both beats guessing a
// delay — a slow tag read used to mean searching for the filename instead.
let metaReady=false, tagsSettled=false;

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
  metaReady=false; tagsSettled=false;
  clearOnsetCache();     // onsets belong to the track that was analysed
  clearLyrics();
  loadFile(f);
}

function useAsBackground(f){
  loadImageFile(f, img=>{
    buildCustomBg(img);
    state.customBg=true;
    $('tCustomBg').checked=true;
    setStatus('Background set from '+f.name);
  });
}

dz.addEventListener('click',()=>fi.click());
dz.addEventListener('keydown',e=>{if(e.key==='Enter'||e.key===' '){e.preventDefault();fi.click();}});
fi.addEventListener('change',()=>handleTrackFile(fi.files[0]));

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
  e.preventDefault();
  dragDepth=0;
  dz.classList.remove('drag');
  const f=e.dataTransfer && e.dataTransfer.files[0];
  if(!f) return;
  // Route by what the file actually is. Anything unrecognised says so rather
  // than disappearing into a silent early return.
  // Video is tested before audio: .webm and .ogg are containers that can hold
  // either, and the audio extension list claims them.
  if(/\.(lrc|txt)$/i.test(f.name)) ingestLrcFile(f);
  else if(isVideoFile(f)) useAsVideoBg(f);
  else if(isAudioFile(f)) handleTrackFile(f);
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
seek.addEventListener('input',()=>{seeking=true;});
seek.addEventListener('change',()=>{
  if(audio.duration>0) audio.currentTime=seek.value/1000*audio.duration;
  seeking=false;
});
audio.addEventListener('timeupdate',()=>{
  if(!seeking && audio.duration>0) seek.value=audio.currentTime/audio.duration*1000;
  $('timeLabel').textContent=fmtTime(audio.currentTime)+' / '+fmtTime(audio.duration);
  paintPlayhead();
});
function tryAutoFetchLyrics(){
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
  $('timeLabel').textContent='0:00 / '+fmtTime(audio.duration);
  metaReady=true;
  tryAutoFetchLyrics();
});
audio.addEventListener('vb:tagsdone',()=>{
  tagsSettled=true;
  tryAutoFetchLyrics();
});

/* ---------------- mode & themes ---------------- */
function setMode(m){
  state.mode=m;
  document.querySelectorAll('#modeSeg button').forEach(b=>b.classList.toggle('on',b.dataset.mode===m));
  queueSavePrefs();
  paintSectionSummaries();   // buttons don't fire the console's input/change hook
}
document.querySelectorAll('#modeSeg button').forEach(b=>b.addEventListener('click',()=>setMode(b.dataset.mode)));
// The markup hardcodes Bars as active; repaint for a saved mode. Painting
// directly rather than via setMode so merely booting doesn't write prefs.
document.querySelectorAll('#modeSeg button')
  .forEach(b=>b.classList.toggle('on',b.dataset.mode===state.mode));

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
  $('lyrAnimHint').textContent = !a.word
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
    lyrStatus(refined
      ? `Snapped ${refined} line${refined===1?'':'s'} to ${onsets.times.length} vocal onsets — check them in Edit & sync`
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
$('lrcInput').addEventListener('change',e=>ingestLrcFile(e.target.files[0]));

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
// No uploaded image survives a refresh, so these must never restore to
// checked — force them off regardless of what the browser remembers.
$('tCustomBg').checked=state.customBg;
$('tCoverArt').checked=state.useCustomArt;
/* --- framing for the two uploaded images --- */
// A crop belongs to the picture it was made for, so every new upload starts
// from a clean frame rather than inheriting the last one's zoom and pan.
function resetFraming(p){
  Object.assign(state,{[p+'Fit']:'cover',[p+'Zoom']:100,[p+'X']:0,[p+'Y']:0});
  if(p==='vid') state.vidRate=1;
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

$('bgBtn').addEventListener('click',()=>$('bgInput').click());
$('bgInput').addEventListener('change',e=>{
  loadImageFile(e.target.files[0], img=>{
    resetFraming('bg');
    buildCustomBg(img);
    state.customBg=true;
    $('tCustomBg').checked=true;
    showFraming('bgFrame',true);
  });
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
  });
}
$('vidBtn').addEventListener('click',()=>$('vidInput').click());
$('vidInput').addEventListener('change',e=>{ if(e.target.files[0]) useAsVideoBg(e.target.files[0]); });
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
  loadImageFile(e.target.files[0], img=>{
    state.customArt=img;
    state.useCustomArt=true;
    $('tCoverArt').checked=true;
    resetFraming('cover');
    refreshArt();
    showFraming('coverFrameCtl',true);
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
$('cleanBtn').addEventListener('click',enterClean);
function enterClean(){
  document.body.classList.add('clean');
  cleanHint.classList.add('show');
  clearTimeout(hintTimer);
  hintTimer=setTimeout(()=>cleanHint.classList.remove('show'),2600);
}
function exitClean(){
  document.body.classList.remove('clean');
  cleanHint.classList.remove('show');
}
// #stage is the whole viewport once the console is hidden, so this really is
// "tap anywhere" — #phone alone left a dead zone either side of the 9:16 frame.
// The Clean screen button lives in #console, which isn't an ancestor of
// #stage, so entering clean mode can't immediately bubble into exiting it.
$('stage').addEventListener('click',()=>{
  if(document.body.classList.contains('clean')) exitClean();
});

/* ---------------- keyboard ---------------- */
document.addEventListener('keydown',e=>{
  if(e.key==='Escape' && !$('lyrModal').hidden){ closeLyricsModal(); return; }
  if(e.key==='Escape' && isEditorOpen()){ closeEditor(); return; }
  const tag=e.target.tagName;
  const typing = tag==='TEXTAREA' || (tag==='INPUT' && e.target.type==='text');
  // Enter is the tap key while syncing — but never while editing a line's words.
  if(isEditorOpen() && e.key==='Enter' && !typing){ e.preventDefault(); stampCursor(); return; }
  if(typing) return;
  // With the editor open, keep the keys that help you sync (play/pause,
  // offset nudge) and drop the ones that would reshuffle the canvas mid-take.
  if(isEditorOpen()){
    if(e.code==='Space'){ e.preventDefault(); playBtn.click(); }
    else if(e.key==='['){ nudgeOffset(-100); }
    else if(e.key===']'){ nudgeOffset(+100); }
    // Reposition without stamping — the fix for a missed word, as opposed
    // to a mistimed one.
    else if(e.key==='ArrowRight'){ e.preventDefault(); moveEditorCursor(1); }
    else if(e.key==='ArrowLeft'){ e.preventDefault(); moveEditorCursor(-1); }
    return;
  }
  if(e.code==='Space'){e.preventDefault();playBtn.click();}
  else if(e.key==='m'||e.key==='M') setMode(MODES[(MODES.indexOf(state.mode)+1)%MODES.length]);
  else if(e.key==='t'||e.key==='T'){
    const keys=Object.keys(THEMES);
    setTheme(keys[(keys.indexOf(state.theme)+1)%keys.length]);
  }
  else if(e.key==='l'||e.key==='L'){
    state.lyrics=!state.lyrics;
    $('tLyrics').checked=state.lyrics;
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
  const mode=state.mode.charAt(0).toUpperCase()+state.mode.slice(1);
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
  // #app starts at the viewport edge, so the pointer's x IS the width
  applyPanelWidth(e.clientX,false);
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

/* ---------------- go ---------------- */
// Last line of defence for work in flight: both saves are debounced, so a tab
// closed inside that window would otherwise lose the tail.
addEventListener('pagehide',()=>{ saveSync(); if(!resetting) savePrefs(); });

startRenderLoop();
