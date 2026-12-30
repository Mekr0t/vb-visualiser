/*
  Song sections for Smart Create: where the verse, the chorus or a drop starts.

  Two halves. extractFeatures() measures the audio: slow, but it depends on the
  file only and is cached. labelSections() turns the measurements and whatever
  lyrics are loaded into named sections, and is cheap enough to repeat whenever
  the lyrics change.

  There is no model behind this, only loudness, tone colour, harmony, repeated
  words and position. Real songs are often ambiguous, so weak evidence has to
  end in fewer sections and neutral names, never in an invented chorus.
*/
import {fft} from './fft.js';
import {decodeTrack,prepareDirector,releaseTrack} from './director.js';

const FPS=50;            // band energies and onsets
const UNIT=.5;           // seconds per step of the coarse grid
const PER=FPS*UNIT;
const BANDS=12;
const DIM=BANDS+12;      // tone colour, then pitch classes
const SHORT=15;          // a clip this short is one section
const MIN=5.5;           // shortest section, the ends of the song aside
const LONG=60;           // rarely one part: look closer, and don't call it a chorus
const clamp=(x,a=0,b=1)=>Math.max(a,Math.min(b,x));
const average=list=>list.reduce((a,b)=>a+b,0)/Math.max(1,list.length);
const percentile=(sorted,q)=>sorted[Math.min(sorted.length-1,Math.floor(q*sorted.length))]??0;

/* ---------------- measuring ---------------- */

// One loudness-independent resolution for every sample rate: analyse at
// roughly 12 kHz, the rate director.js decodes to.
function mono(buffer){
  const step=Math.max(1,Math.round(buffer.sampleRate/12000));
  const length=Math.min(Math.floor(buffer.duration*buffer.sampleRate),buffer.getChannelData(0).length);
  const data=new Float32Array(Math.floor(length/step));
  for(let ch=0;ch<buffer.numberOfChannels;ch++){
    const from=buffer.getChannelData(ch);
    for(let i=0,j=0;i<data.length;i++) for(let k=0;k<step;k++) data[i]+=from[j++];
  }
  const scale=1/(step*buffer.numberOfChannels);
  for(let i=0;i<data.length;i++) data[i]*=scale;
  return {data,rate:buffer.sampleRate/step};
}
const hann=n=>Float32Array.from({length:n},(_,i)=>.5-.5*Math.cos(2*Math.PI*(i+.5)/n));

// Power spectra of windows centred on `centre(i)`. Two real signals fit into
// one complex transform, which halves the work.
function* spectra(data,size,count,centre,use){
  const win=hann(size), re=new Float64Array(size), im=new Float64Array(size);
  const a=new Float64Array(size/2), b=new Float64Array(size/2), scale=4/(size*size);
  for(let i=0;i<count;i+=2){
    const p=Math.round(centre(i)-size/2), q=Math.round(centre(i+1)-size/2);
    for(let j=0;j<size;j++){
      re[j]=(data[p+j]||0)*win[j];
      im[j]=(data[q+j]||0)*win[j];
    }
    fft(re,im);
    for(let k=1;k<size/2;k++){
      const m=size-k, x=re[k]+re[m], y=im[k]-im[m], u=im[k]+im[m], v=re[m]-re[k];
      a[k]=(x*x+y*y)*scale;
      b[k]=(u*u+v*v)*scale;
    }
    use(i,a);
    if(i+1<count) use(i+1,b);
    if(i%16===0) yield;
  }
}

