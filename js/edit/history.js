/*
  Undo and redo for the whole edit, in one chronological order.

  A step holds the settings, cuts, media and lyrics it changed, before and
  after, so undoing one is writing those values back. Three ways in:
  - controls need nothing: every input, change, click and key press is compared
    with the last known edit, and a drag or a typing burst grows one step;
  - `edit()` wraps what isn't a single control, or happens later: presets, cuts,
    uploads, loaded lyrics;
  - anything that changes outside both is the app's doing (tags, lyrics found
    on LRCLIB). It makes no step, and older steps forget that value, see settle().

  Media is kept by reference: one picture is one object however many steps name
  it, and it goes when the last of them does.
*/
import {$} from '../core/utils.js';
import {state} from '../core/state.js';
import {currentPrefs} from '../core/prefs.js';
import {audio} from '../audio/audio.js';
import {video} from '../render/videobg.js';
import {sequence,LYRIC_KEYS,lyricControl} from './looks.js';
import {clock} from '../core/clock.js';
import {isExporting} from '../export/recorder.js';
import {lyr,onLyricsChange,onLyricsEdit,rebuildTimed,saveSync,discardSync} from '../lyrics/lyrics.js';

const LIMIT=100;
const PAUSE=1000;      // ms without an input event that end a burst
const REPEAT=800;      // ms within which the same key continues its step

// About the app or the machine rather than the video.
const APP=['openSections','panelW','recFps','studio','safe','safeZone',
  'multiExport','exportVertical','exportWide'];
const KEYS=[...Object.keys(currentPrefs()).filter(key=>!APP.includes(key)),
  'title','artist','customBg','useCustomArt','videoBg','vidRate',
  ...['bg','cover','vid'].flatMap(p=>['Fit','Zoom','X','Y'].map(k=>p+k)),
  'focus','focusSize','textVertical','textWide','shadeVertical','shadeWide','imagePalette',
  'photoMode','photoMove','photoAmount'];

const NAMES={
  format:'Format',
  mode:'Visual mode',theme:'Theme',visualiser:'Show visualiser',flash:'Beat flash',particles:'Particles',
  shake:'Screen shake',card:'Song card',artBg:'Album-art background',wm:'Watermark',lyrics:'Show lyrics',
  sensV:'Beat sensitivity',bgDarkness:'Background darkness',shakeIntensity:'Shake intensity',
  wmText:'Watermark text',fxTrails:'Trails',fxZoom:'Beat zoom',fxGlitch:'Glitch on beat',
  fxVignette:'Vignette',fxGrain:'Film grain',typeSource:'Type shows',lyrFont:'Font',lyrSize:'Lyrics size',
  lyrPos:'Lyrics height',lyrOutline:'Lyrics outline',lyrColor:'Lyrics colour',
  lyrThemeColor:'Match theme accent',lyrCaps:'All caps',lyrAnim:'Lyric animation',
  customAccents:'Custom colours',customBgColor:'Custom colours',estimateMode:'Word timing method',
  director:'Director',title:'Title',artist:'Artist',customBg:'Custom background',
  useCustomArt:'Custom cover',videoBg:'Video background',vidRate:'Video speed',offsetMs:'Sync offset',
  focus:'Focus point',focusSize:'Protected area',textVertical:'Text position',textWide:'Text position',
  shadeVertical:'Shade behind text',shadeWide:'Shade behind text',
  imagePalette:'Background image',     // only ever changes along with the photo
  photoMode:'Photo animation',photoMove:'Camera movement',photoAmount:'Movement amount'
};
for(const [p,what] of [['bg','Background'],['cover','Cover'],['vid','Video']])
  for(const [k,label] of [['Fit','fit'],['Zoom','zoom'],['X','position'],['Y','position']])
    NAMES[p+k]=what+' '+label;

let undone=[], done=[], dropped=[];
let seen=null;                 // the edit as of the last step
let depth=0, session=null;     // inside edit(), or an open lyrics editor
let burst=null;                // {step,id,target,timer}, the step still growing
let held=false, keyAt=-1e9;
let paint=()=>{}, busy=()=>false;

