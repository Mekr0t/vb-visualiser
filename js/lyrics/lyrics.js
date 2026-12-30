import { state } from '../core/state.js';
import { $, fmtTime, clamp } from '../core/utils.js';
import { audio } from '../audio/audio.js';
import { mediaTime, wallMs } from '../core/clock.js';
import { free, whenFree } from '../core/take.js';
import { parseLyricsfile, wordStarts, buildLines, gate, noveltyFor, sameSong, tidy, breathe,
  MIN_WORDS, DURATION_TOLERANCE } from './wordsync.js';

/*
  Lyrics pipeline (v2 — LRCLIB, no backend):
  1. Auto-fetch on track load: GET https://lrclib.net/api/get with
     track_name / artist_name / duration (from ID3 tags + metadata).
  2. On 404, fall back to /api/search and show a small picker.
  3. syncedLyrics (LRC) is parsed into [{time, text}].
  4. plainLyrics-only records get lines distributed evenly across the
     track — clearly labelled as approximate.
  Records with word timings (`lyricsfile`) replace the line-synced text once
  wordsync.js has found they fit the loaded audio. A record picked by hand
  gets its word timings even when they don't, with a warning.
  5. Manual fallback: upload a .lrc file or paste LRC/plain text.
  Offset is in-memory only (resets on reload) by design.
*/

export const lyr = {
  // Authoring order — always the order the words are sung, never re-sorted.
  // `time` may be null, meaning "not timed yet" (the editor's untimed rows).
  lines:[],        // [{time (s)|null, text, words}]
  // Playback view: the timed lines only, ascending. Rebuilt from `lines`
  // on every change so the render loop can binary-search it cheaply.
  timed:[],
  loaded:false,
  plain:false,     // true = timing approximated from plain lyrics
  offsetMs:0,
  source:'',       // 'LRCLIB' | '.lrc file' | 'pasted' | 'hand-synced'
  lastIdx:-2,      // for change detection (-2 = force refresh)
  animStart:0,     // line-change animation timestamp
  edited:false     // true once the editor has touched the lines
};

// Callbacks fired when the line list changes, so the editor UI and the
// autosave can react without lyrics.js needing to know about either. They get
// true for lyrics that come with the track: a saved sync or the LRCLIB fetch.
const changeHooks=[];
export function onLyricsChange(fn){ changeHooks.push(fn); }
let automatic=false;
const notifyChange=()=>{ for(const fn of changeHooks) fn(automatic); };

// What the user loads goes through here, so history.js can make it a step.
// `step` is what an earlier call returned, when this completes the same load.
let userEdit=(name,change)=>change();
export function onLyricsEdit(fn){ userEdit=fn; }

// Moves on every change to the lines. Anything that awaits before writing
// lyrics compares it, so a new track, a pick, an edit or a clear always wins.
let revision=0;
export const lyricsRevision=()=>revision;

// Sorting `lines` would scramble the lyric order the moment a timestamp is
// mistyped, so the sorted copy lives here instead. A stable sort keeps
// equal-timed lines (common in hand-syncing) in authoring order.
export function rebuildTimed(notify=true){
  revision++;
  lyr.timed=lyr.lines
    .map((l,i)=>({l,i}))
    .filter(e=>e.l.time!=null)
    .sort((a,b)=>(a.l.time-b.l.time)||(a.i-b.i))
    .map(e=>e.l);
  lyr.lastIdx=-2;
  if(notify) notifyChange();
}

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
  lyr.edited=false;
  rebuildTimed();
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
  lyr.edited=false;
  rebuildTimed();
}

export function clearLyrics(){
  revision++;
  lyr.lines=[];
  lyr.timed=[];
  lyr.loaded=false;
  lyr.plain=false;
  lyr.edited=false;
  lyr.lastIdx=-2;
  closeLyricsModal();
  lyrStatus('');
  notifyChange();
}

/* ---------------- timing ---------------- */