// Yields often, so that the caller decides when to let the page breathe.
function* measure(buffer){
  const {duration}=buffer, {data,rate}=mono(buffer);
  yield;
  const n=Math.max(1,Math.floor(duration*FPS)), units=Math.max(1,Math.ceil(duration/UNIT));
  const power=seconds=>2**Math.max(4,Math.round(Math.log2(rate*seconds)));

  // Twelve bands of roughly equal width to the ear, 45 Hz to 5.6 kHz.
  const size=power(.085), hop=rate/FPS;
  const edge=Array.from({length:BANDS+1},(_,i)=>Math.max(1,Math.round(45*2**(i*7/BANDS)*size/rate)));
  const energy=new Float32Array(n*BANDS);
  yield* spectra(data,size,n,i=>(i+.5)*hop,(i,bins)=>{
    for(let b=0;b<BANDS;b++){
      const lo=edge[b], hi=Math.min(size/2,Math.max(lo+1,edge[b+1]));
      for(let k=lo;k<hi;k++) energy[i*BANDS+b]+=bins[k];
    }
  });

  // dB below the loud parts of this song, so a quiet master reads the same.
  const total=new Float32Array(n);
  for(let i=0;i<n;i++) for(let b=0;b<BANDS;b++) total[i]+=energy[i*BANDS+b];
  const loudest=percentile(total.slice().sort(),.95), silent=loudest<1e-9;
  const ref=Math.max(loudest,1e-9);
  const dB=(x,floor)=>Math.max(floor,10*Math.log10(x/ref+1e-12));
  const bands=energy.map(x=>dB(x,-54));
  const onset=new Float32Array(n);
  if(!silent) for(let i=2;i<n;i++) for(let b=0;b<BANDS;b++){
    // Compressed, or a hiss coming out of silence would outweigh a drum.
    const now=Math.log1p(300*energy[i*BANDS+b]/ref), was=Math.log1p(300*energy[(i-2)*BANDS+b]/ref);
    if(now>was) onset[i]+=(now-was)/BANDS;
  }
  yield;

  // Pitch classes from local peaks only: a flat, noisy spectrum has no say.
  const wide=power(.34), chromaRate=8;
  const count=Math.max(1,Math.floor(duration*chromaRate));
  const pitch=new Float32Array(units*12), heard=new Float32Array(units);
  const low=Math.max(2,Math.ceil(105*wide/rate)), high=Math.min(wide/2-2,Math.floor(1900*wide/rate));
  const tone=Array.from({length:wide/2},(_,k)=>((Math.round(12*Math.log2(k*rate/wide/440))%12)+12)%12);
  yield* spectra(data,wide,count,i=>(i+.5)*rate/chromaRate,(i,bins)=>{
    const u=Math.min(units-1,Math.floor((i+.5)/chromaRate/UNIT));
    for(let k=low;k<high;k++) if(bins[k]>bins[k-1] && bins[k]>=bins[k+1] && bins[k]>ref*1e-5){
      const v=Math.sqrt(bins[k]);
      pitch[u*12+tone[k]]+=v; heard[u]+=v;
    }
  });

  const grid=new Float32Array(units*DIM), loud=new Float32Array(units);
  for(let u=0;u<units;u++){
    const from=Math.min(n-1,u*PER), to=Math.min(n,Math.max(from+1,(u+1)*PER));
    let sum=0, full=0;
    for(let b=0;b<BANDS;b++){
      let e=0;
      for(let i=from;i<to;i++) e+=energy[i*BANDS+b];
      const level=dB(e/(to-from),-54);
      grid[u*DIM+b]=level; full+=level/BANDS;
      sum+=e/(to-from);
      if(heard[u]) grid[u*DIM+BANDS+b]=pitch[u*12+b]/heard[u]-1/12;
    }
    // Mastering evens out loudness, but a full arrangement still fills more of
    // the spectrum than a sparse one. Count both.
    loud[u]=.5*dB(sum,-54)+.5*full;
  }
  return {duration,silent,n,units,bands,onset,grid,loud,bpm:silent?null:tempo(onset),
    novelty:silent?new Float32Array(units+1):contrast(grid,units)};
}

