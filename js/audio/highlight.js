/*
  The stretch of a song worth posting as a clip. pipeline/excerpt.py asks the
  same question of the audio itself; here the sections are already known, so
  only the candidates have to be weighed. No DOM, and the same input always
  gives the same answer. All times are in audio seconds.
*/
import {sungEnd} from './structure.js';

// How much each kind of section says "this is the song".
const WORTH={chorus:1,drop:.9,prechorus:.45,verse:.35,bridge:.3,instrumental:.2,break:.08,intro:.05,outro:.05};
const PRE_ROLL=.35, POST_ROLL=.35;   // a breath before a line, and after it
const SHORTEST=.8;                   // of the wanted length, to spare a line
const clamp=(x,a=0,b=1)=>Math.max(a,Math.min(b,x));
const overlap=(a,b,from,to)=>Math.max(0,Math.min(b,to)-Math.max(a,from));
const words=text=>(text??'').toLowerCase().replace(/\([^)]*\)/g,' ').replace(/[^\p{L}\p{N}]+/gu,' ').trim();

// The mean of the energy curve over any stretch, and the share that is silent.
function curve(energy,duration){
  const n=energy?.length??0;
  if(!n) return null;
  const sum=new Float64Array(n+1), dead=new Float64Array(n+1);
  for(let i=0;i<n;i++){
    sum[i+1]=sum[i]+(energy[i]||0);
    dead[i+1]=dead[i]+(energy[i]>.03?0:1);
  }
  const at=t=>clamp(Math.round(t/duration*n),0,n);
  const mean=(of,from,to)=>{
    const a=Math.min(n-1,at(from)), b=Math.max(a+1,at(to));
    return (of[b]-of[a])/(b-a);
  };
  return {level:(a,b)=>mean(sum,a,b),silent:(a,b)=>mean(dead,a,b)};
}

/* {start,end,kind,label} of about `length` seconds: never longer, and up to a
   fifth shorter where that keeps a sung line whole. `sections` as from
   prepareStructure, `energy` as in prepareDirector's plan, `lines` as from
   songLines(). A song no longer than `length` is returned whole. */
export function pickHighlight({duration,sections=[],energy,lines=[],length}){
  if(!(duration>0 && length>0)) throw Error('Nothing to choose from');
  if(duration<=length) return {start:0,end:duration,kind:'whole',label:'Whole song'};
  const sung=lines.filter(l=>l.text?.trim())
    .map(l=>({start:Math.max(0,l.time),end:Math.min(duration,sungEnd(l)),key:words(l.text)}))
    .filter(l=>l.end>l.start).sort((a,b)=>a.start-b.start);
  const times={};
  for(const l of sung) times[l.key]=(times[l.key]??0)+1;
  // Three times over is as convincing as ten.
  for(const l of sung) l.again=l.key?Math.min(times[l.key]-1,2)/2:0;
  const phrases=[];                             // voices may overlap
  for(const {start,end} of sung){
    const last=phrases.at(-1);
    if(last && start<last.end) last.end=Math.max(last.end,end);
    else phrases.push({start,end});
  }
  const cut=t=>phrases.find(p=>t>p.start+1e-6 && t<p.end-1e-6);
  const heard=curve(energy,duration);

  // Where a clip might begin: every second, and just ahead of sections and lines.
  const last=duration-length, onsets=[...sections,...sung].map(s=>s.start);
  const starts=new Set([0,last]);
  for(let t=1;t<last;t++) starts.add(t);
  for(const at of onsets){
    const before=Math.max(0,...phrases.filter(p=>p.end<=at+1e-6).map(p=>p.end));
    starts.add(Math.min(at,Math.max(at-PRE_ROLL,before,0)));
  }
  // Running to the end with less than the length is for sparing a line too.
  const latest=cut(last) ? duration-length*SHORTEST : last;
  if(latest>last) for(let t=Math.ceil(last);t<=latest;t++) starts.add(t);
  const candidates=[...starts].filter(t=>t>=0 && t<=latest+1e-6).sort((a,b)=>a-b);

  const clean=[];
  for(const start of candidates){
    if(cut(start)) continue;
    let end=Math.min(duration,start+length);
    const line=end<duration && cut(end);
    if(line){
      // Stop in the breath before that line instead.
      const before=Math.max(0,...phrases.filter(p=>p.end<=line.start+1e-6).map(p=>p.end));
      end=Math.min(line.start,Math.max(before+POST_ROLL,line.start-.1));
    }
    if(end-start>=length*SHORTEST-1e-6) clean.push([start,end]);
  }
  // Nothing spares every line: then the length matters more.
  const windows=clean.length?clean:candidates.filter(t=>t<=last+1e-6).map(t=>[t,Math.min(duration,t+length)]);

  function score([start,end]){
    const size=end-start;
    let worth=0, power=0, covered=0, opening=0;
    for(const s of sections){
      const part=overlap(s.start,s.end,start,end), value=WORTH[s.kind]??.2;
      worth+=value*part; power+=(s.power??.5)*part; covered+=part;
      // Opening as a part begins, or a moment ahead of it.
      if(s.start-start>=-.5 && s.start-start<=2.5) opening=Math.max(opening,value);
    }
    worth/=size;
    power=covered?power/covered:.5;
    const level=heard?heard.level(start,end):power;
    const silent=heard?heard.silent(start,end):sections.length && power<=0?1:0;
    const rise=heard && start>0 ? clamp(heard.level(start,start+4)-heard.level(Math.max(0,start-4),start)) : 0;
    let repeated=0, hook=0, gap=0, quiet=start, first;
    for(const l of sung){
      const part=overlap(l.start,l.end,start,end);
      if(!part) continue;
      repeated+=l.again*part;
      first??=l;
      gap=Math.max(gap,l.start-quiet);
      quiet=Math.max(quiet,l.end);
    }
    if(sung.length) gap=Math.max(gap,end-quiet);
    if(first && first.start-start<=2) hook=first.again;
    const onset=onsets.some(t=>t-start>=-.01 && t-start<=.5)?1:0;
    return .45*worth+.15*level+.1*power+.2*repeated/size+.12*opening+.1*rise+.06*hook+.03*onset
      +.05*size/length-.2*clamp((gap-4)/6)-.5*silent;
  }
  let best=windows[0], most=-Infinity;
  for(const window of windows){
    const value=score(window);
    // The earliest of equally good repeats wins.
    if(value>most+1e-4){ most=value; best=window; }
  }

  // Named after the part it is mostly about.
  const [start,end]=best;
  const weigh=s=>overlap(s.start,s.end,start,end)*(WORTH[s.kind]??.2);
  const main=sections.length>1 && sections.reduce((a,b)=>weigh(b)>weigh(a)?b:a);
  return main?{start,end,kind:main.kind,label:main.label}:{start,end,kind:'energy',label:'Strongest stretch'};
}
