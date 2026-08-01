import { state } from './state.js';
import { $, fmtTime, clamp } from './utils.js';
import { audio } from './audio.js';

/*
  Lyrics pipeline (v2 — LRCLIB, no backend):
  1. Auto-fetch on track load: GET https://lrclib.net/api/get with
     track_name / artist_name / duration (from ID3 tags + metadata).
  2. On 404, fall back to /api/search and show a small picker.
  3. syncedLyrics (LRC) is parsed into [{time, text}].
  4. plainLyrics-only records get lines distributed evenly across the
     track — clearly labelled as approximate.
  5. Manual fallback: upload a .lrc file or paste LRC/plain text.
  Offset is in-memory only (resets on reload) by design.
*/

export const lyr = {
  lines:[],        // [{time (s), text, words}] sorted by time
  loaded:false,
  plain:false,     // true = timing approximated from plain lyrics
  sweep:false,     // karaoke sweep toggle (line-based, not word-accurate)
  offsetMs:0,
  source:'',       // 'LRCLIB' | '.lrc file' | 'pasted'
  lastIdx:-2,      // for change detection (-2 = force refresh)
  animStart:0      // line-change animation timestamp
};

/* ---------------- parsing ---------------- */

const LINE_TS   = /\[(\d{1,3}):(\d{2})(?:[.:](\d{1,3}))?\]/g;
const WORD_TS   = /<(\d{1,3}):(\d{2})(?:[.:](\d{1,3}))?>/g;
const OFFSET_TAG= /\[offset:\s*([+-]?\d+)\s*\]/i;

// Shared capture shape for both timestamp forms -> seconds
function tsToSeconds(m){
  const frac = m[3] ? (+m[3].padEnd(3,'0'))/1000 : 0;
  return (+m[1])*60 + (+m[2]) + frac;
}

// Enhanced LRC carries per-word timings as <mm:ss.xx> tags inside the line.
// Returns [{time, text}] segments whose texts concatenate back to the visible
// line (so character offsets line up with what gets drawn), or null when the
// line has no word tags. Text before the first tag belongs to lineTime.
function parseWords(body, lineTime){
  const tags=[...body.matchAll(WORD_TS)];
  if(!tags.length) return null;
  const words=[];
  const lead=body.slice(0,tags[0].index);
  if(lead) words.push({time:lineTime, text:lead});
  for(let i=0;i<tags.length;i++){
    const start=tags[i].index+tags[i][0].length;
    const end=i+1<tags.length?tags[i+1].index:body.length;
    words.push({time:tsToSeconds(tags[i]), text:body.slice(start,end)});
  }
  // The drawn text is trimmed, so trim the segments to match
  words[0].text=words[0].text.replace(/^\s+/,'');
  words[words.length-1].text=words[words.length-1].text.replace(/\s+$/,'');
  while(words.length && !words[0].text) words.shift();
  return words.length?words:null;
}

// Parses LRC text into sorted {time, text, words} entries. Handles multiple
// timestamps per line, 2- or 3-digit fractions, the [offset:±ms] header, and
// enhanced (word-timed) files — whose <mm:ss.xx> tags are timing data and must
// never survive into the text that gets drawn.
export function parseLRC(text){
  const lines=[];
  // Per the LRC convention "+" shifts the lyrics earlier against the audio.
  const off=text.match(OFFSET_TAG);
  const offsetSec=off?(+off[1])/1000:0;

  for(const raw of text.split(/\r?\n/)){
    const times=[...raw.matchAll(LINE_TS)];
    if(!times.length) continue;
    const body=raw.replace(LINE_TS,'');
    const txt=body.replace(WORD_TS,'').trim();
    for(const m of times){
      const time=tsToSeconds(m)-offsetSec;
      // Word timings are absolute, so they only describe the first placement
      // of a line reused at several timestamps (e.g. a shared chorus).
      const words=times.length===1?parseWords(body,time):null;
      lines.push({ time, text:txt, words });
    }
  }
  lines.sort((a,b)=>a.time-b.time);
  return lines;
}

function setSynced(lines, source){
  lyr.lines=lines;
  lyr.plain=false;
  lyr.loaded=lines.length>0;
  lyr.source=source;
  lyr.lastIdx=-2;
}

// Plain lyrics: distribute lines evenly across the playable window.
// Honest about it in the status — this is approximation, not sync.
function setPlain(text, duration, source){
  const rows=text.split(/\r?\n/).map(s=>s.trim()).filter(Boolean);
  if(!rows.length){ clearLyrics(); return; }
  const start=8, end=Math.max(start+rows.length, (duration||180)-8);
  const step=(end-start)/rows.length;
  lyr.lines=rows.map((t,i)=>({time:start+i*step, text:t, words:null}));
  lyr.plain=true;
  lyr.loaded=true;
  lyr.source=source;
  lyr.lastIdx=-2;
}

export function clearLyrics(){
  lyr.lines=[];
  lyr.loaded=false;
  lyr.plain=false;
  lyr.lastIdx=-2;
  closeLyricsModal();
  lyrStatus('');
}