// The pulse that best explains the onsets, or null when none stands out.
function tempo(onset){
  const n=onset.length;
  if(n<8*FPS) return null;
  const x=new Float32Array(n), prefix=new Float64Array(n+1);
  for(let i=0;i<n;i++) prefix[i+1]=prefix[i]+onset[i];
  for(let i=0;i<n;i++){
    const a=Math.max(0,i-FPS/2), b=Math.min(n,i+FPS/2);
    x[i]=Math.max(0,onset[i]-(prefix[b]-prefix[a])/(b-a));
  }
  const most=Math.min(n>>1,5*FPS), ac=new Float32Array(most+1);
  for(let lag=0;lag<=most;lag++){
    let sum=0;
    for(let i=lag;i<n;i++) sum+=x[i]*x[i-lag];
    ac[lag]=sum/(n-lag);
  }
  if(ac[0]<1e-6) return null;
  const mean=average([...ac.slice(10)]);
  const at=lag=>{ const i=Math.floor(lag); return ac[i]+((ac[i+1]??ac[i])-ac[i])*(lag-i)-mean; };
  let best=0, bpm=null;
  for(let b=66;b<=184;b+=.25){
    const lag=60/b*FPS;
    // Four beats in a row have to agree; listeners settle near 120.
    let score=0;
    for(let k=1;k<=4;k++) if(k*lag<most) score+=at(k*lag)/4;
    score*=Math.exp(-.5*(Math.log2(b/118)/.75)**2);
    if(score>best){ best=score; bpm=b; }
  }
  return best>.1*(ac[0]-mean) ? Math.round(bpm*2)/2 : null;
}

// Sums of the grid's columns, for the mean of any stretch of units.
function sums(grid,units){
  const out=new Float64Array((units+1)*DIM);
  for(let i=0;i<units*DIM;i++) out[i+DIM]=out[i]+grid[i];
  return (a,b)=>Array.from({length:DIM},(_,d)=>(out[b*DIM+d]-out[a*DIM+d])/Math.max(1,b-a));
}
// How different two mean spectra are, in dB; and two harmonies, 0..about 1.
const colour=(a,b)=>{
  let sum=0;
  for(let i=0;i<BANDS;i++) sum+=(a[i]-b[i])**2;
  return Math.sqrt(sum/BANDS);
};
const harmony=(a,b)=>{
  let sum=0;
  for(let i=BANDS;i<DIM;i++) sum+=(a[i]-b[i])**2;
  return Math.sqrt(sum);
};
const FIRM=2.2;          // a boundary of this weight stands even between like parts
const HARMONY=9;         // one unit of harmony() weighs as much as 9 dB

// The contrast between what surrounds each moment, over 4 and over 8 seconds,
// and in harmony over 12: chords change all the time. The same as sliding a checkerboard along the diagonal of a self-similarity
// matrix, without building the matrix.
function contrast(grid,units){
  const mean=sums(grid,units), out=new Float32Array(units+1);
  for(let u=4;u<=units-4;u++){
    for(const w of [8,16,24]){
      const a=mean(Math.max(0,u-w),u), b=mean(u,Math.min(units,u+w));
      out[u]+=w===24 ? HARMONY*.5*harmony(a,b) : .5*colour(a,b);
    }
  }
  return out;
}

export function extractFeatures(buffer){
  const work=measure(buffer);
  for(;;){ const {done,value}=work.next(); if(done) return value; }
}
// The same in slices of a few milliseconds. A message is not throttled in a
// background tab the way a timer is.
async function extractGently(buffer){
  const {port1,port2}=new MessageChannel();
  const breathe=()=>new Promise(done=>{ port1.onmessage=done; port2.postMessage(0); });
  const work=measure(buffer);
  try{
    for(let since=performance.now();;){
      const {done,value}=work.next();
      if(done) return value;
      if(performance.now()-since>10){ await breathe(); since=performance.now(); }
    }
  }finally{ port1.close(); }
}

/* ---------------- lyrics ---------------- */

const plain=text=>text.normalize('NFKD').toLowerCase().replace(/\([^)]*\)/g,' ')
  .replace(/[^\p{L}\p{N}]+/gu,' ').trim();
function pairs(text){
  const out=new Map(), s=text.replace(/ /g,'');
  for(let i=0;i<s.length-1;i++){ const p=s.slice(i,i+2); out.set(p,(out.get(p)??0)+1); }
  return {out,size:Math.max(0,s.length-1)};
}
// Shared letter pairs: tolerates an ad-lib, a changed ending or a typo.
function alike(a,b){
  if(a.size<3 || b.size<3) return 0;
  let shared=0;
  for(const [p,n] of a.out) shared+=Math.min(n,b.out.get(p)??0);
  return 2*shared/(a.size+b.size);
}

// A line's `end` is often just the start of the next one. When that leaves far
// more time than its words need, the singing has stopped before it.
export function sungEnd(line){
  const words=Array.isArray(line.words)&&line.words.length ? line.words : null;
  const need=words ? words.at(-1).time-line.time+1.2 : clamp(line.text.length*.1,1.8,6);
  return line.end-line.time>need+2.5 ? line.time+need+.6 : line.end;
}

