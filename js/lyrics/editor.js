import { $, fmtTime } from '../core/utils.js';
import { audio } from '../audio/audio.js';
import {
  lyr, onLyricsChange, stampLine, setLineTime, setLineText,
  insertLine, deleteLine, clearTimes, outOfOrderRows,
  downloadLRC, saveSync, discardSync,
  ensureWords, stampWord, clearWordTimes, wordsFullyTimed
} from './lyrics.js';
import {beginEdit,endEdit} from '../edit/history.js';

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
let wCursor = 0;         // word within that row, used when grain === 'word'
let grain = 'line';      // 'line' | 'word'
let syncing = false;
let rows = [];           // DOM row cache, index-aligned with lyr.lines
let shown = null;        // the lyr.lines array those rows were built from
let saveTimer = null;

const el = {};
function cache(){
  ['lyrEditor','lyrEdList','lyrEdStatus','lyrEdClose','lyrEdStamp','lyrEdSyncBtn',
   'lyrEdClearTimes','lyrEdExport','lyrEdAdd','lyrEdPlay','lyrEdTime','lyrEdHint',
   'lyrEdGrain','lyrEdStampLabel','lyrEdSeek','lyrEdSpeed']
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

  // In word grain only the cursor row expands. Keeping every row's chips on
  // screen would be a lot of DOM for a long song and would bury the one word
  // you're actually about to tap.
  if(grain==='word' && i===cursor) row.appendChild(buildWordStrip(i));
  return row;
}

function buildWordStrip(i){
  const strip=document.createElement('div');
  strip.className='led-words';
  const words=ensureWords(i);
  if(!words.length){
    const none=document.createElement('span');
    none.className='led-words-empty';
    none.textContent='(no words on this line — it will be skipped)';
    strip.appendChild(none);
    return strip;
  }
  words.forEach((w,wi)=>{
    const chip=document.createElement('button');
    chip.className='led-word'+(wi===wCursor?' cursor':'')+(w.time!=null?' timed':'');
    chip.dataset.w=wi;
    chip.innerHTML=`<span class="lw-text"></span><span class="lw-time"></span>`;
    chip.querySelector('.lw-text').textContent=w.text.trim();
    chip.querySelector('.lw-time').textContent=w.time==null?'—':fmtStamp(w.time);
    chip.title='Move the tap cursor here';
    chip.addEventListener('click',()=>{
      wCursor=wi;
      paintWordChips();
      updateStampLabel();
    });
    strip.appendChild(chip);
  });

  const clear=document.createElement('button');
  clear.className='led-word-clear';
  clear.textContent='clear word times';
  clear.addEventListener('click',()=>{
    clearWordTimes(i);
    wCursor=0;
    queueSave();
    status('Word times cleared for this line');
  });
  strip.appendChild(clear);
  return strip;
}

export function renderEditor(){
  if(!isEditorOpen()) return;
  const list=el.lyrEdList;
  list.innerHTML='';
  rows=[];
  shown=lyr.lines;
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
    row.classList.toggle('word-timed',wordsFullyTimed(line)&&!line.wordsEst);
    row.classList.toggle('word-est',wordsFullyTimed(line)&&!!line.wordsEst);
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
  // A different array means different lyrics (LRCLIB's word timings land a
  // moment after its lines), not an edit: the cursor points into the old ones,
  // and the same number of rows says nothing about the words on them.
  if(shown!==lyr.lines){
    cursor=grain==='word'?Math.max(0,firstTappableFrom(0,1)):0;
    wCursor=0;
    renderEditor();
    updateStampLabel();
    return;
  }
  if(rows.length!==lyr.lines.length){ renderEditor(); return; }
  lyr.lines.forEach((l,i)=>{
    rows[i].querySelector('.led-time').textContent=fmtStamp(l.time);
    const input=rows[i].querySelector('.led-text');
    if(input!==document.activeElement && input.value!==l.text) input.value=l.text;
    rows[i].classList.toggle('word-timed',wordsFullyTimed(l)&&!l.wordsEst);
    rows[i].classList.toggle('word-est',wordsFullyTimed(l)&&!!l.wordsEst);
  });
  paintCursor();
  paintWordChips();
  paintWarnings();
}

function paintCursor(){
  rows.forEach((r,i)=>r.classList.toggle('cursor',syncing&&i===cursor));
}