// Binary search over the timed view: index of the last line with time <= t,
// or -1 before the first.
export function activeIndex(t){
  const L=lyr.timed;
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

// True once every word in the line carries a time. A half-tapped line is
// deliberately not "word-timed": sweeping the timed prefix and then stalling
// looks broken, so it falls back to the whole-line fill until it's finished.
// Array.isArray rather than a truth test: this runs over every line on every
// lyrics change, so it's the first thing a malformed `words` would reach, and
// throwing here would take out whatever triggered the change.
export function wordsFullyTimed(line){
  return !!(line && Array.isArray(line.words) && line.words.length
            && line.words.every(w=>w && w.time!=null));
}

// Fractional characters revealed for a word-timed line, or null when the line
// carries no usable word timings (the caller falls back to line progress).
export function sweepChars(line, t, end){
  const w=line.words;
  if(!wordsFullyTimed(line)) return null;
  let i=-1;
  for(let k=0;k<w.length;k++){ if(w[k].time<=t) i=k; else break; }
  if(i<0) return 0;
  const wEnd=(i+1<w.length)?w[i+1].time:end;
  const f=clamp((t-w[i].time)/Math.max(0.001,wEnd-w[i].time),0,1);
  let chars=0;
  for(let k=0;k<i;k++) chars+=w[k].text.length;
  return chars + w[i].text.length*f;
}

// Forgets the line-change animation, so the next frame starts it afresh.
export function resetLyricAnim(){ lyr.lastIdx=-2; lyr.animStart=0; }

// Everything the renderer needs for the 3-line stack, or null if
// there's nothing to draw.
export function getDisplay(){
  if(!lyr.loaded || !lyr.timed.length || !state.lyrics || !state.hasTrack) return null;
  const t=mediaTime() + lyr.offsetMs/1000;
  const i=activeIndex(t);
  if(i!==lyr.lastIdx){
    lyr.lastIdx=i;
    lyr.animStart=wallMs();
  }
  const L=lyr.timed;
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
    lineStart: cur?.time ?? t,
    lineEnd: nxt?.time ?? (cur?.time??t)+LAST_LINE_HOLD,
    next: nxt?nxt.text:'',
    progress,
    chars,               // non-null only for word-timed lines
    // Word segments of the active line, for per-word animation. Null unless
    // every word is timed — half a line of timings animates worse than none.
    words: (cur && wordsFullyTimed(cur)) ? cur.words : null,
    t,                   // offset-adjusted clock, so effects can time themselves
    plain: lyr.plain,    // approximated timing: no effect built on it is honest
    animP: clamp((wallMs()-lyr.animStart)/260,0,1)
  };
}

/* ---------------- editing ---------------- */
/* All mutations go through here so `timed` and the autosave stay in step.
   Times are lower-clamped against the previous line: tapping along with a
   song is the main input method and a stray early tap would otherwise send
   the whole stack out of order. */

function markEdited(){
  lyr.edited=true;
  lyr.plain=false;      // hand timing supersedes the "approximate" label
  lyr.loaded=lyr.lines.length>0;
  if(!lyr.source.includes('hand-synced')) lyr.source='hand-synced';
}

// Largest time among the lines before i (skipping untimed ones), or null.
function timeFloor(i){
  for(let k=i-1;k>=0;k--) if(lyr.lines[k].time!=null) return lyr.lines[k].time;
  return null;
}

// A line may never start before the line above it — see the clamping note above.
function clampedLineTime(i,t){
  const floor=timeFloor(i);
  return Math.max(0, floor==null?t:Math.max(t,floor));
}

export function setLineTime(i,t){
  const line=lyr.lines[i];
  if(!line) return;
  const before=line.time;
  if(t==null){ line.time=null; }
  else{
    line.time=clampedLineTime(i,t);
  }
  // Moving a line carries its word timings along rather than dropping them —
  // a 100 ms nudge shouldn't cost you an enhanced file's word-level sync.
  if(line.words && before!=null && line.time!=null){
    const d=line.time-before;
    for(const w of line.words) w.time+=d;
  }else if(line.time==null){
    line.words=null;
  }
  markEdited();
  rebuildTimed();
}

// Stamps the playing position onto line i. Returns the time actually used.
export function stampLine(i){
  const t=audio.currentTime + (lyr.offsetMs/1000);
  setLineTime(i,t);
  return lyr.lines[i] ? lyr.lines[i].time : t;
}

export function setLineText(i,text){
  const line=lyr.lines[i];
  if(!line) return;
  line.text=text;
  line.words=null;         // the word segments no longer describe this text
  markEdited();
  rebuildTimed();
}

export function insertLine(i,text=''){
  lyr.lines.splice(i,0,{time:null,text,words:null});
  markEdited();
  rebuildTimed();
}

export function deleteLine(i){
  lyr.lines.splice(i,1);
  markEdited();
  rebuildTimed();
}

// Drops every timestamp but keeps the words — the starting point for syncing
// pasted lyrics from scratch.
export function clearTimes(){
  for(const l of lyr.lines){ l.time=null; l.words=null; }
  markEdited();
  rebuildTimed();
}

/* ---------------- word-level timing ---------------- */
/* Same tap-to-time idea one grain finer. Word segments keep their trailing
   whitespace so joining them reproduces the drawn line exactly — the sweep
   measures character offsets against that text, so any drift here would show
   up as a fill that stops in the wrong place. */

export function splitWords(text){
  const parts=text.match(/\S+\s*/g);
  return parts ? parts.map(p=>({time:null, text:p})) : [];
}

const CJK=/[぀-ヿ㐀-䶿一-鿿가-힯]/g;