/* ---------------- the edit as values ---------------- */

// Lyrics change in place, so a copy is made, but only after they did.
let text=null, stale=true;
function lyricText(){
  if(stale){
    const {lines,plain,edited,source}=lyr;
    text=structuredClone({lines,plain,edited,source});
    stale=false;
  }
  return text;
}
function capture(){
  const now={};
  for(const key of KEYS) now[key]=Array.isArray(state[key])?[...state[key]]:state[key];
  return Object.assign(now,{offsetMs:lyr.offsetMs,cuts:sequence.cuts,text:lyricText(),
    background:state.customBgImage,cover:state.customArt,video:video.sourceFile??null});
}
// The editor splits a line into words before any of them has a time.
const words=line=>line.words?.some(w=>w.time!=null)?line.words:null;
const reading=({lines,plain})=>JSON.stringify([plain,
  lines.map(l=>[l.time,l.text,words(l),!!(words(l) && l.wordsEst)])]);
function same(key,a,b){
  if(a===b) return true;
  if(key==='text') return reading(a)===reading(b);
  return Array.isArray(a) && Array.isArray(b) && JSON.stringify(a)===JSON.stringify(b);
}
const changed=(a,b)=>Object.keys(b).filter(key=>!same(key,a[key],b[key]));
const pick=(from,keys)=>Object.fromEntries(keys.map(key=>[key,from[key]]));

function write(values){
  for(const [key,value] of Object.entries(values)){
    if(key==='offsetMs') lyr.offsetMs=value;
    else if(key==='cuts') sequence.cuts=value;
    else if(key==='background') state.customBgImage=value;
    else if(key==='cover') state.customArt=value;
    else if(key!=='video' && key!=='text') state[key]=Array.isArray(value)?[...value]:value;
  }
  // Last: its listeners draw from everything above.
  if(values.text){
    Object.assign(lyr,structuredClone(values.text));
    lyr.loaded=!!lyr.lines.length;
    rebuildTimed();
    text=values.text;
    stale=false;
  }
}

// The line under the lyric buttons belongs to the lyrics it describes. One
// about work in progress would never be finished, so it isn't kept.
function status(){
  const el=$('lyrStatus'), message=el.textContent;
  return message.endsWith('…')?['',false]:[message,el.classList.contains('warn')];
}

/* ---------------- steps ---------------- */

function push(step){
  dropped=undone;
  undone=[];
  done.push(step);
  if(done.length>LIMIT) done.shift();
}
function record(name,note,before){
  const now=capture(), keys=changed(seen,now);
  const step=keys.length?{name,note,before:pick(seen,keys),after:pick(now,keys),status:[before,status()]}:null;
  seen=now;
  if(step) push(step);
  dropped=[];
  show();
  return step;
}
// Runs `change` as one step and returns it, or null if nothing changed.
// `note` stays on the Style tab while the step is the latest one.
export function edit(name,change,note){
  if(depth || !seen){ change(); return null; }
  close();
  settle();
  const before=status();
  depth++;
  try{ change(); }
  finally{ depth--; }
  return record(name,note,before);
}
// The later half of a lyric step that had to wait, for the audio analysis say.
// Only for when the lyrics are still the ones the step left behind.
export function amendLyrics(step,name,change){
  if(!done.includes(step)) return edit(name,change);
  depth++;
  try{ change(); }
  finally{ depth--; }
  step.after.text=seen.text=lyricText();
  step.status[1]=status();
  prune();
  show();
  return step;
}
// Everything between the two is one step.
export function beginEdit(name){
  if(!depth && seen){
    close();
    settle();
    session={name,before:status()};
  }
  depth++;
}
export function endEdit(){
  depth--;
  if(depth || !session) return;
  const {name,before}=session;
  session=null;
  record(name,undefined,before);
}

/* For a gesture that makes more than one step, a double-click say: take a
   mark() before it, then fold() everything since into one. */
