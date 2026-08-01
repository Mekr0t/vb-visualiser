import { $, fmtTime } from './utils.js';
import { audio } from './audio.js';
import {
  lyr, onLyricsChange, stampLine, setLineTime, setLineText,
  insertLine, deleteLine, clearTimes, outOfOrderRows,
  downloadLRC, saveSync, discardSync
} from './lyrics.js';

/*
  Tap-to-time lyrics editor.

  The point of this panel is the case LRCLIB can't help with — your own
  track, a remix, anything niche — where the alternative is pasted plain
  lyrics spread evenly across the song, which is not a lyric video.

  Flow: paste/load the words, hit "Start syncing", play, and tap once per
  line as it's sung. Times land on the cursor row and the cursor advances.
  Everything autosaves against the audio file, and exports as .lrc.
*/

let cursor = 0;          // row the next tap will stamp
let syncing = false;
let rows = [];           // DOM row cache, index-aligned with lyr.lines
let saveTimer = null;

const el = {};
function cache(){
  ['lyrEditor','lyrEdList','lyrEdStatus','lyrEdClose','lyrEdStamp','lyrEdSyncBtn',
   'lyrEdClearTimes','lyrEdExport','lyrEdAdd','lyrEdPlay','lyrEdTime','lyrEdHint']
    .forEach(id=>el[id]=$(id));
}

export function isEditorOpen(){ return el.lyrEditor && !el.lyrEditor.hidden; }

/* ---------------- status ---------------- */

function status(msg,warn){
  el.lyrEdStatus.textContent=msg||'';
  el.lyrEdStatus.classList.toggle('warn',!!warn);
}

// Autosave is debounced: tapping a fast chorus shouldn't hit localStorage
// once per line, but a refresh a second later must still find the work.
function queueSave(){
  clearTimeout(saveTimer);
  saveTimer=setTimeout(()=>{ if(saveSync()) status('Saved'); }, 600);
}

/* ---------------- rendering ---------------- */

function fmtStamp(t){
  if(t==null) return '—:—';
  const cs=Math.max(0,Math.round(t*100));
  const m=Math.floor(cs/6000), s=Math.floor(cs/100)%60, c=cs%100;
  return `${m}:${String(s).padStart(2,'0')}.${String(c).padStart(2,'0')}`;
}

function buildRow(line,i){
  const row=document.createElement('div');
  row.className='led-row';
  row.dataset.i=i;

  const time=document.createElement('button');
  time.className='led-time';
  time.title='Stamp this line at the current playback position';
  time.textContent=fmtStamp(line.time);
  time.addEventListener('click',()=>{ cursor=i; stampLine(i); queueSave(); });

  const nudge=document.createElement('div');
  nudge.className='led-nudge';
  for(const ms of [-100,100]){
    const b=document.createElement('button');
    b.textContent=ms<0?'−':'+';
    b.title=`${ms<0?'Earlier':'Later'} by 100 ms`;
    b.addEventListener('click',()=>{
      const cur=lyr.lines[i].time;
      if(cur==null) return;
      setLineTime(i,cur+ms/1000);
      queueSave();
    });
    nudge.appendChild(b);
  }

  const text=document.createElement('input');
  text.type='text';
  text.className='led-text';
  text.value=line.text;
  text.placeholder='(instrumental gap)';
  text.addEventListener('input',()=>{ setLineText(i,text.value); queueSave(); });
  text.addEventListener('focus',()=>{ cursor=i; paintCursor(); });

  const del=document.createElement('button');
  del.className='led-del';
  del.textContent='×';
  del.title='Delete line';
  del.addEventListener('click',()=>{
    deleteLine(i);
    if(cursor>=lyr.lines.length) cursor=Math.max(0,lyr.lines.length-1);
    queueSave();
  });

  row.append(time,nudge,text,del);
  return row;
}

export function renderEditor(){
  if(!isEditorOpen()) return;
  const list=el.lyrEdList;
  list.innerHTML='';
  rows=[];
  if(!lyr.lines.length){
    const empty=document.createElement('div');
    empty.className='led-empty';
    empty.textContent='No lyrics loaded. Paste or upload the words first, then sync them here.';
    list.appendChild(empty);
    return;
  }
  const frag=document.createDocumentFragment();
  lyr.lines.forEach((line,i)=>{
    const row=buildRow(line,i);
    rows.push(row);
    frag.appendChild(row);
  });
  list.appendChild(frag);
  paintCursor();
  paintWarnings();
}

function paintWarnings(){
  const bad=outOfOrderRows();
  rows.forEach((r,i)=>r.classList.toggle('bad',bad.has(i)));
  if(bad.size) status('Some timestamps run backwards — the highlighted rows play out of order',true);
}