// Rough syllable count, used only to decide how much of a line each word
// deserves. Latin gets the classic vowel-group heuristic; CJK scripts run
// about one syllable per character; anything else falls back to a length
// proxy. All of them are wrong in detail, but the distribution only needs
// long words to rank above short ones.
export function syllables(word){
  const raw=word.trim();
  if(!raw) return 0;
  const cjk=raw.match(CJK);
  if(cjk) return cjk.length;
  const w=raw.toLowerCase().replace(/[^a-z]/g,'');
  if(!w) return Math.max(1,Math.round(raw.length/3));
  if(w.length<=3) return 1;
  const groups=w.replace(/e$/,'').match(/[aeiouy]+/g);
  let n=groups?groups.length:1;
  if(/[^aeiouy]le$/.test(w)) n++;   // "ta-ble", "lit-tle"
  return Math.max(1,n);
}

// Nobody sings one syllable slower than this for long, so a two-word line
// sitting in front of a 15-second instrumental gets its words placed at the
// start of the window rather than smeared across the whole gap.
const MAX_SEC_PER_SYLLABLE=0.5;

/*
  Fills in word timings by weighting each word's share of its line's window by
  syllable count. The line boundaries are real — they came from LRCLIB or from
  tapping — so only the distribution inside them is a guess, and inside a
  three-second line a rough guess is enough for the word animations to read.

  Lines that already carry real word timings (enhanced .lrc, or hand-tapped)
  are left alone. Returns how many lines it filled.
*/
export function estimateWordTimes(){
  if(lyr.plain) return 0;      // guessing inside a guess; caller explains why
  const idx=lyr.lines.map((l,i)=>i).filter(i=>lyr.lines[i].time!=null);
  let filled=0;

  idx.forEach((i,k)=>{
    const line=lyr.lines[i];
    if(!line.text.trim()) return;                       // instrumental marker
    if(wordsFullyTimed(line) && !line.wordsEst) return; // real timings already
    const words=splitWords(line.text);
    if(!words.length) return;

    const start=line.time;
    const nextI=idx[k+1];
    const hardEnd=nextI!=null ? lyr.lines[nextI].time : start+LAST_LINE_HOLD;
    const syl=words.map(w=>syllables(w.text));
    const total=syl.reduce((a,b)=>a+b,0) || words.length;
    const end=Math.min(hardEnd, start+total*MAX_SEC_PER_SYLLABLE);
    const span=Math.max(0.2, end-start);

    let acc=0;
    words.forEach((w,j)=>{ w.time=start+(acc/total)*span; acc+=syl[j]; });
    line.words=words;
    line.wordsEst=true;        // marked so the editor can flag it for checking
    filled++;
  });

  if(filled){
    lyr.edited=true;           // deliberately not markEdited(): the source is
    lyr.loaded=lyr.lines.length>0;   // still LRCLIB, this only adds detail
    rebuildTimed();
  }
  return filled;
}

export function countEstimated(){
  return lyr.lines.filter(l=>l.wordsEst && wordsFullyTimed(l)).length;
}

/* ---------------- refining estimates against the audio ---------------- */

/*
  Assigns a line's words to actual onsets, in order, one each.

  Snapping each word to whatever onset is nearest its estimate doesn't work:
  when a line is sung much faster than its window suggests — the common case,
  since LRCLIB windows run to the next line, not to the end of the singing —
  every word after the first lands outside any sensible tolerance and keeps its
  wrong estimate.

  Two things fix that. Expected positions are rescaled onto the span the onsets
  actually occupy rather than the whole line window, which absorbs the global
  stretch. Then a small dynamic program picks the monotonic one-onset-per-word
  assignment with the lowest total cost, so the choice is made for the line as a
  whole instead of greedily per word. Cost is distance from the rescaled
  expectation, less a bonus for onset strength.

  Returns times for every word, or null when there are fewer onsets than words
  (a whispered or buried line) so the caller can keep the estimate instead.
*/
function assignToOnsets(onsets, syl, winStart, winEnd){
  const N=syl.length;
  const cand=[], stren=[];
  for(let i=0;i<onsets.times.length;i++){
    const t=onsets.times[i];
    if(t>=winStart-0.05 && t<=winEnd){ cand.push(t); stren.push(onsets.strength[i]); }
  }
  const M=cand.length;
  if(M<N || !N) return null;

  const total=syl.reduce((a,b)=>a+b,0)||N;
  const spanA=cand[0], spanB=cand[M-1];
  const span=Math.max(0.25, spanB-spanA);
  const exp=[]; let acc=0;
  for(let j=0;j<N;j++){ exp.push(spanA+(acc/total)*(spanB-spanA)); acc+=syl[j]; }

  let maxS=1e-6; for(const s of stren) if(s>maxS) maxS=s;
  const cost=(j,i)=>Math.abs(cand[i]-exp[j])/span - 0.25*(stren[i]/maxS);

  const INF=1e9;
  const dp=Array.from({length:N},()=>new Float64Array(M).fill(INF));
  const from=Array.from({length:N},()=>new Int32Array(M).fill(-1));
  for(let i=0;i<M;i++) dp[0][i]=cost(0,i);
  for(let j=1;j<N;j++){
    let bestPrev=INF, bestIdx=-1;
    for(let i=0;i<M;i++){
      if(i>0 && dp[j-1][i-1]<bestPrev){ bestPrev=dp[j-1][i-1]; bestIdx=i-1; }
      if(bestIdx>=0){ dp[j][i]=bestPrev+cost(j,i); from[j][i]=bestIdx; }
    }
  }
  let end=-1, best=INF;
  for(let i=N-1;i<M;i++) if(dp[N-1][i]<best){ best=dp[N-1][i]; end=i; }
  if(end<0) return null;

  const out=new Array(N);
  for(let j=N-1;j>=0;j--){ out[j]=cand[end]; end=from[j][end]; }
  return out;
}

