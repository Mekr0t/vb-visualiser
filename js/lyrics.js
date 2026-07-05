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
  lines:[],        // [{time (s), text}] sorted by time
  loaded:false,
  plain:false,     // true = timing approximated from plain lyrics
  sweep:false,     // karaoke sweep toggle (line-based, not word-accurate)
  offsetMs:0,
  source:'',       // 'LRCLIB' | '.lrc file' | 'pasted'
  lastIdx:-2,      // for change detection (-2 = force refresh)
  animStart:0      // line-change animation timestamp
};

/* ---------------- parsing ---------------- */

// Parses LRC text into sorted {time, text} entries.
// Handles multiple timestamps per line and 2- or 3-digit fractions.
export function parseLRC(text){
  const lines=[];
  const re=/\[(\d{1,2}):(\d{2})(?:[.:](\d{1,3}))?\]/g;
  for(const raw of text.split(/\r?\n/)){
    const times=[...raw.matchAll(re)];
    if(!times.length) continue;
    const txt=raw.replace(re,'').trim();
    for(const m of times){
      const frac = m[3] ? (+m[3].padEnd(3,'0'))/1000 : 0;
      lines.push({ time:(+m[1])*60 + (+m[2]) + frac, text:txt });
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
  lyr.lines=rows.map((t,i)=>({time:start+i*step, text:t}));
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
  const cur=i>=0?L[i]:null;
  const nxt=L[i+1]||null;
  const prv=i>0?L[i-1]:null;

  let progress=0;
  if(cur){
    const end=nxt?nxt.time:cur.time+5;
    progress=clamp((t-cur.time)/Math.max(0.001,end-cur.time),0,1);
  }
  return {
    prev: prv?prv.text:'',
    active: cur?cur.text:'',
    next: nxt?nxt.text:'',
    progress,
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
      <div class="mr-sub">${escapeHtml(rec.trackName||'')} - ${escapeHtml(rec.artistName||'Unknown artist')}</div>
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