/* ---------------- timing ---------------- */

// Binary search: index of the last line with time <= t, or -1 before the first.
export function activeIndex(t){
  const L=lyr.lines;
  let lo=0, hi=L.length-1, ans=-1;
  while(lo<=hi){
    const mid=(lo+hi)>>1;
    if(L[mid].time<=t){ ans=mid; lo=mid+1; } else hi=mid-1;
  }
  return ans;
}

// How long a final line with nothing after it stays on screen. Well-formed
// files end with a blank terminator line; the ones that don't would otherwise
// park their last line over the whole outro.
const LAST_LINE_HOLD = 8;

// Fractional characters revealed for a word-timed line, or null when the line
// carries no word timings (the caller falls back to whole-line progress).
function sweepChars(line, t, end){
  const w=line.words;
  if(!w || !w.length) return null;
  let i=-1;
  for(let k=0;k<w.length;k++){ if(w[k].time<=t) i=k; else break; }
  if(i<0) return 0;
  const wEnd=(i+1<w.length)?w[i+1].time:end;
  const f=clamp((t-w[i].time)/Math.max(0.001,wEnd-w[i].time),0,1);
  let chars=0;
  for(let k=0;k<i;k++) chars+=w[k].text.length;
  return chars + w[i].text.length*f;
}

// Everything the renderer needs for the 3-line stack, or null if
// there's nothing to draw.
export function getDisplay(){
  if(!lyr.loaded || !lyr.lines.length || !state.lyrics || !state.hasTrack) return null;
  const t=audio.currentTime + lyr.offsetMs/1000;
  const i=activeIndex(t);
  if(i!==lyr.lastIdx){
    lyr.lastIdx=i;
    lyr.animStart=performance.now();
  }
  const L=lyr.lines;
  let cur=i>=0?L[i]:null;
  const nxt=L[i+1]||null;
  let prv=i>0?L[i-1]:null;

  // Retire a held-open final line so the stack clears for the outro.
  if(cur && !nxt && t-cur.time>LAST_LINE_HOLD){ cur=null; prv=null; }
  // A blank timestamped line marks an instrumental gap rather than a lyric.
  // Drop the previous line too, so the gap reads as "nothing to sing yet,
  // here's what's coming" instead of an empty hole between two ghosts.
  if(cur && !cur.text) prv=null;

  let progress=0, chars=null;
  if(cur && cur.text){
    const end=nxt?nxt.time:cur.time+5;
    progress=clamp((t-cur.time)/Math.max(0.001,end-cur.time),0,1);
    chars=sweepChars(cur,t,end);
  }
  return {
    prev: prv?prv.text:'',
    active: cur?cur.text:'',
    next: nxt?nxt.text:'',
    progress,
    chars,               // non-null only for word-timed lines
    animP: clamp((performance.now()-lyr.animStart)/260,0,1),
    sweep: lyr.sweep && !lyr.plain   // sweep is meaningless on approximated timing
  };
}

/* ---------------- LRCLIB fetch ---------------- */

export function lyrStatus(msg,warn){
  const el=$('lyrStatus');
  el.textContent=msg||'';
  el.classList.toggle('warn',!!warn);
}

export async function fetchFromLRCLIB(){
  const title=state.title, artist=state.artist;
  if(!title){ lyrStatus('No title — fill in Track fields first',true); return; }
  lyrStatus('Searching LRCLIB…');
  try{
    const u=new URL('https://lrclib.net/api/get');
    u.searchParams.set('track_name',title);
    if(artist && artist!=='Unknown artist') u.searchParams.set('artist_name',artist);
    if(audio.duration>0) u.searchParams.set('duration',Math.round(audio.duration));
    const r=await fetch(u);
    if(r.ok){ applyRecord(await r.json()); return; }
    if(r.status===404){ await searchFallback(title,artist); return; }
    lyrStatus('LRCLIB error '+r.status,true);
  }catch(_){
    lyrStatus('Fetch failed — offline, or open the app via a local server',true);
  }
}

async function searchFallback(title,artist){
  const query=(artist && artist!=='Unknown artist'?artist+' ':'')+title;
  lyrStatus('No exact match — searching…');
  try{
    const u=new URL('https://lrclib.net/api/search');
    u.searchParams.set('track_name',title);
    if(artist && artist!=='Unknown artist') u.searchParams.set('artist_name',artist);
    let r=await fetch(u);
    let arr=r.ok?await r.json():[];
    if(!arr.length){
      // looser query: everything in one string
      const u2=new URL('https://lrclib.net/api/search');
      u2.searchParams.set('q',query);
      r=await fetch(u2);
      arr=r.ok?await r.json():[];
    }
    openLyricsModal(query);
    if(!arr.length){
      lyrStatus('No match on LRCLIB — search manually below',true);
      modalStatus('No matches — try different words',true);
      return;
    }
    lyrStatus('Multiple matches — pick one below');
    modalStatus(`${arr.length} result${arr.length===1?'':'s'} — pick one:`);
    renderModalResults(arr.slice(0,20));
  }catch(_){
    lyrStatus('Search failed — offline?',true);
  }
}