/*
  Pulls estimated word times onto nearby vocal onsets. The estimate stays the
  prior — each word only moves if there's a real onset close to where it was
  predicted — so ambiguous passages degrade to the syllable spacing instead of
  being dragged somewhere worse by a stray drum hit.

  Because every word snaps independently, this handles the two things the
  estimate can't: a held note (the next word waits for the onset that actually
  follows it) and a tempo change mid-line (each word tracks its own local
  timing rather than a line-wide average).
*/
export function snapWordsToOnsets(onsets, stats=null){
  if(stats) Object.assign(stats,{
    eligibleWords:lyr.lines.reduce((n,l)=>n+(l.time!=null && l.wordsEst ? l.words?.length||0 : 0),0),
    assignedWords:0,assignedLines:0,changedLines:0
  });
  if(!onsets || !onsets.times.length) return 0;
  const idx=lyr.lines.map((l,i)=>i).filter(i=>lyr.lines[i].time!=null);
  let refined=0;

  idx.forEach((i,k)=>{
    const line=lyr.lines[i];
    if(!line.wordsEst || !line.words || !line.words.length) return;
    const nextI=idx[k+1];
    const end=nextI!=null ? lyr.lines[nextI].time : line.time+LAST_LINE_HOLD;
    const words=line.words;
    const syl=words.map(w=>syllables(w.text));
    // Look for the line's onsets only as far as it could plausibly still be
    // being sung. A line window runs to the *next line*, so it often spans an
    // instrumental gap, and a stray hit out there would otherwise stretch the
    // assignment span and drag the last word with it.
    const total=syl.reduce((a,b)=>a+b,0)||words.length;
    const searchEnd=Math.min(end, line.time+total*MAX_SEC_PER_SYLLABLE);
    // Prefer the tight window, widen only if it doesn't hold enough onsets to
    // give every word one. That resolves the two ways a far-off onset shows up:
    // an instrumental hit past the end of the line (tight window excludes it)
    // versus a genuinely held final note (tight window comes up short, so we
    // widen and the DP takes it).
    const placed=assignToOnsets(onsets, syl, line.time, searchEnd)
              || assignToOnsets(onsets, syl, line.time, end);
    if(!placed) return;                  // too few either way — estimate stands
    if(stats){ stats.assignedWords+=words.length; stats.assignedLines++; }

    let moved=false, prev=-Infinity;
    words.forEach((w,j)=>{
      let t=placed[j];
      if(j===0 && t<line.time) t=line.time;   // never before the line appears
      if(t<=prev+0.03) t=prev+0.03;
      if(t>=end) t=Math.max(prev+0.03, end-0.02);
      if(Math.abs(t-w.time)>0.005) moved=true;
      w.time=t;
      prev=t;
    });
    if(moved) refined++;
  });

  if(refined){ lyr.edited=true; rebuildTimed(); }
  if(stats) stats.changedLines=refined;
  return refined;
}

// Guarantees line i has word segments that match its current text. Re-splits
// after a text edit (which nulls `words`) so the chips can't describe words
// that are no longer there.
export function ensureWords(i){
  const line=lyr.lines[i];
  if(!line) return [];
  const usable=Array.isArray(line.words);
  const rejoined=usable ? line.words.map(w=>(w&&w.text)||'').join('') : null;
  if(!usable || rejoined!==line.text) line.words=splitWords(line.text);
  return line.words;
}

export function setWordTime(li,wi,t){
  const line=lyr.lines[li];
  if(!line || !line.words || !line.words[wi]) return;
  if(t==null){
    line.words[wi].time=null;
    markEdited();
    rebuildTimed();
    return;
  }
  // The first word defines where the line starts, so tapping it moves the
  // line. Without this the word gets clamped forward to the line's existing
  // time — tap at 0:06 on a line sitting at 0:08 and you'd silently record
  // 0:08, which is the opposite of what the tap meant.
  if(wi===0) line.time=clampedLineTime(li,t);

  // Floor is the line's own start, then any earlier word already stamped.
  let floor=line.time!=null?line.time:0;
  for(let k=wi-1;k>=0;k--){
    if(line.words[k].time!=null){ floor=Math.max(floor,line.words[k].time); break; }
  }
  line.words[wi].time=Math.max(0,Math.max(t,floor));
  line.wordsEst=false;    // touched by hand, so no longer flagged as a guess
  markEdited();
  rebuildTimed();
}