// Updates the chips of the currently expanded row without rebuilding them,
// so tapping through a line doesn't churn the DOM once per word.
function paintWordChips(){
  const strip=rows[cursor] && rows[cursor].querySelector('.led-words');
  if(!strip) return;
  const words=lyr.lines[cursor] ? lyr.lines[cursor].words||[] : [];
  strip.querySelectorAll('.led-word').forEach(chip=>{
    const wi=+chip.dataset.w, w=words[wi];
    if(!w) return;
    chip.classList.toggle('cursor',wi===wCursor);
    chip.classList.toggle('timed',w.time!=null);
    chip.querySelector('.lw-time').textContent=w.time==null?'—':fmtStamp(w.time);
  });
}

// The stamp button names its target. Reading the actual word back keeps you
// honest about where the cursor is without looking away from the button.
function updateStampLabel(){
  if(!el.lyrEdStampLabel) return;
  const line=lyr.lines[cursor];
  if(!line){ el.lyrEdStampLabel.textContent='Set this line’s time'; return; }
  if(grain==='line'){
    el.lyrEdStampLabel.textContent=`Set line ${cursor+1}’s time`;
    return;
  }
  const w=line.words && line.words[wCursor];
  el.lyrEdStampLabel.textContent=w
    ? `Set “${w.text.trim()}”`
    : `Line ${cursor+1} has no words`;
}

// Next/previous tappable position, skipping lines with nothing to sing.
function firstTappableFrom(i,dir){
  for(let k=i; k>=0 && k<lyr.lines.length; k+=dir){
    if(grain==='line') return k;
    if(ensureWords(k).length) return k;
  }
  return -1;
}

function moveCursor(delta){
  if(!lyr.lines.length) return;
  if(grain==='line'){
    cursor=Math.min(lyr.lines.length-1,Math.max(0,cursor+delta));
    // Only the highlight moves — in line grain no row's contents change and
    // no word strip is on screen to relocate, so repaint the class rather
    // than rebuilding every row. The rebuild cost 9 ms a keypress on a 90-line
    // sheet, inside a 16 ms frame budget, during the one interaction where
    // timing precision is the whole point. stampLineCursor already does this.
    paintCursor();
  }else{
    const words=ensureWords(cursor);
    const next=wCursor+delta;
    if(next>=0 && next<words.length){
      wCursor=next;
      paintWordChips();
    }else{
      const line=firstTappableFrom(cursor+Math.sign(delta),Math.sign(delta));
      if(line<0) return;
      cursor=line;
      wCursor=delta>0?0:Math.max(0,ensureWords(line).length-1);
      renderEditor();
    }
  }
  updateStampLabel();
  scrollToCursor();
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
  if(!scrubbing && audio.duration>0) el.lyrEdSeek.value=audio.currentTime/audio.duration*1000;
}

/* ---------------- transport ---------------- */

let scrubbing=false;

function setRate(r){
  audio.playbackRate=r;
  el.lyrEdSpeed.querySelectorAll('button')
    .forEach(b=>b.classList.toggle('on',+b.dataset.rate===r));
  // playbackRate does not shift the clock, so stamps stay true to the track
  if(r!==1) status(`Playing at ${r}× — taps are still stamped at real time`);
}

/* ---------------- sync mode ---------------- */

function setSyncing(on){
  syncing=on;
  el.lyrEdSyncBtn.textContent=on?'Stop syncing':'Start syncing';
  el.lyrEdSyncBtn.classList.toggle('on',on);
  el.lyrEditor.classList.toggle('syncing',on);
  el.lyrEdHint.textContent = on
    ? (grain==='line'
        ? 'Tap the big button (or Enter) on each line as it is sung. Space plays/pauses, ← → move without stamping.'
        : 'Tap once per word as it is sung — the cursor rolls into the next line on its own. ← → move without stamping.')
    : (grain==='line'
        ? 'Click a timestamp to set it from the playhead, or start syncing to tap through the song.'
        : 'Word timings drive the karaoke sweep. Click a word to put the cursor there, then start syncing.');
  paintCursor();
  updateStampLabel();
  if(on) scrollToCursor();
}

function scrollToCursor(){
  const r=rows[cursor];
  if(r) r.scrollIntoView({block:'center',behavior:'smooth'});
}

// The core interaction: stamp whatever the cursor is on, then move on.
export function stampCursor(){
  if(!lyr.lines.length) return;
  if(!syncing) setSyncing(true);
  if(cursor>=lyr.lines.length) return;
  grain==='line' ? stampLineCursor() : stampWordCursor();
}