// Rebuilding the list on every keystroke would blow away focus mid-word, so
// only structural changes recreate rows; everything else updates in place.
function syncRowsToModel(){
  if(!isEditorOpen()) return;
  if(rows.length!==lyr.lines.length){ renderEditor(); return; }
  lyr.lines.forEach((l,i)=>{
    rows[i].querySelector('.led-time').textContent=fmtStamp(l.time);
    const input=rows[i].querySelector('.led-text');
    if(input!==document.activeElement && input.value!==l.text) input.value=l.text;
  });
  paintCursor();
  paintWarnings();
}

function paintCursor(){
  rows.forEach((r,i)=>r.classList.toggle('cursor',syncing&&i===cursor));
}

// Highlights whichever line is playing right now, so drift is visible even
// when you're not actively tapping. Driven from the console's timeupdate.
export function paintPlayhead(){
  if(!isEditorOpen() || !rows.length) return;
  const t=audio.currentTime+lyr.offsetMs/1000;
  let hit=-1, best=-Infinity;
  lyr.lines.forEach((l,i)=>{
    if(l.time!=null && l.time<=t && l.time>=best){ best=l.time; hit=i; }
  });
  rows.forEach((r,i)=>r.classList.toggle('playing',i===hit));
  el.lyrEdTime.textContent=fmtTime(audio.currentTime);
}

/* ---------------- sync mode ---------------- */

function setSyncing(on){
  syncing=on;
  el.lyrEdSyncBtn.textContent=on?'Stop syncing':'Start syncing';
  el.lyrEdSyncBtn.classList.toggle('on',on);
  el.lyrEditor.classList.toggle('syncing',on);
  el.lyrEdHint.textContent=on
    ? 'Tap the big button (or press Enter) on each line as it is sung. Space plays/pauses.'
    : 'Click a timestamp to set it from the playhead, or start syncing to tap through the song.';
  paintCursor();
  if(on) scrollToCursor();
}

function scrollToCursor(){
  const r=rows[cursor];
  if(r) r.scrollIntoView({block:'center',behavior:'smooth'});
}

// The core interaction: stamp the cursor row, then move on.
export function stampCursor(){
  if(!lyr.lines.length) return;
  if(!syncing) setSyncing(true);
  if(cursor>=lyr.lines.length) return;
  const t=stampLine(cursor);
  status(`Line ${cursor+1} set to ${fmtStamp(t)}`);
  cursor=Math.min(cursor+1,lyr.lines.length);
  queueSave();
  if(cursor>=lyr.lines.length){
    setSyncing(false);
    status('Last line stamped — sync complete');
  }else{
    paintCursor();
    scrollToCursor();
  }
}

/* ---------------- open / close ---------------- */

export function openEditor(){
  cache();
  el.lyrEditor.hidden=false;
  cursor=0;
  setSyncing(false);
  renderEditor();
  status(lyr.lines.length?`${lyr.lines.length} lines`:'');
}

export function closeEditor(){
  if(!isEditorOpen()) return;
  setSyncing(false);
  el.lyrEditor.hidden=true;
  clearTimeout(saveTimer);
  saveSync();
}

/* ---------------- wiring ---------------- */

export function initEditor(){
  cache();

  el.lyrEdClose.addEventListener('click',closeEditor);
  el.lyrEditor.addEventListener('click',e=>{ if(e.target===el.lyrEditor) closeEditor(); });

  el.lyrEdStamp.addEventListener('click',stampCursor);
  el.lyrEdSyncBtn.addEventListener('click',()=>{
    if(!syncing){ cursor=0; setSyncing(true); }
    else setSyncing(false);
  });

  el.lyrEdPlay.addEventListener('click',()=>{
    if(audio.src) audio.paused?audio.play():audio.pause();
  });

  el.lyrEdClearTimes.addEventListener('click',()=>{
    if(!lyr.lines.length) return;
    clearTimes();
    discardSync();          // the old timings are gone; don't resurrect them
    cursor=0;
    status('All timestamps cleared — press Start syncing and tap along');
  });

  el.lyrEdAdd.addEventListener('click',()=>{
    insertLine(lyr.lines.length,'');
    queueSave();
    status('Line added');
  });

  el.lyrEdExport.addEventListener('click',()=>{
    if(!lyr.timed.length){ status('Nothing timed yet — nothing to export',true); return; }
    downloadLRC();
    status('Exported .lrc');
  });

  // Any change to the lines (from here or from a fresh import) redraws.
  onLyricsChange(syncRowsToModel);
}
