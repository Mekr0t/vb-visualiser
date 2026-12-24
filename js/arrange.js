// Pure arrangement planner. All times are in audio seconds, including lyric
// starts (the caller subtracts the user's sync offset). No edits to sources.
export function arrange(plan,lines=[],variant=0){
  const {duration,energy,cuts,hits}=plan;
  if(!(duration>0) || !energy.length) throw Error('No audio to analyse');
  const rate=energy.length/duration;
  const sum=new Float64Array(energy.length+1);
  for(let i=0;i<energy.length;i++) sum[i+1]=sum[i]+energy[i];
  const mean=(start,end)=>{
    const a=Math.max(0,Math.floor(start*rate)), b=Math.min(energy.length,Math.ceil(end*rate));
    return (sum[b]-sum[a])/Math.max(1,b-a);
  };
  const gap=duration<45?5:duration<90?7:9;
  const edge=Math.min(gap,Math.max(3,duration*.095));
  const limit=Math.min(36,Math.floor(duration/(gap*1.52)));
  const candidates=new Map();
  function add(t,weight){
    if(t<edge || t>duration-edge) return;
    const rise=mean(t,t+2)-mean(t-2,t);
    const score=weight+Math.abs(rise)*1.6;
    if(score>.29 && (candidates.get(t)??0)<score) candidates.set(t,score);
  }
  for(const time of cuts) add(time,1.4);
  for(const time of hits) add(time,.55);
  // A falling section can matter as much as a drop. Compare sustained
  // levels either side, so a single loud sample can't create a scene.
  for(let i=1;i<energy.length;i+=2) add(i/rate,0);
  for(const line of lines) add(line.time,.23);
  const ranked=[...candidates].sort((a,b)=>b[1]-a[1] || a[0]-b[0]);
  const starts=[0];
  for(const [t] of ranked){
    if(starts.length>limit) break;
    if(starts.slice(1).every(s=>Math.abs(s-t)>=gap)) starts.push(t);
  }
  starts.sort((a,b)=>a-b);

  const scenes=[];
  for(let i=0;i<starts.length;i++){
    const time=starts[i], end=starts[i+1]??duration;
    const power=mean(time,end);
    const rise=i?mean(time,time+2)-mean(time-2,time):0;
    const lyrics=lines.filter(line=>line.time<end && line.end>time);
    const words=lyrics.some(line=>line.words);
    const peak=cuts.includes(time) || rise>.31;
    const quiet=!peak && (power<.32 || rise<-.26);
    // Each preset brings its own motion and type treatment. Keep word-led
    // styles for scenes that have word timings. Depth type as the base would
    // override typography on every subsequent scene, so use it only on cuts.
    let pool;
    if(quiet) pool=lyrics.length?['Afterglow','Silk','Crystal']:['Particle Galaxy','Afterglow','Silk'];
    else if(peak) pool=words?['Shatter','Type Helix','Liquid Chrome']:['Shatter','Infinity Tunnel','Black Hole'];
    else if(words) pool=power>.62?['Liquid Chrome','Satellite','Rough Print']:['Crystal','Molten','Cover story'];
    else if(lyrics.length) pool=['Particle Galaxy','Afterglow','Cover story'];
    else pool=power>.62?['Infinity Tunnel','Black Hole','Crystal']:['Particle Galaxy','Liquid Chrome','Silk'];
    if(i && words && !quiet && !peak) pool.unshift('Depth type');
    const order=pool.map((_,j)=>pool[(variant+j)%pool.length]);
    const name=order.find(n=>!scenes.slice(-2).some(s=>s.name===n))??order.find(n=>n!==scenes.at(-1)?.name);
    const previous=i>1?scenes[i-1].transition:null;
    const fracture=['Shatter','Rough Print'].includes(name);
    const flight=peak || ['Infinity Tunnel','Particle Galaxy','Black Hole'].includes(name);
    const choices=fracture?['split','dive']:flight?['dive','roll']:['roll','dive'];
    const transition=choices.find(kind=>kind!==previous);
    scenes.push({time,name,transition});
  }
  return {base:scenes[0].name,cuts:scenes.slice(1)};
}