function readLyrics(raw,duration){
  const lines=(raw??[]).filter(l=>l.text?.trim() && l.end>0 && l.time<duration && l.end>l.time)
    .map(l=>({start:Math.max(0,l.time),end:Math.min(duration,sungEnd(l)),text:pairs(plain(l.text)),again:new Set()}))
    .sort((a,b)=>a.start-b.start);
  // Repeated passages. One short line said twice proves nothing, two lines in
  // the same order or one long line do.
  const same=(i,j)=>lines[i] && lines[j] && alike(lines[i].text,lines[j].text)>=.72;
  const starts=new Set(), ends=new Set();
  for(let i=0;i<lines.length;i++) for(let j=i+1;j<lines.length;j++){
    if(!same(i,j) || (i && same(i-1,j-1))) continue;
    let k=1, letters=lines[i].text.size;
    while(i+k<j && same(i+k,j+k)) letters+=lines[i+k++].text.size;
    if(lines[j].start-lines[i].start<12 || letters<(k>1?16:22)) continue;
    for(let m=0;m<k;m++){ lines[i+m].again.add(j+m); lines[j+m].again.add(i+m); }
    starts.add(i).add(j); ends.add(i+k-1).add(j+k-1);
  }
  return {lines,starts,ends};
}

/* ---------------- sections ---------------- */

function boundaries(f,{lines,starts,ends}){
  const {duration,units,novelty,n,bands,onset}=f, found=[];
  const add=(time,weight,word=false)=>{ if(time>2.5 && time<duration-2.5) found.push({time,weight,word}); };

  // Which frame near a coarse peak is it? The sharpest change that is also an
  // attack: a section starts on a hit, not half a beat before it. The last hit
  // before the music falls away still belongs to what came before.
  const level=new Float64Array((n+1)*BANDS);
  for(let i=0;i<n*BANDS;i++) level[i+BANDS]=level[i]+bands[i];
  const mean=(a,b)=>Array.from({length:BANDS},(_,d)=>(level[b*BANDS+d]-level[a*BANDS+d])/Math.max(1,b-a));
  const refine=time=>{
    const mid=Math.round(time*FPS), from=Math.max(FPS,mid-40), to=Math.min(n-FPS,mid+40);
    let hit=1e-6, best=-1, at=mid;
    for(let i=from;i<=to;i++) hit=Math.max(hit,onset[i]);
    for(let i=from;i<=to;i++){
      const before=mean(Math.max(0,i-2*FPS),i), after=mean(i,Math.min(n,i+2*FPS));
      const attack=average(after)>average(before)-2 ? .8*onset[i]/hit : 0;
      const score=colour(before,after)*(1+attack)*(1-.004*Math.abs(i-mid));
      if(score>best){ best=score; at=i; }
    }
    return at/FPS;
  };
  // A short loop keeps changing without getting anywhere. Only what stands out
  // from the song's own restlessness is a new section. Playing without a beat
  // breathes with every phrase, the more so the livelier it is.
  const usual=Math.min(7,percentile(novelty.slice().sort(),.5)), least=Math.max(3,f.bpm?0:1+.6*usual);
  for(let u=1;u<units;u++){
    const v=novelty[u]-usual+1;
    if(v<least || novelty[u]<novelty[u-1] || novelty[u]<=novelty[u+1]) continue;
    // The top of its surroundings, not a ripple on a slope.
    let peak=true;
    for(let k=Math.max(0,u-7);k<=Math.min(units,u+7);k++) if(novelty[k]>novelty[u]) peak=false;
    if(peak) add(refine(u*UNIT),v/4);
  }
  for(const i of starts) add(lines[i].start,.9,true);
  for(const i of ends){
    const next=lines[i+1];
    if(next && next.start-lines[i].end<3) add(next.start,.6,true);
    else add(lines[i].end,.6,true);
  }
  // Singing that starts or stops for a while.
  lines.forEach((line,i)=>{
    const before=i?lines[i-1].end:0;
    if(line.start-before>=(i?6:4.5)){ add(line.start,.55,true); if(i) add(before,.55,true); }
  });
  if(lines.length && duration-lines.at(-1).end>=5) add(lines.at(-1).end,.5,true);

  // Never through a sung line. Singers come in ahead of the bar, so a change
  // just inside a line belongs to its start.
  const phrases=[];
  for(const {start,end} of lines){              // voices may overlap
    if(start<phrases.at(-1)?.end) phrases.at(-1).end=Math.max(phrases.at(-1).end,end);
    else phrases.push({start,end});
  }
  const outside=time=>{
    const line=phrases.find(l=>time>l.start && time<l.end);
    if(!line) return time;
    return time-line.start<=1.6 || time-line.start<=line.end-time ? line.start : line.end;
  };
  // Cues for the same event support each other. The audio knows best when.
  const events=[];
  for(const cue of found.map(c=>({...c,time:outside(c.time)})).sort((a,b)=>a.word-b.word || b.weight-a.weight)){
    const near=cue.word && events.filter(e=>Math.abs(e.time-cue.time)<=(e.word?1:2.6))
      .sort((a,b)=>Math.abs(a.time-cue.time)-Math.abs(b.time-cue.time))[0];
    if(near) near.weight+=near.word?cue.weight*.3:cue.weight;
    else events.push(cue);
  }
  const kept=[];
  for(const e of events.sort((a,b)=>b.weight-a.weight || a.time-b.time)){
    if(e.weight<.5 || kept.some(k=>Math.abs(k.time-e.time)<MIN)) continue;
    // An intro or outro may be shorter than other sections.
    if(e.time<3 || e.time>duration-3) continue;
    kept.push(e);
  }
  kept.sort((a,b)=>a.time-b.time);
  // What a closer look finds may leave a stretch that is worth another one.
  for(let i=0;i<=kept.length;i++){
    const start=kept[i-1]?.time??0, end=kept[i]?.time??duration;
    if(end-start<=LONG) continue;
    const more=closer(f,start,end).map(cue=>outside(refine(cue))).sort((a,b)=>a-b)
      .filter((t,k,all)=>t-(k?all[k-1]:start)>=MIN && end-t>=MIN);
    if(more.length) kept.splice(i--,0,...more.map(time=>({time,weight:FIRM})));
  }
  return kept;
}

