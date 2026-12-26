/*
  Word-timed lyrics from LRCLIB's `lyricsfile`, checked against the audio.
  Records are crowd-sourced and often off by 0.3–1.4 s, so a matching title is
  not enough: to fit, word starts have to line up with what is heard.

  A port of pipeline/lrclib.py — same parsing, same constants, same accept
  rule — so the app and the pipeline judge a record the same way. No DOM and no
  app state here; lyrics.js decides what to do with the answers.
*/
import { fft } from '../audio/fft.js';

const MAX_YAML=200000, MAX_LINES=2000, MAX_WORDS=200;
const MAX_TEXT=2000;               // one word or line; also bounds clean() below
export const DURATION_TOLERANCE=3; // same master; other edits differ by more

const RATE=16000, HOP=160, FFT=512;   // 10 ms steps, fine enough to see 0.1 s errors
const BAND=[300,4000];                // where consonants and vowel onsets live
const CLIP=0.98;                      // single huge hits must not decide the score
const STEP=0.02, REACH=250;           // shifts of -5..5 s
const NEAR=0.2, FAR=0.3;              // plausible correction / shifts that serve as the baseline
const MIN_Z=3;                        // this far above chance, and above every far shift
export const MIN_WORDS=30;            // fewer give a noisy score
const LONG_GAP=2;                     // after this much silence the finished line is cleared

/* ---------------- identity ---------------- */

// Suffixes that do not make it another recording. Remix, live etc. stay.
const SAME=String.raw`(?:feat|ft|featuring|remaster|remastered|from|soundtrack|ost)\b`;
const BRACKETED=new RegExp(String.raw`\s*[(\[][^()\[\]]*\b`+SAME+String.raw`[^()\[\]]*[)\]]`,'gi');
const DASHED=/\s+-\s+(?:[^-]*\b(?:remaster|remastered)\b.*|from\b.*)$/i;
const FEATURING=/\s+(?:feat\.?|ft\.?|featuring)\s.*$/i;
const OTHER_ARTISTS=/\s*(?:,|;|&|\s(?:feat\.?|ft\.?|featuring)\s).*$/i;

export function tidy(name){
  return String(name).replace(BRACKETED,'').replace(DASHED,'').replace(FEATURING,'').trim();
}