async function applyRecord(rec){
  if(rec.instrumental){
    clearLyrics();
    lyrStatus('Instrumental track — no lyrics');
    return;
  }
  if(rec.syncedLyrics){
    setSynced(parseLRC(rec.syncedLyrics),'LRCLIB');
    lyrStatus(`Synced lyrics found (${lyr.lines.length} lines)`);
  }else if(rec.plainLyrics){
    setPlain(rec.plainLyrics, audio.duration, 'LRCLIB');
    lyrStatus('Plain lyrics only — timing is approximated',true);
  }else if(rec.id){
    // search results occasionally omit the lyric bodies — fetch by id
    try{
      const r=await fetch('https://lrclib.net/api/get/'+rec.id);
      if(r.ok){ const full=await r.json(); if(full.syncedLyrics||full.plainLyrics){ applyRecord(full); return; } }
    }catch(_){/* fall through */}
    clearLyrics();
    lyrStatus('Record has no lyrics',true);
  }else{
    clearLyrics();
    lyrStatus('Record has no lyrics',true);
  }
}

/* ---------------- LRCLIB search modal ---------------- */
// A LRCLIB-style search popup: free-text query box + a picker list
// (title, duration, Synced/Plain tag) so a wrong or missing auto-match
// can always be corrected by hand, not just on first fetch.

export function openLyricsModal(query){
  $('lyrModal').hidden=false;
  $('lyrModalQuery').value=query||'';
  $('lyrModalQuery').focus();
}

export function closeLyricsModal(){
  $('lyrModal').hidden=true;
}

function modalStatus(msg,warn){
  const el=$('lyrModalStatus');
  el.textContent=msg||'';
  el.classList.toggle('warn',!!warn);
}

function escapeHtml(s){
  return String(s).replace(/[&<>"']/g, ch=>({'&':'&amp;','<':'&lt;','>':'&gt;','"':'&quot;',"'":'&#39;'}[ch]));
}

// LRCLIB's album field is user-submitted and very often just repeats the track
// or artist name, which reads as a glitch next to the title row above it.
function subtitleFor(rec){
  const artist=rec.artistName||'Unknown artist';
  const album=rec.albumName||'';
  const dupe=!album || album===artist || album===rec.trackName;
  return escapeHtml(artist)+(dupe?'':' · '+escapeHtml(album));
}

function renderModalResults(arr){
  const box=$('lyrModalResults');
  box.innerHTML='';
  for(const rec of arr){
    const b=document.createElement('button');
    b.className='modal-result';
    b.innerHTML=`
      <div class="mr-title">${escapeHtml(rec.trackName||'Untitled')}</div>
      <div class="mr-tags">
        <span class="mr-dur">${fmtTime(rec.duration)}</span>
        <span class="mr-badge ${rec.syncedLyrics?'synced':'plain'}">${rec.syncedLyrics?'Synced':'Plain'}</span>
      </div>
      <div class="mr-sub">${subtitleFor(rec)}</div>
    `;
    b.addEventListener('click',()=>{
      closeLyricsModal();
      applyRecord(rec);
    });
    box.appendChild(b);
  }
}

// Free-text keyword search — same /api/search?q= endpoint LRCLIB's own
// site search box uses, so it isn't limited to the loaded track's tags.
export async function runModalSearch(query){
  query=(query||'').trim();
  renderModalResults([]);
  if(!query){ modalStatus('Type something to search',true); return; }
  modalStatus('Searching…');
  try{
    const u=new URL('https://lrclib.net/api/search');
    u.searchParams.set('q',query);
    const r=await fetch(u);
    const arr=r.ok?await r.json():[];
    if(!arr.length){ modalStatus('No matches — try different words',true); return; }
    modalStatus(`${arr.length} result${arr.length===1?'':'s'} — pick one:`);
    renderModalResults(arr.slice(0,20));
  }catch(_){
    modalStatus('Search failed — offline?',true);
  }
}

/* ---------------- manual .lrc / paste fallback ---------------- */

export function ingestLyricsText(text, source){
  const parsed=parseLRC(text);
  if(parsed.length){
    setSynced(parsed, source);
    lyrStatus(`Synced lyrics loaded from ${source} (${parsed.length} lines)`);
  }else if(text.trim()){
    setPlain(text, audio.duration, source);
    lyrStatus(`Plain text loaded from ${source} — timing is approximated`,true);
  }else{
    lyrStatus('Nothing to parse',true);
  }
}

export function ingestLrcFile(file){
  if(!file) return;
  const reader=new FileReader();
  reader.onload=()=>ingestLyricsText(String(reader.result),'.lrc file');
  reader.onerror=()=>lyrStatus('Could not read file',true);
  reader.readAsText(file);
}