/* Compressed music changes less than the quiet ends of the song make it seem to
   need. So a very long stretch is measured once more, against itself: the tone
   colour of 8 seconds is new if nothing like it was heard in the 20 before, and
   what it took over from isn't back within the 20 after. A loop always is, however
   long, up to small change (.4 dB with real drums); three times that is a new part. */
function closer(f,start,end){
  const {grid,units,novelty}=f, mean=f.mean??=sums(grid,units), W=16, steps=[];
  const a=Math.ceil(start/UNIT)+1, b=Math.min(units,Math.floor(end/UNIT))-1;
  for(let u=a+W;u<=b-W;u++){
    const was=mean(u-W,u), now=mean(u,u+W);
    let change=Infinity;
    for(let lag=W;lag<=40;lag++){
      if(u-lag>=a) change=Math.min(change,colour(now,mean(u-lag,u-lag+W)));
      if(u+lag<=b) change=Math.min(change,colour(was,mean(u+lag-W,u+lag)));
    }
    steps.push({u,change});
  }
  const enough=Math.max(1.2,1.5*percentile(steps.map(s=>s.change).sort((x,y)=>x-y),.5)), found=[];
  for(const s of steps.filter(s=>s.change>=enough).sort((x,y)=>y.change-x.change || x.u-y.u))
    if(found.every(u=>Math.abs(u-s.u)>=W)) found.push(s.u);
  // So wide a view is vague about the moment. The usual one is not.
  return found.map(u=>{
    let at=u;
    for(let k=u-8;k<=u+8;k++) if(novelty[k]>novelty[at]) at=k;
    return at*UNIT;
  });
}