function normalise(text){
  return String(text).normalize('NFKD').toLowerCase().replace(/&/g,' and ')
    .replace(/[\p{M}'’‘`]/gu,'').replace(/[^\p{L}\p{N}]+/gu,' ').trim();
}

// Whether a search record is this recording. Without an artist there is nothing
// to tell two songs of the same name apart, so it has to be given.
export function sameSong(rec, title, artist, duration){
  if(!rec || typeof rec!=='object' || rec.instrumental) return false;
  const {trackName:name, artistName:by, duration:length}=rec;
  const want=normalise(tidy(title));
  if(typeof name!=='string' || !want || normalise(tidy(name))!==want) return false;
  if(typeof by!=='string' || !normalise(artist)) return false;
  const primary=s=>normalise(s.replace(OTHER_ARTISTS,''));
  if(normalise(by)!==normalise(artist) && primary(by)!==primary(String(artist))) return false;
  return typeof length==='number' && Math.abs(length-duration)<=DURATION_TOLERANCE;
}

/* ---------------- lyricsfile ---------------- */

const TAGS=[/\[offset:\s*[+-]?\d+\s*\]/gi,
            /\[\d{1,3}:\d{2}(?:[.:]\d{1,3})?\]/g,
            /<\d{1,3}:\d{2}(?:[.:]\d{1,3})?>/g];

// Text that parseLRC cannot mistake for a timestamp or a new line.
function clean(text){
  if(text.length>MAX_TEXT) throw new Error('Lyricsfile has oversized text');
  text=text.replace(/[\x00-\x1f\x7f\u2028\u2029\p{Cs}]+/gu,' ');
  let before=null;
  while(before!==text){     // removing one tag can join another together
    before=text;
    for(const re of TAGS) text=text.replace(re,'');
  }
  return text;
}

// Only parsed when needed, so most visits never download the YAML reader.
const loadYaml=()=>import('../vendor/js-yaml.js').then(m=>m.default);

const isMap=v=>!!v && typeof v==='object' && !Array.isArray(v);

/* [{start, end, text, words:[{time,text}]}] in seconds, sorted by start.
   Throws when the file is missing or malformed. `duration` only bounds what
   counts as a believable timestamp. */
export async function parseLyricsfile(source, duration){
  if(typeof source!=='string' || !source || source.length>MAX_YAML) throw new Error('No usable lyricsfile');
  const yaml=await loadYaml();
  const data=yaml.load(source,{schema:yaml.CORE_SCHEMA});
  if(!isMap(data) || !Array.isArray(data.lines) || data.lines.length>MAX_LINES)
    throw new Error('Lyricsfile has no list of lines');
  const metadata=isMap(data.metadata)?data.metadata:{};
  const limit=(duration>0 && Number.isFinite(duration) ? duration+10 : 86400)*1000;

  const number=(value,low=0)=>{
    if(typeof value!=='number' || !Number.isFinite(value) || value<low || value>limit)
      throw new Error('Lyricsfile has a bad timestamp');
    return value/1000;
  };
  // Same sign as the LRC [offset:] tag: positive means earlier.
  const offset=number(metadata.offset_ms||0,-10000);
  const time=value=>number(value)-offset;

  // YAML aliases can repeat one string many times over; real files never
  // carry more text than their own size.
  let budget=MAX_YAML;
  const spend=text=>{
    budget-=text.length+1;
    if(budget<0) throw new Error('Lyricsfile has oversized text');
    return clean(text);
  };

  const lines=[];
  for(const item of data.lines){
    if(!isMap(item) || (item.text!==undefined && typeof item.text!=='string'))
      throw new Error('Lyricsfile has a malformed line');
    const raw=item.words||[];
    if(!Array.isArray(raw) || raw.length>MAX_WORDS) throw new Error('Lyricsfile has malformed words');
    const words=[];
    for(const word of raw){
      if(!isMap(word) || typeof word.text!=='string') throw new Error('Lyricsfile has a malformed word');
      const at=time(word.start_ms), text=spend(word.text);
      if(text.trim()) words.push({time:at, text});
      else if(words.length && text) words[words.length-1].text+=text;
    }
    let start=time(item.start_ms);
    let end=null;
    if(item.end_ms!=null) end=time(item.end_ms);
    else if(words.length && raw[raw.length-1].end_ms!=null) end=time(raw[raw.length-1].end_ms);
    let text;
    if(words.length){
      start=Math.min(start,words[0].time);
      const last=words[words.length-1];
      if(end==null || end<=last.time) end=last.time+1.5;
      // The drawn text is trimmed, so the segments have to match it
      words[0].text=words[0].text.replace(/^\s+/,'');
      last.text=last.text.replace(/\s+$/,'');
      text=words.map(w=>w.text).join('');
    }else{
      text=spend(item.text||'').trim();
    }
    lines.push({start, end, text, words});
  }
  return lines.sort((a,b)=>a.start-b.start);
}

export const wordStarts=lines=>lines.flatMap(l=>l.words.map(w=>w.time));

/* Parsed lines -> the {time, text, words} shape parseLRC produces, shifted,
   monotonic and inside the track, with a blank line where finished text
   should clear. `duration` 0 means unknown. */
export function buildLines(lines, shift=0, duration=0){
  const last=duration>0 ? Math.max(0,duration-0.05) : Infinity;
  const fit=(time,floor)=>Math.min(Math.max(time+shift,floor,0),last);
  const out=[];
  let floor=0;
  lines.forEach((line,i)=>{
    const start=floor=fit(line.start,floor);
    let reached=start;
    const words=line.words.map(w=>({time:(reached=fit(w.time,reached)), text:w.text}));
    out.push({time:start, text:line.text, words:words.length?words:null});
    if(!line.text) return;
    let end=line.end;
    const final=i+1===lines.length;
    if(final && end==null) end=line.start+Math.min(9,Math.max(2,1.5+0.6*line.text.split(/\s+/).length));
    if(end==null) return;
    const following=final?last:fit(lines[i+1].start,floor);
    const cleared=fit(end,reached);
    if((final && cleared>reached) || (!final && following-cleared>=LONG_GAP)){
      floor=cleared;
      out.push({time:cleared, text:'', words:null});
    }
  });
  return out;
}

/* ---------------- verification against the audio ---------------- */

// Lets the page draw and respond between slices of work. A message rather than
// a timer, which a hidden tab throttles to once a second.
export const breathe=()=>new Promise(resolve=>{
  const c=new MessageChannel();
  c.port1.onmessage=()=>{ c.port1.close(); resolve(); };
  c.port2.postMessage(0);
});

// How much new energy appears in the voice band, per 10 ms of 16 kHz mono.
export async function novelty(samples){
  const frames=Math.floor((samples.length+FFT/2)/HOP)+1;   // padded FFT/2 before, FFT after
  const from=Math.floor(BAND[0]*FFT/RATE)+1, to=Math.ceil(BAND[1]*FFT/RATE);
  const win=new Float64Array(FFT);
  for(let i=0;i<FFT;i++) win[i]=0.5-0.5*Math.cos(2*Math.PI*i/(FFT-1));
  const re=new Float64Array(FFT), im=new Float64Array(FFT);
  const recent=[0,1,2,3].map(()=>new Float64Array(to-from));
  const rise=new Float64Array(Math.max(2,frames-1));
  for(let f=0;f<frames;f++){
    const start=f*HOP-FFT/2;
    for(let i=0;i<FFT;i++){
      const j=start+i;
      re[i]=(j>=0 && j<samples.length ? samples[j] : 0)*win[i];
      im[i]=0;
    }
    fft(re,im);
    const now=recent[f%4];
    for(let k=from;k<to;k++) now[k-from]=Math.log1p(20*Math.hypot(re[k],im[k]));
    if(f>=3){
      const then=recent[(f-3)%4];
      let sum=0;
      for(let k=0;k<now.length;k++) sum+=Math.max(now[k]-then[k],0);
      rise[f-1]=sum/now.length;
    }
    if(f%500===499) await breathe();
  }
  const sorted=Float64Array.from(rise).sort();
  const at=CLIP*(sorted.length-1), lo=Math.floor(at);
  const hi=Math.min(lo+1,sorted.length-1);
  const top=Math.max(sorted[lo]+(sorted[hi]-sorted[lo])*(at-lo), 1e-9);
  return rise.map(v=>Math.min(v/top,1));
}

/* Do the word starts sit on onsets here, rather than anywhere else nearby?
   Never use this on our own estimates: they were snapped to onsets already. */
export function gate(curve, starts){
  const step=HOP/RATE, end=curve.length-1;
  const value=t=>{
    const x=t/step;
    if(x<=0) return curve[0];
    if(x>=end) return curve[end];
    const i=Math.floor(x);
    return curve[i]+(curve[i+1]-curve[i])*(x-i);
  };
  const near=[], far=[];
  for(let i=-REACH;i<=REACH;i++){
    const shift=i*STEP;
    let sum=0;
    for(const t of starts) sum+=value(t+shift);
    const entry={shift, score:sum/starts.length};
    if(Math.abs(shift)<=NEAR+1e-9) near.push(entry);
    if(Math.abs(shift)>FAR+1e-9) far.push(entry);
  }
  const mean=far.reduce((n,e)=>n+e.score,0)/far.length;
  const spread=Math.sqrt(far.reduce((n,e)=>n+(e.score-mean)**2,0)/far.length);
  if(!(spread>=1e-9)) return {z:0, farZ:0, shift:0, accepted:false};
  const best=near.reduce((a,b)=>b.score>a.score?b:a);
  const z=(best.score-mean)/spread;
  const farZ=(far.reduce((m,e)=>Math.max(m,e.score),-Infinity)-mean)/spread;
  return {z, farZ, shift:Math.round(best.shift*1000)/1000, accepted:z>=MIN_Z && z>farZ};
}

// Decoding on a 16 kHz offline context resamples on the way in.
async function decode(file){
  const ctx=new OfflineAudioContext(1,1,RATE);
  const buffer=await ctx.decodeAudioData(await file.arrayBuffer());
  const mono=new Float32Array(buffer.length);
  for(let c=0;c<buffer.numberOfChannels;c++){
    const data=buffer.getChannelData(c);
    for(let i=0;i<mono.length;i++) mono[i]+=data[i]/buffer.numberOfChannels;
  }
  return mono;
}

const curves=new WeakMap();    // per audio file, gone when the file is

export function noveltyFor(file){
  let curve=curves.get(file);
  if(!curve){
    curve=decode(file).then(novelty);
    curves.set(file,curve);
    curve.catch(()=>curves.delete(file));
  }
  return curve;
}