export function mark(){
  if(!depth){ close(); settle(); }
  return done.at(-1)??null;
}
export function fold(since){
  if(depth || !seen) return;
  close();
  if(since && !done.includes(since)) return;
  const steps=done.splice(since?done.indexOf(since)+1:0);
  if(steps.length){
    const [first]=steps, last=steps.at(-1);
    const before=Object.assign({},...steps.map(s=>s.before).reverse());
    const after=Object.assign({},...steps.map(s=>s.after));
    done.push({name:first.name,before,after,status:[first.status[0],last.status[1]]});
    prune();
  }
  show();
}

const empty=step=>Object.keys(step.after).every(key=>same(key,step.before[key],step.after[key]));
function prune(){
  done=done.filter(step=>!empty(step));
  undone=undone.filter(step=>!empty(step));
}
// Takes in what changed without the user. Undoing an older step must neither
// lose that nor bring back what it replaced (old lines under new lyrics, say),
// so the steps give up those values, and go if they held nothing else.
function settle(only){
  if(!seen) return;
  const now=capture();
  const keys=changed(seen,now).filter(key=>!only || only.includes(key));
  Object.assign(seen,only?pick(now,only):now);
  if(!keys.length) return;
  for(const step of [...done,...undone])
    for(const key of keys){ delete step.before[key]; delete step.after[key]; }
  prune();
  if(burst && !done.includes(burst.step)){ clearTimeout(burst.timer); burst=null; }
  show();
}
function reset(){
  clearTimeout(burst?.timer);
  burst=null;
  done=[]; undone=[]; dropped=[];
  seen=capture();
  show();
}

/* ---------------- what the controls did ---------------- */

function close(){
  if(!burst) return;
  const {step,timer}=burst;
  clearTimeout(timer);
  burst=null;
  // Dragged back to where it started: as if it never happened.
  if(empty(step)){
    done=done.filter(s=>s!==step);
    undone=dropped;
    show();
  }
  dropped=[];
}
function linger(ms){
  clearTimeout(burst.timer);
  burst.timer=setTimeout(close,ms);
}
function observe(e){
  if(depth) return;
  const now=capture(), keys=changed(seen,now);
  const typed=e.type==='keydown';
  if(keys.length){
    // A lettering control changes the base and the cuts, one of which may
    // already have the value it is passing: its drag is still one step.
    const look=LYRIC_KEYS.find(key=>lyricControl(key)===e.target.id);
    // A new focus point may also reset the position sliders, on any move of a drag.
    const focus=keys.includes('focus') && 'focus';
    const id=(typed?'key':'')+(look||focus||keys);
    if(burst?.id===id && burst.target===(typed?null:e.target)){
      for(const key of keys) if(!(key in burst.step.before)) burst.step.before[key]=seen[key];
      Object.assign(burst.step.after,pick(now,keys));
    }else{
      close();
      const step={name:NAMES[look||focus||keys[0]]??'Edit',before:pick(seen,keys),after:pick(now,keys),status:[status(),status()]};
      push(step);
      burst={step,id,target:typed?null:e.target,timer:0};
    }
    seen=now;
    show();
  }else if(!burst || typed || burst.target!==e.target) return;
  if(typed) linger(REPEAT);
  else if(e.type==='input'){
    // A held slider may rest as long as it likes, and so may the focus pad.
    if(held && (e.target.type==='range' || e.target.tagName==='CANVAS')) clearTimeout(burst.timer);
    else linger(PAUSE);
  }
  // Arrow keys change a slider or a list one notch at a time.
  else if(e.type==='change' && performance.now()-keyAt<50 && e.target.matches('input[type=range],select'))
    linger(REPEAT);
  else close();
}

/* ---------------- undo and redo ---------------- */

// From the click on Record, not from the first frame: a format step in that gap
// would be refused by the stage and leave it disagreeing with `state`.
const blocked=()=>isExporting() || clock.offline || busy() ||
  !!document.querySelector('dialog[open],.modal-overlay:not([hidden])');