// Stamps the playing position onto word wi of line li. Returns the time used.
export function stampWord(li,wi){
  const t=audio.currentTime + (lyr.offsetMs/1000);
  setWordTime(li,wi,t);
  const w=lyr.lines[li] && lyr.lines[li].words && lyr.lines[li].words[wi];
  return w ? w.time : t;
}

export function clearWordTimes(i){
  const line=lyr.lines[i];
  if(!line || !line.words) return;
  for(const w of line.words) w.time=null;
  line.wordsEst=false;
  markEdited();
  rebuildTimed();
}

// Rows whose time runs backwards against the following row. The editor flags
// these rather than silently reordering the user's lyrics.
export function outOfOrderRows(){
  const bad=new Set();
  let last=null, lastIdx=-1;
  lyr.lines.forEach((l,i)=>{
    if(l.time==null) return;
    if(last!=null && l.time<last){ bad.add(i); bad.add(lastIdx); }
    last=l.time; lastIdx=i;
  });
  return bad;
}

/* ---------------- .lrc export ---------------- */

function fmtLrcTime(t){
  const cs=Math.max(0,Math.round(t*100));
  const m=Math.floor(cs/6000), s=Math.floor(cs/100)%60, c=cs%100;
  return `${String(m).padStart(2,'0')}:${String(s).padStart(2,'0')}.${String(c).padStart(2,'0')}`;
}

// Serialises the current lines back to LRC. Word timings survive the round
// trip as enhanced <mm:ss.xx> tags. Untimed lines are omitted — an LRC line
// without a timestamp isn't a line any parser will read back.
export function toLRC(){
  const head=[];
  if(state.title)  head.push(`[ti:${state.title}]`);
  if(state.artist && state.artist!=='Unknown artist') head.push(`[ar:${state.artist}]`);
  head.push('[re:VB Visualizer]');
  const body=lyr.lines
    .filter(l=>l.time!=null)
    .slice()
    .sort((a,b)=>a.time-b.time)
    .map(l=>{
      // Only fully-timed lines export as enhanced; a partial one would read
      // back as word timings that were never actually set.
      if(wordsFullyTimed(l)){
        return `[${fmtLrcTime(l.time)}]`+l.words.map(w=>`<${fmtLrcTime(w.time)}>${w.text}`).join('');
      }
      return `[${fmtLrcTime(l.time)}]${l.text}`;
    });
  return head.concat(body).join('\n')+'\n';
}