function stampLineCursor(){
  const t=stampLine(cursor);
  status(`Line ${cursor+1} set to ${fmtStamp(t)}`);
  cursor=Math.min(cursor+1,lyr.lines.length);
  queueSave();
  if(cursor>=lyr.lines.length){
    setSyncing(false);
    status('Last line stamped — sync complete');
  }else{
    paintCursor();
    updateStampLabel();
    scrollToCursor();
  }
}

function stampWordCursor(){
  let words=ensureWords(cursor);
  // Blank lines (instrumental markers) have nothing to tap — skip past them.
  if(!words.length){
    const next=firstTappableFrom(cursor+1,1);
    if(next<0){ setSyncing(false); status('Nothing left to tap'); return; }
    cursor=next; wCursor=0;
    renderEditor(); updateStampLabel(); scrollToCursor();
    return;
  }
  const w=stampWord(cursor,wCursor);
  status(`“${words[wCursor].text.trim()}” set to ${fmtStamp(w)}`);
  queueSave();

  // Advance within the line, then roll into the next one that has words.
  if(wCursor+1<words.length){
    wCursor++;
    paintWordChips();
    updateStampLabel();
    return;
  }
  const next=firstTappableFrom(cursor+1,1);
  if(next<0){
    setSyncing(false);
    status('Last word stamped — sync complete');
    renderEditor();
    return;
  }
  cursor=next; wCursor=0;
  renderEditor();          // the expanded strip moves to the new cursor row
  updateStampLabel();
  scrollToCursor();
}

function setGrain(g){
  grain=g;
  wCursor=0;
  if(g==='word'){
    const first=firstTappableFrom(cursor,1);
    if(first>=0) cursor=first;
  }
  el.lyrEdGrain.querySelectorAll('button')
    .forEach(b=>b.classList.toggle('on',b.dataset.grain===g));
  renderEditor();
  updateStampLabel();
  setSyncing(syncing);     // refresh the hint for the new grain
}

/* ---------------- open / close ---------------- */

export function openEditor(){
  cache();
  if(!isEditorOpen()) beginEdit('Edit lyrics');   // one undo step for the whole session
  el.lyrEditor.hidden=false;
  cursor=0; wCursor=0;
  setSyncing(false);
  renderEditor();
  const wordLines=lyr.lines.filter(wordsFullyTimed).length;
  status(lyr.lines.length
    ? `${lyr.lines.length} lines${wordLines?` · ${wordLines} word-timed`:''}`
    : '');
}

// Arrow keys reposition the cursor without stamping — the recovery move when
// you miss a word rather than mistime one.
export function moveEditorCursor(delta){ moveCursor(delta); }

export function closeEditor(){
  if(!isEditorOpen()) return;
  setSyncing(false);
  // Slow motion is a tapping aid, not a setting — leaving it on would play
  // (and record) the whole track at half speed.
  setRate(1);
  el.lyrEditor.hidden=true;
  clearTimeout(saveTimer);
  saveSync();
  endEdit();
}

/* ---------------- wiring ---------------- */

export function initEditor(){
  cache();

  el.lyrEdClose.addEventListener('click',closeEditor);
  el.lyrEditor.addEventListener('click',e=>{ if(e.target===el.lyrEditor) closeEditor(); });

  el.lyrEdStamp.addEventListener('click',stampCursor);
  el.lyrEdSyncBtn.addEventListener('click',()=>{
    if(!syncing){
      cursor=grain==='word'?Math.max(0,firstTappableFrom(0,1)):0;
      wCursor=0;
      renderEditor();
      setSyncing(true);
    }else setSyncing(false);
  });
  el.lyrEdGrain.querySelectorAll('button')
    .forEach(b=>b.addEventListener('click',()=>setGrain(b.dataset.grain)));

  el.lyrEdPlay.addEventListener('click',()=>{
    if(audio.src) audio.paused?audio.play():audio.pause();
  });

  // Jump straight to the part you're fixing instead of replaying from the top.
  el.lyrEdSeek.addEventListener('input',()=>{
    scrubbing=true;
    if(audio.duration>0) el.lyrEdTime.textContent=fmtTime(el.lyrEdSeek.value/1000*audio.duration);
  });
  el.lyrEdSeek.addEventListener('change',()=>{
    if(audio.duration>0) audio.currentTime=el.lyrEdSeek.value/1000*audio.duration;
    scrubbing=false;
    paintPlayhead();
  });

  // Fast sections are untappable at 1x; the clock is unaffected by rate, so
  // slowing down costs nothing in accuracy.
  el.lyrEdSpeed.querySelectorAll('button')
    .forEach(b=>b.addEventListener('click',()=>setRate(+b.dataset.rate)));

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
