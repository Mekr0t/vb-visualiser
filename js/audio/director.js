import {whenFree} from '../core/take.js';

// Analyse the whole track once, then evaluate the camera by media time.
// Seeking and rendering a section don't need to replay earlier camera moves.
const hz=8;
const clamp=x=>Math.max(0,Math.min(1,x));
const smooth=x=>{x=clamp(x);return x*x*(3-2*x);};
export function analyse(buffer){
  const rate=buffer.sampleRate, n=Math.ceil(buffer.duration*hz);
  const levels=new Float32Array(n);
  const filter=1-Math.exp(-2*Math.PI*160/rate);
  for(let ch=0;ch<buffer.numberOfChannels;ch++){
    const data=buffer.getChannelData(ch);
    let bass=0;
    for(let i=0;i<n;i++){
      const start=Math.floor(i*rate/hz), end=Math.min(data.length,Math.floor((i+1)*rate/hz));
      let sum=0;
      for(let j=start;j<end;j++){
        const x=data[j];
        bass+=filter*(x-bass);
        sum+=x*x+.7*bass*bass;
      }
      levels[i]+=sum/Math.max(1,end-start)/buffer.numberOfChannels;
    }
  }
  const mean=(arr,i,r)=>{
    const a=Math.max(0,i-r), b=Math.min(n,i+r+1);
    let total=0;
    for(let k=a;k<b;k++) total+=arr[k];
    return total/Math.max(1,b-a);
  };
  const envelope=levels.map((_,i)=>Math.sqrt(mean(levels,i,4)));
  const sorted=envelope.slice().sort(), peak=sorted[Math.floor(n*.94)]||.001;
  const floor=Math.min(peak*.75,sorted[Math.floor(n*.1)]||0);
  const energy=envelope.map(x=>clamp((x-floor)/(peak-floor)));
  const cuts=[];
  // Select a sustained jump following a quieter stretch, then align it to
  // the loudest nearby transient. A steady beat alone isn't a drop.
  for(let i=12;i<n-6;i++){
    const rise=mean(energy,i+5,4)-mean(energy,i-7,4);
    if(rise<.39 || energy[i+4]<.62) continue;
    let at=i;
    for(let j=i-3;j<=i+5;j++) if(levels[j]>levels[at]) at=j;
    cuts.push(at/hz);
    i=at+hz*4;
  }
  const hits=[...cuts];
  // Fill long gaps between section changes with isolated strong attacks.
  // Reserve enough time for a complete burst and return on both sides.
  for(let i=hz;i<n-2*hz;i++){
    if(levels[i]<peak*peak*.45 || levels[i]<.000001 ||
       levels[i]<1.7*levels[i-1] || levels[i]<levels[i+1]) continue;
    if(hits.every(t=>Math.abs(t-i/hz)>=3.5)) hits.push(i/hz);
  }
  hits.sort((a,b)=>a-b);
  return {duration:buffer.duration,energy,cuts,hits,wave:levels.map(x=>clamp(Math.sqrt(x)/peak))};
}

export function burstAt(age){
  if(age<0 || age>=2.2) return 0;
  return (1-(1-clamp(age/.48))**3)*(1-smooth((age-.48)/1.72));
}

export function motionAt(hits,t){
  const i=hits.findLastIndex(hit=>hit<=t);
  if(i<0) return {burst:0,travel:0};
  const age=t-hits[i];
  return {burst:burstAt(age),travel:1.55*(i+smooth(age/.92))};
}

export function depthMotion(file,t){
  if(!file) return {burst:burstAt(t%4),travel:0};
  if(!plan || file!==source) return {burst:0,travel:0};
  return motionAt(plan.hits,t);
}

export function shot(plan,t){
  const {duration,energy,cuts}=plan;
  const u=Math.max(0,t*hz), i=Math.floor(u);
  const sample=k=>energy[Math.min(k,energy.length-1)]||0;
  const power=sample(i)+(sample(i+1)-sample(i))*smooth(u-i);
  const intro=1-smooth(t/Math.min(3,duration*.18));
  const outro=1-smooth((duration-t)/Math.min(3,duration*.15));
  let build=0,impact=0;
  for(const cut of cuts){
    const d=t-cut;
    if(d>=0 && d<1.6) impact=1-smooth(d/1.6);
    if(d<0 && d>-2.5) build=smooth((d+2.5)/2.5)*(1-smooth((d+.2)/.2));
  }
  const edge=Math.max(intro,outro);
  return {
    label:intro?'Intro':outro?'Outro':impact>.45?'Impact':build>.08?'Build':power>.67?'High energy':'Calm',
    power,build,impact,
    scale:.78+.24*power+.1*build+.16*impact-.24*edge,
    turn:.1*Math.sin(t*.6)+.25*build-.18*impact,
    lift:72*(1-power)+42*edge,
    opacity:1-.74*edge
  };
}

// One decode per file, shared with structure.js, which lets go of it when it
// has measured the samples: they take some 20 MB for a four-minute song.
let decoded={};
export function decodeTrack(file){
  if(decoded.file!==file){
    const mine=decoded={file,audio:(async()=>
      new OfflineAudioContext(1,1,12000).decodeAudioData(await file.arrayBuffer()))()};
    mine.audio.catch(()=>releaseTrack(file));
  }
  return decoded.audio;
}
export function releaseTrack(file){
  if(decoded.file===file) decoded={};
}

// A take goes on with the plan it began with, or with none: a new one waits.
let source, pending, plan;
export function nearestHit(file,time,min,max){
  if(!plan || file!==source) return null;
  let best=null;
  for(const hit of plan.hits){
    if(hit<min || hit>max || Math.abs(hit-time)>.6) continue;
    if(best===null || Math.abs(hit-time)<Math.abs(best-time)) best=hit;
  }
  return best;
}
export function prepareDirector(file){
  if(file===source && pending) return pending;
  source=file;
  plan=null;
  pending=(async()=>{
    const result=analyse(await decodeTrack(file));
    whenFree(()=>{ if(file===source) plan=result; });
    return result;
  })();
  // A failure must not be remembered: the next call tries again.
  const mine=pending;
  mine.catch(()=>{ if(pending===mine) pending=null; });
  return pending;
}
export const planFor=file=>source===file ? plan : null;
export function currentShot(file,time){
  return plan && source===file ? shot(plan,time) : null;
}