// 1 = the same music. Compares tone colour, and the chords in order at the
// best alignment, since a boundary can be a bar off.
function similarity(f,a,b){
  const {grid,units}=f, mean=f.mean??=sums(grid,units);
  const span=s=>[Math.round(s.start/UNIT),Math.max(Math.round(s.start/UNIT)+1,Math.min(units,Math.round(s.end/UNIT)))];
  let [a0,a1]=span(a), [b0,b1]=span(b);
  if(a1-a0>b1-b0) [a0,a1,b0,b1]=[b0,b1,a0,a1];
  const tone=colour(mean(a0,a1),mean(b0,b1));
  const la=a1-a0, lb=b1-b0, slack=Math.min(6,la>>2);
  let chords=Infinity;
  for(let lag=-slack;lag<=lb-la+slack;lag++){
    let sum=0, count=0;
    for(let i=0;i<la-1;i++){
      const x=a0+i, y=b0+lag+i;
      if(y<b0 || y+1>=b1) continue;
      let d=0;                    // two units at a time: notes rarely align better
      for(let c=BANDS;c<DIM;c++)
        d+=(grid[x*DIM+c]+grid[(x+1)*DIM+c]-grid[y*DIM+c]-grid[(y+1)*DIM+c])**2;
      sum+=Math.sqrt(d)/2; count++;
    }
    if(count>=la*.6) chords=Math.min(chords,sum/count);
  }
  if(chords===Infinity) chords=harmony(mean(a0,a1),mean(b0,b1));
  return 1-tone/11-chords/.85;
}

const NAMES={intro:'Intro',verse:'Verse',prechorus:'Pre-chorus',chorus:'Chorus',drop:'Drop',bridge:'Bridge',
  break:'Break',instrumental:'Instrumental',outro:'Outro'};

export function labelSections(f,raw=[]){
  const {duration}=f, lyrics=readLyrics(raw,duration), {lines}=lyrics;
  // A stray line or two says nothing about where the singing is.
  const known=lines.reduce((n,l)=>n+l.end-l.start,0)>=duration*.08;
  const cuts=duration<SHORT||f.silent ? [] : boundaries(f,lyrics);
  // Loudness on a scale of its own: a steady song sits in the middle, and only
  // a song that really has quiet and loud parts uses the whole range.
  const sorted=f.loud.slice().sort(), top=percentile(sorted,.93), bottom=Math.max(top-30,percentile(sorted,.1));
  const range=Math.max(8,top-bottom), centre=(top+bottom)/2;
  const powerOf=(start,end)=>{
    const a=Math.floor(start/UNIT), b=Math.max(a+1,Math.min(f.units,Math.round(end/UNIT)));
    let sum=0;
    for(let u=a;u<b;u++) sum+=clamp(.5+(f.loud[u]-centre)/range);
    return f.silent?0:sum/(b-a);
  };
  const make=(start,end,weight)=>{
    let sung=0;
    const mine=[];
    lines.forEach((l,i)=>{
      const part=Math.min(end,l.end)-Math.max(start,l.start);
      if(part<=0) return;
      sung+=part;
      if((l.start+l.end)/2>=start && (l.start+l.end)/2<end) mine.push(i);
    });
    const beat=average(f.onset.subarray(Math.floor(start*FPS),Math.ceil(end*FPS)));
    return {start,end,weight,beat,power:powerOf(start,end),vocal:known?clamp(sung/(end-start)):null,lines:mine};
  };
  let list=[0,...cuts.map(c=>c.time)].map((start,i)=>make(start,cuts[i]?.time??duration,cuts[i-1]?.weight??9));

  // How much of the shorter one's words come back in the other.
  const echo=(a,b)=>{
    if(!a.lines.length || !b.lines.length) return 0;
    const share=(x,y)=>x.lines.filter(i=>y.lines.some(j=>lines[i].again.has(j))).length/x.lines.length;
    return Math.min(1,Math.max(share(a,b),share(b,a)))*(Math.min(share(a,b),share(b,a))>=.34?1:.5);
  };
  const refrain=s=>s.lines.filter(i=>lines[i].again.size).length>=s.lines.length*.6 && s.lines.length>0;
  const cluster=strict=>{
    list.forEach((s,i)=>{ s.group=i; });
    const sung=list.filter(s=>s.lines.length).map(s=>s.power);
    const flat=Math.max(...sung)-Math.min(...sung)<.25;
    const score=(a,b)=>{
      const words=echo(a,b);
      if(words>=.5) return 1;
      // Verse and chorus over one and the same loop: there the words decide.
      if((flat || strict && Math.abs(a.power-b.power)<.25) && refrain(a)!==refrain(b) && a.lines.length && b.lines.length) return 0;
      return similarity(f,a,b)-(Math.abs(a.power-b.power)>.3?.15:0);
    };
    const near=list.map((a,i)=>list.map((b,j)=>j<i?score(a,b):0));
    for(;;){                      // average linkage
      let best=.6, pair=null;
      const groups=[...new Set(list.map(s=>s.group))];
      for(const g of groups) for(const h of groups) if(g<h){
        const all=[];
        list.forEach((a,i)=>list.forEach((b,j)=>{ if(a.group===g && b.group===h) all.push(near[Math.max(i,j)][Math.min(i,j)]); }));
        const mean=average(all);
        if(mean>best){ best=mean; pair=[g,h]; }
      }
      if(!pair) break;
      for(const s of list) if(s.group===pair[1]) s.group=pair[0];
    }
  };
  // The same music carrying on is one section, unless its words start over.
  const join=strict=>{
    for(;;){
      cluster(strict);
      const i=list.findIndex((s,k)=>k && s.group===list[k-1].group && s.weight<FIRM &&
        !(known && (s.vocal>.3)!==(list[k-1].vocal>.3)));
      if(i<0) return;
      list.splice(i-1,2,make(list[i-1].start,list[i].end,list[i-1].weight));
    }
  };
  // Not every line of a chorus comes back, so the words can't always come first: they
  // would take it apart. Only when the music alone has run several sung parts into
  // one is that one taken back to its parts, and there they decide between any two
  // of the same loudness.
  const parts=[...list], tooLong=s=>s.lines.length && s.end-s.start>LONG;
  join(false);
  if(list.some(tooLong)){
    list=list.flatMap(s=>tooLong(s)?parts.filter(p=>p.start>=s.start && p.end<=s.end):[s]);
    join(true);
  }

  name(list,known,f,echo);
  const total={}, seen={}, order=[...new Set(list.map(s=>s.group))];
  for(const s of list) total[s.kind]=(total[s.kind]??0)+1;
  return list.map(({start,end,kind,power,group,vocal})=>{
    seen[kind]=(seen[kind]??0)+1;
    return {start,end,kind,label:NAMES[kind]+(total[kind]>1?' '+seen[kind]:''),power,group:order.indexOf(group),vocal};
  });
}