export function downloadLRC(){
  const name=`${(state.artist&&state.artist!=='Unknown artist')?state.artist+' - ':''}${state.title||'lyrics'}`
    .replace(/[\\/:*?"<>|]/g,'_');
  const blob=new Blob([toLRC()],{type:'text/plain;charset=utf-8'});
  const url=URL.createObjectURL(blob);
  const a=document.createElement('a');
  a.href=url; a.download=name+'.lrc';
  document.body.appendChild(a); a.click(); a.remove();
  setTimeout(()=>URL.revokeObjectURL(url),1000);
}

/* ---------------- autosave ---------------- */
/* Hand-syncing a song is minutes of work; losing it to a stray refresh would
   make the editor untrustworthy. Saves are keyed on the audio file rather than
   the title fields, so renaming the track in the UI doesn't orphan them. */

const STORE_PREFIX='vb.sync.';
const STORE_KEEP=20;

export function syncKey(){
  const projectId=new URL(location.href).searchParams.get('project');
  if(projectId) return STORE_PREFIX+'project.'+projectId;
  const id=state.fileName || `${state.title}|${state.artist}`;
  if(!id) return null;
  const dur=isFinite(audio.duration)?Math.round(audio.duration):0;
  return STORE_PREFIX+encodeURIComponent(id.toLowerCase())+'.'+dur;
}

function prune(){
  try{
    const keys=Object.keys(localStorage).filter(k=>k.startsWith(STORE_PREFIX));
    if(keys.length<=STORE_KEEP) return;
    keys.map(k=>{
      let at=0;
      try{ at=JSON.parse(localStorage.getItem(k)).savedAt||0; }catch(_){}
      return {k,at};
    })
    .sort((a,b)=>a.at-b.at)
    .slice(0,keys.length-STORE_KEEP)
    .forEach(e=>localStorage.removeItem(e.k));
  }catch(_){/* storage disabled or full — nothing to prune */}
}

export function saveSync(){
  const key=syncKey();
  if(!key || !lyr.edited || !lyr.lines.length) return false;
  try{
    localStorage.setItem(key, JSON.stringify({
      v:1, savedAt:Date.now(), source:lyr.source,
      lines:lyr.lines.map(l=>({t:l.time, x:l.text, w:l.words, e:l.wordsEst||undefined}))
    }));
    prune();
    return true;
  }catch(_){ return false; }   // private mode / quota — editing still works
}

/* Everything is validated on the way in, for the same reason prefs.js does it:
   a stale or hand-edited entry must not be able to wedge the app. It matters
   more here than there. restoreSync runs from the `loadedmetadata` handler, so
   anything that throws inside it takes the LRCLIB auto-fetch down with it and
   the track loads with no lyrics and no explanation — and a record whose shape
   is merely *wrong* rather than fatal blows up later, in the editor, on a line
   the user is halfway through tapping.

   A record that doesn't validate is rejected whole rather than repaired: half
   a restored sync is worse than none, because it looks like it worked. It's
   left in storage rather than deleted — unreadable here isn't proof it's
   worthless, and throwing away minutes of tapping is not this function's call. */
function readSavedLines(raw){
  if(!Array.isArray(raw) || !raw.length) return null;
  const time=v=>(typeof v==='number' && isFinite(v)) ? v : null;
  const out=[];
  for(const l of raw){
    if(!l || typeof l!=='object' || Array.isArray(l)) return null;
    const text = typeof l.x==='string' ? l.x : '';
    let words=null;
    if(l.w!=null){
      if(!Array.isArray(l.w)) return null;
      for(const w of l.w){
        if(!w || typeof w!=='object' || typeof w.text!=='string') return null;
      }
      words=l.w.map(w=>({time:time(w.time), text:w.text}));
      // Segments that don't rejoin to the line no longer describe it, and the
      // sweep measures character offsets against exactly this text. Drop them
      // and keep the line — ensureWords will re-split it on demand.
      if(words.map(w=>w.text).join('')!==text) words=null;
    }
    out.push({time:time(l.t), text, words, wordsEst:!!l.e});
  }
  return out;
}

// Returns true when a saved hand-sync was restored for the loaded track.
export function restoreSync(){
  const key=syncKey();
  if(!key) return false;
  let rec=null;
  try{ rec=JSON.parse(localStorage.getItem(key)||'null'); }catch(_){}
  if(!rec || typeof rec!=='object') return false;
  const lines=readSavedLines(rec.lines);
  if(!lines) return false;
  lyr.lines=lines;
  lyr.loaded=true;
  lyr.plain=false;
  lyr.edited=true;
  lyr.source=typeof rec.source==='string' ? rec.source : 'hand-synced';
  automatic=true;
  try{ rebuildTimed(); }finally{ automatic=false; }
  return true;
}

export function discardSync(){
  const key=syncKey();
  if(key) try{ localStorage.removeItem(key); }catch(_){}
}

export function hasSavedSync(){
  const key=syncKey();
  if(!key) return false;
  try{ return !!localStorage.getItem(key); }catch(_){ return false; }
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
  const mine=++revision;
  try{
    const u=new URL('https://lrclib.net/api/get');
    u.searchParams.set('track_name',title);
    if(artist && artist!=='Unknown artist') u.searchParams.set('artist_name',artist);
    if(audio.duration>0) u.searchParams.set('duration',Math.round(audio.duration));
    const r=await fetch(u);
    const rec=r.ok?await r.json():null;
    await free();                     // not into the middle of a take
    if(mine!==revision) return;       // another track or a manual choice since
    if(rec){ await applyRecord(rec,true); return; }
    if(r.status===404){ await searchFallback(title,artist,mine); return; }
    lyrStatus('LRCLIB error '+r.status,true);
  }catch(_){
    if(mine===revision) lyrStatus('Fetch failed — offline, or open the app via a local server',true);
  }
}

async function searchFallback(title,artist,mine){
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
    await free();
    if(mine!==revision) return;
    openLyricsModal(query);
    if(!arr.length){
      lyrStatus('No match on LRCLIB — search manually below',true);
      modalStatus('No matches — try different words',true);
      return;
    }
    lyrStatus('Multiple matches — pick one below');
    modalStatus(`${arr.length} result${arr.length===1?'':'s'} — pick one:`);
    renderModalResults(arr);
  }catch(_){
    if(mine===revision) lyrStatus('Search failed — offline?',true);
  }
}

// Length of the loaded track, or 0 when there is none to compare against.
function trackDuration(){
  const d=audio.duration;
  return state.hasTrack && isFinite(d) && d>0 ? d : 0;
}

/* Shows a record's lyrics at once, line-synced, then swaps in its word timings.
   `auto` marks the fetch on track load, which uses them only if they fit the
   audio and may borrow them from another record of the same song. A manual
   pick uses any that can be read. */
export async function applyRecord(rec, auto=false){
  const change=(fn,step)=>{
    if(!auto) return userEdit('Load lyrics',fn,step);
    automatic=true;
    try{ fn(); }finally{ automatic=false; }
  };
  const none=(message,warn)=>change(()=>{ clearLyrics(); lyrStatus(message,warn); });
  let mine=++revision;
  if(rec.instrumental){
    none('Instrumental track — no lyrics');
    return;
  }
  let base, step, warn=false;
  if(rec.syncedLyrics){
    step=change(()=>{
      setSynced(parseLRC(rec.syncedLyrics),'LRCLIB');
      lyrStatus(base=`Synced lyrics found (${lyr.lines.length} lines)`);
    });
  }else if(rec.plainLyrics){
    warn=true;
    step=change(()=>{
      setPlain(rec.plainLyrics, audio.duration, 'LRCLIB');
      lyrStatus(base='Plain lyrics only — timing is approximated',true);
    });
  }else if(rec.id){
    // search results occasionally omit the lyric bodies — fetch by id
    try{
      const r=await fetch('https://lrclib.net/api/get/'+rec.id);
      const full=r.ok?await r.json():null;
      await free({asked:!auto});
      if(mine!==revision) return;
      if(full && (full.syncedLyrics||full.plainLyrics)) return applyRecord(full,auto);
    }catch(_){/* fall through */}
    if(mine!==revision) return;
    none('Record has no lyrics',true);
    return;
  }else{
    none('Record has no lyrics',true);
    return;
  }
  // The automatic fetch also looks further when this record has none.
  if(!rec.hasWordSync && !(auto && trackDuration())) return;

  mine=revision;
  const checking=`${base} — checking word timings…`;
  lyrStatus(checking,warn);
  const found=await findWords(rec, auto, ()=>mine!==revision);
  await free({asked:!auto});
  if(mine!==revision){
    // An edit keeps its lines; just don't leave "checking…" behind.
    if($('lyrStatus').textContent===checking) lyrStatus(base,warn);
    return;
  }
  if(found.lines){
    change(()=>{
      setSynced(found.lines,'LRCLIB');
      const n=found.lines.filter(l=>l.text).length;
      if(found.unverified) lyrStatus(`Word-synced lyrics loaded (${n} lines) — unverified, no track to check against`,true);
      else if(found.why) lyrStatus(`Word-synced lyrics loaded (${n} lines) — ${found.why}`,true);
      else lyrStatus(`Word-synced lyrics found (${n} lines)`);
    },step??null);
    return;
  }
  lyrStatus(found.why?`${base} — ${found.why}`:base, warn);
}

const WHY={
  off:'word timings didn\'t fit this audio',
  few:'too few word timings to check',
  broken:'word timings unreadable',
  error:'couldn\'t check word timings'
};

/* One record's word timings against the loaded track: {verdict, lines, z}.
   `lines` are safe to use; `unchecked` are unshifted ones that did not pass.
   `seen` remembers results by timings, since LRCLIB holds many copies. */
async function judgeRecord(rec, duration, seen){
  let parsed;
  try{ parsed=await parseLyricsfile(rec.lyricsfile, Math.max(duration,+rec.duration||0)); }
  catch(_){ return {verdict:'broken'}; }
  const starts=wordStarts(parsed);
  if(!starts.length) return {verdict:'broken'};
  if(!duration) return {verdict:'unverified', lines:buildLines(parsed,0,0)};
  const failed=verdict=>({verdict, unchecked:buildLines(parsed,0,duration)});
  if(starts.length<MIN_WORDS) return failed('few');
  const key=starts.join();
  let result=seen && seen.get(key);
  if(!result){
    try{ result=gate(await noveltyFor(state.audioFile), starts); }
    catch(_){ return failed('error'); }
    if(seen) seen.set(key,result);
  }
  if(!result.accepted) return {...failed('off'), z:result.z};
  return {verdict:'fit', z:result.z, lines:buildLines(parsed,result.shift,duration)};
}

// {lines} when some word timings can be used (with `why` if a manual pick's did
// not pass the check), else {why} (null: there were none)
async function findWords(rec, auto, stale){
  const duration=trackDuration();
  if(auto && duration && !state.audioFile) return {why:WHY.error};
  const seen=new Map();
  let why=null;
  if(rec.hasWordSync){
    const own=await judgeRecord(rec,duration,seen);
    if(own.lines) return {lines:own.lines, unverified:own.verdict==='unverified'};
    why=WHY[own.verdict];
    if(!auto && own.unchecked) return {lines:own.unchecked, why};
  }
  if(!auto || !duration || stale()) return {why};

  // Other records of the same song may have been timed to this very audio.
  const artist=state.artist && state.artist!=='Unknown artist' ? state.artist : rec.artistName||'';
  const title=rec.trackName||state.title;
  let others=[];
  try{
    const u=new URL('https://lrclib.net/api/search');
    u.searchParams.set('track_name',tidy(title));
    if(artist) u.searchParams.set('artist_name',artist);
    const r=await fetch(u);
    const arr=r.ok?await r.json():[];
    if(Array.isArray(arr)) others=arr.slice(0,20);
  }catch(_){/* the lines we have still stand */}

  let best=null;
  for(const other of others){
    if(stale()) return {why};
    if(!other?.hasWordSync || !sameSong(other,title,artist,duration)) continue;
    const res=await judgeRecord(other,duration,seen);
    if(res.lines && (!best || res.z>best.z)) best=res;
    else if(!res.lines) why=why||WHY[res.verdict];
    await breathe();
  }
  return best ? {lines:best.lines} : {why};
}

/* ---------------- LRCLIB search modal ---------------- */
// A LRCLIB-style search popup: free-text query box + a picker list
// (title, duration, Word sync/Synced/Plain tag) so a wrong or missing
// auto-match can always be corrected by hand, not just on first fetch.

// Bumped by a new list, a new search and closing: stops the background check.
let listRun=0;

export function openLyricsModal(query){
  $('lyrModal').hidden=false;
  $('lyrModalQuery').value=query||'';
  $('lyrModalQuery').focus();
}

export function closeLyricsModal(){
  listRun++;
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

const lengthFits=(rec,duration)=>Math.abs(rec.duration-duration)<=DURATION_TOLERANCE;

// Matching length first, then word sync, synced, plain; ties keep LRCLIB's order.
export function rankResults(arr, duration=0){
  const rank=r=>(duration && lengthFits(r,duration)?10:0)+(r.hasWordSync?2:r.syncedLyrics?1:0);
  return arr.slice().sort((a,b)=>rank(b)-rank(a));
}

const srOnly=text=>`<span class="sr-only"> ${escapeHtml(text)}</span>`;

function durationTag(rec, duration){
  const off=duration && rec.duration>0 && !lengthFits(rec,duration);
  if(!off) return `<span class="mr-dur">${fmtTime(rec.duration)}</span>`;
  const note=`Your track is ${fmtTime(duration)}`;
  return `<span class="mr-dur off" title="${note}"><span aria-hidden="true">≠ </span>${fmtTime(rec.duration)}${srOnly('('+note+')')}</span>`;
}

function badgeTag(rec){
  if(rec.hasWordSync) return '<span class="mr-badge word">Word sync</span>';
  return rec.syncedLyrics ? '<span class="mr-badge synced">Synced</span>'
                          : '<span class="mr-badge plain">Plain</span>';
}

function paintVerdict(badge, verdict){
  if(verdict==='fit'){
    badge.title='Checked: the word timings line up with your track';
    badge.innerHTML='Word sync <span aria-hidden="true">✓</span>'+srOnly('(fits your track)');
  }else if(verdict==='off' || verdict==='broken'){
    badge.classList.add('off');
    badge.title=verdict==='off'
      ? 'The word timings don\'t line up with your track. Picking this loads them anyway.'
      : 'The word timings can\'t be read. Picking this uses its line times.';
    badge.innerHTML='Word sync · off'+srOnly('('+badge.title+')');
  }else if(verdict==='few'){
    badge.title='Too few words to check against your track';
  }
}

// Marks which listed word timings fit the track, one record at a time and in
// place: rows never move under the pointer.
async function checkListed(rows, run){
  const duration=trackDuration();
  if(!duration || !state.audioFile) return;
  const seen=new Map();
  for(const {rec,el} of rows){
    if(!rec.hasWordSync || !lengthFits(rec,duration)) continue;
    await breathe();
    if(run!==listRun) return;
    const {verdict}=await judgeRecord(rec,duration,seen);
    if(run!==listRun) return;
    paintVerdict(el.querySelector('.mr-badge'),verdict);
  }
}

export function renderModalResults(arr){
  const run=++listRun;
  const box=$('lyrModalResults');
  box.innerHTML='';
  const duration=trackDuration();
  const rows=[];
  for(const rec of rankResults(arr,duration).slice(0,20)){
    const b=document.createElement('button');
    b.className='modal-result';
    b.innerHTML=`
      <div class="mr-title">${escapeHtml(rec.trackName||'Untitled')}</div>
      <div class="mr-tags">
        ${durationTag(rec,duration)}
        ${badgeTag(rec)}
      </div>
      <div class="mr-sub">${subtitleFor(rec)}</div>
    `;
    b.addEventListener('click',()=>{
      closeLyricsModal();
      applyRecord(rec);
    });
    box.appendChild(b);
    rows.push({rec,el:b});
  }
  return checkListed(rows,run);
}

// Free-text keyword search — same /api/search?q= endpoint LRCLIB's own
// site search box uses, so it isn't limited to the loaded track's tags.
export async function runModalSearch(query){
  query=(query||'').trim();
  renderModalResults([]);
  const run=listRun;
  if(!query){ modalStatus('Type something to search',true); return; }
  modalStatus('Searching…');
  try{
    const u=new URL('https://lrclib.net/api/search');
    u.searchParams.set('q',query);
    const r=await fetch(u);
    const arr=r.ok?await r.json():[];
    if(run!==listRun) return;        // closed, or a newer search
    if(!arr.length){ modalStatus('No matches — try different words',true); return; }
    modalStatus(`${arr.length} result${arr.length===1?'':'s'} — pick one:`);
    renderModalResults(arr);
  }catch(_){
    if(run===listRun) modalStatus('Search failed — offline?',true);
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
  reader.onload=()=>whenFree(()=>userEdit('Load lyrics',()=>ingestLyricsText(String(reader.result),'.lrc file')),{asked:true});
  reader.onerror=()=>lyrStatus('Could not read file',true);
  reader.readAsText(file);
}