function move(forward){
  if(blocked() || depth) return;
  close();
  settle();
  const step=(forward?undone:done).pop();
  if(!step) return;
  step.status[forward?0:1]=status();
  const values=forward?step.after:step.before;
  depth++;
  try{
    write(values);
    if(values.text){
      const [message,warn]=step.status[forward?1:0];
      $('lyrStatus').textContent=message;
      $('lyrStatus').classList.toggle('warn',warn);
      if(lyr.edited) saveSync();
      // The autosave of an undone edit would come back with the song.
      else if(!forward && step.after.text.edited) discardSync();
    }
    paint(values);
  }finally{ depth--; }
  seen=capture();
  (forward?done:undone).push(step);
  show();
  announce((forward?'Redone: ':'Undone: ')+step.name);
}
export const undo=()=>move(false);
export const redo=()=>move(true);

/* ---------------- buttons ---------------- */

const mac=/Mac|iP(hone|ad|od)/.test(navigator.platform);
function show(){
  const off=blocked();
  for(const [id,stack,word,keys] of [
    ['undoBtn',done,'Undo',mac?'⌘Z':'Ctrl+Z'],
    ['redoBtn',undone,'Redo',mac?'⇧⌘Z':'Ctrl+Shift+Z']
  ]){
    const step=stack.at(-1), label=step?word+' '+step.name:word;
    const button=$(id);
    if(!button) continue;
    button.disabled=off || !step;
    button.title=label+'  '+keys;
    button.setAttribute('aria-label',label);
  }
  const note=done.at(-1)?.note;
  if(!$('smartUndo')) return;
  $('smartUndo').hidden=!note;
  if($('smartStatus').textContent!==(note||'')) $('smartStatus').textContent=note||'';
}
let noticeTimer=0;
function announce(message){
  const notice=$('undoNotice');
  notice.textContent=message;
  notice.classList.add('show');
  clearTimeout(noticeTimer);
  noticeTimer=setTimeout(()=>notice.classList.remove('show'),1800);
}

// Text fields have the browser's own undo.
const typing=el=>!!el.closest?.('textarea,[contenteditable]') || (el.tagName==='INPUT' &&
  !['range','checkbox','radio','color','file','button','submit'].includes(el.type));

// `paint(values)` brings controls and picture in line with the state after those
// were written back; the video is left to it. `busy()`: a block is being dragged.
export function initHistory(options){
  ({paint,busy}=options);
  // Automatic changes since the last gesture aren't part of this one.
  addEventListener('pointerdown',()=>{ held=true; if(!depth){ close(); settle(); } },true);
  for(const type of ['pointerup','pointercancel']) addEventListener(type,()=>{
    held=false;
    if(burst) linger(PAUSE);
  },true);
  addEventListener('keydown',e=>{
    if(!e.ctrlKey && !e.metaKey) keyAt=performance.now();
    if(!depth) settle();
  },true);
  addEventListener('focusout',e=>{ if(burst && burst.target===e.target) close(); });
  for(const type of ['input','change','click','keydown']) addEventListener(type,observe);
  addEventListener('keydown',e=>{
    const key=e.key.toLowerCase();
    if(!(e.ctrlKey||e.metaKey) || e.altKey || (key!=='z' && key!=='y') || typing(e.target) || blocked()) return;
    e.preventDefault();
    move(key==='y' || e.shiftKey);
  });
  for(const id of ['undoBtn','smartUndo']) $(id).onclick=undo;
  $('redoBtn').onclick=redo;

  onLyricsEdit((name,change,step)=>step===undefined?edit(name,change):amendLyrics(step,name,change));
  onLyricsChange(auto=>{
    stale=true;
    if(auto || !depth) settle(['text']);
  });
  // Another song is another edit. Its tags and lyrics arrive after that.
  for(const type of ['loadstart','loadedmetadata']) audio.addEventListener(type,reset);
  audio.addEventListener('vb:tagsdone',()=>settle(['title','artist']));

  const watch=new MutationObserver(show);
  for(const el of document.querySelectorAll('dialog,.modal-overlay'))
    watch.observe(el,{attributeFilter:['open','hidden']});
  document.addEventListener('vb:recording',show);
  reset();
}