// Fills in `kind`.
function name(list,known,{duration,bpm},echo){
  const quiet=s=>known && s.vocal<.25;          // no singing
  const length=s=>s.end-s.start, last=list.length-1;
  if(!last) return list[0].kind=!known||quiet(list[0])?'instrumental':'verse';
  const inner=list.filter((s,i)=>i && i<last);
  const typical=average((inner.length?inner:list).map(s=>s.power));
  const groups=new Map();
  for(const s of list) groups.set(s.group,[...groups.get(s.group)??[],s]);
  const apart=g=>g.some((s,i)=>i && list.indexOf(s)-list.indexOf(g[i-1])>1);

  // The longest a group goes on for, its neighbouring sections taken together.
  const stretch=g=>{
    let most=0, run=0;
    for(const s of list) most=Math.max(most,run=g.includes(s)?run+length(s):0);
    return most;
  };
  // A chorus lasts 15 to 40 seconds, hardly ever a minute, and in a short song
  // less. What goes on for longer is several parts that sound alike. Neighbours
  // may add up to one sung twice.
  const most=clamp(duration*.4,30,LONG);
  // Swelling isn't a chorus, nor a drop: without words it takes a beat to tell.
  const blind=!known && !(bpm && list.some(s=>s.beat>=.1));
  // And what most of the song sounds like can't be its high point.
  const common=g=>!known && g.reduce((n,s)=>n+length(s),0)>duration*.6;

  // The chorus: words that come back, or without lyrics a passage that comes
  // back and is clearly the stronger one.
  let chorus=null, best=0;
  for(const g of groups.values()){
    if(blind || common(g) || (!known && stretch(g)>1.5*most)) continue;
    if(g.length<2 || !apart(g) || (known && average(g.map(s=>s.vocal))<.25)) continue;
    const others=list.filter(s=>!g.includes(s) && s!==list[0] && s!==list[last]);
    const rise=average(g.map(s=>s.power))-(others.length?average(others.map(s=>s.power)):typical);
    const words=Math.max(...g.map((a,i)=>Math.max(0,...g.slice(i+1).map(b=>echo(a,b)))));
    if(words<.5 && rise<.12) continue;
    const score=words+2*rise+.15*g.length;
    if(score>best){ best=score; chorus=g; }
  }
  if(chorus) for(const s of chorus) if(!quiet(s) && length(s)<=most) s.kind='chorus';

  // A drop: the music leaps after a calm stretch to about as far as it ever
  // goes, stays there, and nobody sings. Unless we know the latter, only a beat
  // that sets in counts: rock choruses leap too.
  const peak=Math.max(...list.map(s=>s.power));
  list.forEach((s,i)=>{
    const prev=list[i-1], mates=groups.get(s.group);
    if(blind || common(mates) || !prev || (known && !quiet(s)) || length(prev)<5 || s.power<Math.max(.62,peak-.18) || prev.power>.5) return;
    if(!known && (s.beat<.1 || prev.beat>s.beat*.45)) return;
    if(s.power-prev.power<.36 || mates.reduce((n,m)=>n+length(m),0)>duration*.7) return;
    s.kind='drop';
  });
  // Without lyrics the same music can't be a chorus once and a drop later.
  if(!known) for(const g of groups.values())
    if(g.some(s=>s.kind==='drop') && g.some(s=>s.kind==='chorus')){
      const kind=g.filter(s=>s.kind==='drop').length*2>=g.length?'drop':'chorus';
      for(const s of g) s.kind=kind;
    }

  const sung=known || list.some(s=>s.kind==='chorus');
  list.forEach((s,i)=>{
    if(s.kind) return;
    const next=list[i+1], prev=list[i-1];
    const silent=known?quiet(s):true, mates=groups.get(s.group);
    // A calm passage that leads into the chorus each time is a verse, however
    // much louder the chorus is.
    if(!known && mates.length>1 && length(s)>12 &&
      mates.every(m=>list[list.indexOf(m)+1]?.kind==='chorus')) s.kind='verse';
    else if(!i && silent && length(s)<=Math.max(12,Math.min(45,duration*.35)) && (known || s.power<Math.max(next.power-.08,typical))) s.kind='intro';
    else if(i===last && (known?s.vocal<.35:true) && length(s)<=Math.max(12,Math.min(45,duration*.35)) &&
      (known || s.power<Math.max(prev.power-.08,typical))) s.kind='outro';
    else if(!(known && quiet(s)) && next?.kind==='chorus' && length(s)<=28 && mates.length===1 &&
      list.slice(0,i).filter(p=>p.kind==='chorus').length>=2) s.kind='bridge';
    else if(known ? quiet(s) : s.power<typical-.22) s.kind=s.power<Math.min(.5,typical-.15)?'break':'instrumental';
    else if(!known) s.kind=sung?'verse':'instrumental';
    else s.kind='verse';
  });
  // Something short that leads into the chorus every time, and only there.
  for(const g of groups.values()){
    if(g.length<2 || g[0].kind!=='verse' || g.some(s=>length(s)>20)) continue;
    if(g.every(s=>list[list.indexOf(s)+1]?.kind==='chorus') && g.every(s=>{
      const before=list[list.indexOf(s)-1];
      return before && !['chorus','intro','drop'].includes(before.kind);
    })) for(const s of g) s.kind='prechorus';
  }
}

/* ---------------- per file ---------------- */

let source, pending;
export async function prepareStructure(file,lines=[]){
  if(file!==source || !pending){
    source=file;
    const mine=pending=(async()=>{
      // Let the director read the same samples before they are let go.
      try{
        const [buffer]=await Promise.all([decodeTrack(file),prepareDirector(file)]);
        return await extractGently(buffer);
      }finally{ releaseTrack(file); }
    })();
    // A failure must not be remembered: the next call tries again.
    mine.catch(()=>{ if(pending===mine) pending=null; });
  }
  const features=await pending;
  return {duration:features.duration,bpm:features.bpm,sections:labelSections(features,lines)};
}
