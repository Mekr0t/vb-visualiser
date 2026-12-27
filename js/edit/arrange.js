import {MODES,reduceMotion} from '../core/config.js';
import {state} from '../core/state.js';
import {presets,validStyle} from './looks.js';
import {FORMATS} from '../core/format.js';
import {visualCover} from '../render/photo.js';
import {sungEnd} from '../audio/structure.js';

/* ---------------- three directions ---------------- */

/*
  Pure arrangement planner. All times are in audio seconds, including lyric
  starts (the caller subtracts the user's sync offset). No edits to sources.

  propose() turns the sections of a song into three different videos. A concept
  is a visual language: which visuals belong together, one palette and typeface,
  how often it cuts and how, and how far its effects may go. Sections are mapped
  to a few roles, and a role looks the same every time it returns.
*/
const CONCEPTS=[
  {id:'cinematic',name:'Cinematic',tagline:'Wide, slow scenes and film titles',
    // No look of its own for the calm parts: they stay with the verse, uncut.
    looks:[
      {verse:'Afterglow',lift:'Crystal',peak:'Black Hole'},
      {verse:'Silk',lift:'Afterglow',peak:'Particle Galaxy'},
      {verse:'Particle Galaxy',lift:'Silk',peak:'Crystal'}],
    themes:['studio','ember','soda'],
    font:'serif', caps:false, size:0, long:36, spread:1.1,
    moves:{verse:'roll',lift:'roll',peak:'dive',extra:'roll'},
    timed:{slow:'stills',mid:'editorial',fast:'phrase'}, lines:{slow:'stills',mid:'stills',fast:'phrase'},
    fx:{fxZoom:16,fxTrails:20,fxGlitch:0,fxVignette:52,fxGrain:24,shakeIntensity:0}},
  {id:'kinetic',name:'Kinetic',tagline:'Fast cuts, hard hits, huge type',
    looks:[
      {calm:'Chrome knot',verse:'Shatter',lift:'Molten',peak:'Infinity Tunnel'},
      {calm:'Molten',verse:'Infinity Tunnel',lift:'Shatter',peak:'Liquid Chrome'},
      {calm:'Shatter',verse:'Chrome knot',lift:'Infinity Tunnel',peak:'Molten'}],
    themes:['neon','soda','ember'],
    font:'anton', caps:true, size:6, long:14, spread:.6,
    moves:{calm:'split',verse:'split',lift:'dive',peak:'dive',extra:'cut'},
    timed:{slow:'satellite',mid:'poster',fast:'oneword'}, lines:{slow:'poster',mid:'poster',fast:'phrase'},
    fx:{fxZoom:52,fxTrails:38,fxGlitch:36,fxVignette:34,fxGrain:10,shakeIntensity:46}},
  {id:'graphic',name:'Graphic',tagline:'Print, rhythm and moving letters',
    looks:[
      {calm:'Pulse',verse:'Rough Print',lift:'Bars',peak:'Type Helix'},
      {calm:'Type Helix',verse:'Pulse',lift:'Type Helix',peak:'Rough Print'},
      {calm:'Rough Print',verse:'Type Helix',lift:'Pulse',peak:'Bars'}],
    themes:['ember','neon','studio'],
    font:'grotesk', caps:true, size:0, long:22, spread:.75,
    moves:{calm:'cut',verse:'cut',lift:'cut',peak:'roll',extra:'cut'},
    timed:{slow:'offset',mid:'offset',fast:'stamp'}, lines:{slow:'stamp',mid:'stamp',fast:'sweep'},
    fx:{fxZoom:30,fxTrails:0,fxGlitch:14,fxVignette:16,fxGrain:44,shakeIntensity:22}}
];
const ROLES={intro:'calm',outro:'calm',break:'calm',verse:'verse',prechorus:'lift',bridge:'lift',
  chorus:'peak',drop:'peak'};
const clamp=(x,a=0,b=1)=>Math.max(a,Math.min(b,x));

/* ---------------- three directions around a photo ---------------- */

/* With an animated background photo the picture is there already: a concept only
   says how it is lit, cut and lettered, and how far its camera goes (`amount`).
   Its looks are named for that, and the visualiser is a guest at best: `visuals`
   lists those that suit it, `shows` the roles that have one. Everything in a list
   takes turns by the round. All the animations do without a visualiser and can be
   set as a block (config.js), wherever the lyrics were put. */
const PHOTO_CONCEPTS=[
  {id:'cinematic',name:'Cinematic',tagline:'A slow push, calm type and passing light',
    looks:[{verse:'Slow push',lift:'Approach',peak:'Close-up'}],
    amounts:[64,78,56], fonts:['serif','grotesk','serif'], caps:false, size:0, long:36, spread:1.1,
    photos:[{verse:'focus',lift:'sweep',peak:'sweep',extra:'focus'},{verse:'none',lift:'focus',peak:'sweep',extra:'none'},
      {verse:'sweep',lift:'sweep',peak:'sweep',extra:'focus'}],
    timed:['phrase','reveal','none'], lines:['none','phrase','sweep'],
    visuals:['silk','galaxy','eclipse','crystal','ring','wave','alloy','horizon','mercury','type'], shows:['peak'],
    fx:{fxZoom:10,fxTrails:0,fxGlitch:0,fxVignette:46,fxGrain:18,shakeIntensity:0}},
  {id:'dynamic',name:'Dynamic',tagline:'Beat accents and a hit on every peak',
    looks:[{calm:'Breath',verse:'Accents',lift:'Build-up',peak:'Impact'}],
    amounts:[46,36,58], fonts:['anton','bebas','anton'], caps:true, size:8, long:14, spread:.6,
    photos:[{calm:'none',verse:'focus',lift:'sweep',peak:'pulse',extra:'pulse'},
      {calm:'focus',verse:'sweep',lift:'pulse',peak:'pulse',extra:'sweep'},
      {calm:'none',verse:'pulse',lift:'focus',peak:'pulse',extra:'focus'}],
    timed:['oneword','pop','spotlight'], lines:['phrase','sweep','phrase'],
    visuals:['bars','shatter','knot','orbit','tunnel','helix','press','wave','type'], shows:['lift','peak'],
    fx:{fxZoom:62,fxTrails:20,fxGlitch:26,fxVignette:22,fxGrain:8,shakeIntensity:42}},
  {id:'minimal',name:'Minimal',tagline:'An almost still photo and few words',
    looks:[{verse:'Still',peak:'Deeper'}],
    amounts:[14,8,20], fonts:['grotesk','system','bebas'], caps:false, size:-14, long:48, spread:1.3,
    photos:[{verse:'none',peak:'none',extra:'none'},{verse:'none',peak:'focus',extra:'none'},
      {verse:'none',peak:'none',extra:'focus'}],
    timed:['none','spotlight','sweep'], lines:['none','sweep','phrase'],
    // The same one throughout, or its coming and going would be the loudest thing here.
    visuals:['wave','type','ring','bars','silk','mercury'], shows:['calm','verse','lift','peak'],
    fx:{fxZoom:0,fxTrails:0,fxGlitch:0,fxVignette:64,fxGrain:0,shakeIntensity:0}}
];

/* A visualiser per concept that leaves the subject alone in the project's format,
   and the lyrics as well if one can. Where none of its own does, any that does, or
   else the one that covers least. No two concepts share one unless they have to. */
function photoVisuals({format,lyrics,frames},round){
  const taken=new Set();
  const all=MODES.map(mode=>({mode,...visualCover(FORMATS[format],mode,lyrics,frames[format])}));
  const clear=all.filter(v=>v.subject<=.03), least=[...all].sort((a,b)=>a.subject-b.subject);
  return PHOTO_CONCEPTS.map(({visuals})=>{
    const own=visuals.map(mode=>clear.find(v=>v.mode===mode)).filter(Boolean);
    const from=[own.filter(v=>v.text<=.2),own,clear,least.slice(0,1)].find(list=>list.length);
    const free=from.filter(v=>!taken.has(v.mode)), list=free.length?free:from;
    const {mode}=list[round%list.length];
    taken.add(mode);
    return mode;
  });
}

// The two bar presets are named after their palette.
function lookName(name,theme){
  return name==='Bars' ? {ember:'Ember',studio:'Studio'}[theme]??'Pulse' : name;
}

// How these lines are sung. `words` may be missing, or true from callers that
// only know that there are timings.
function delivery(lines){
  if(!lines.length) return null;
  let words=0, seconds=0, held=0, gaps=0, timed=0;
  for(const line of lines){
    const count=line.text?.trim().split(/\s+/).length||1;
    words+=count;
    seconds+=Math.max(.4,(line.text?sungEnd(line):line.end)-line.time);
    if(line.words) timed++;
    if(Array.isArray(line.words)) line.words.forEach((w,i,all)=>{
      if(!i) return;
      gaps++;
      if(w.time-all[i-1].time>.75) held++;
    });
  }
  const size=lines.map(l=>l.text?.trim().length??0).sort((a,b)=>a-b)[lines.length>>1];
  const rate=words/seconds;
  return {pace:gaps && held/gaps>.4 || rate<1.45 ? 'slow' : rate>2.9 ? 'fast' : 'mid',
    long:size>30, timed:timed>=lines.length*.6};
}

function typography(concept,sung,level){
  const {pace,long,timed}=sung??{pace:'slow',timed:false};
  const size=106+concept.size+{slow:14,mid:0,fast:-6}[pace]-(long?18:0)+Math.round(12*(level-.5));
  return {lyrAnim:concept[timed?'timed':'lines'][pace],
    // Long lines in capitals need the narrower of the two poster faces.
    lyrFont:long && concept.font==='anton'?'bebas':concept.font,
    lyrSize:clamp(size,76,134), lyrCaps:concept.caps};
}

// The same for a photo.
function photoStyle(concept,{theme,mode,round},level,sung){
  const hard=clamp((level-.25)/.75), of=list=>list[round%list.length], fx={};
  for(const [key,most] of Object.entries(concept.fx)) fx[key]=Math.round(most*(key==='fxVignette'?.25+.75*level:hard));
  if(level<.6) fx.fxGlitch=0;
  if(concept.id==='cinematic') fx.fxGrain=Math.max(8,fx.fxGrain);
  if(reduceMotion) fx.fxZoom=fx.fxTrails=fx.fxGlitch=fx.fxGrain=0;
  const {long,timed,pace}=sung??{timed:false,pace:'slow'}, font=of(concept.fonts);
  const size=100+concept.size+(pace==='slow'?6:pace==='fast'?-6:0)-(long?12:0)+Math.round(14*(level-.5)*(concept.id==='minimal'?.4:1));
  const anim=of(timed?concept.timed:concept.lines), punch=concept.id==='dynamic';
  return validStyle({...presets.get('Studio'),mode:mode??'bars',visualiser:!!mode,theme,card:false,...fx,
    flash:!reduceMotion && punch && level>.35, particles:!reduceMotion && punch && level>.8,
    shake:!reduceMotion && punch && level>.75,
    lyrAnim:anim, lyrFont:long && font==='anton'?'bebas':font, lyrSize:clamp(size,76,134), lyrCaps:concept.caps,
    lyrThemeColor:false, lyrOutline:50,
    typeSource:state.typeSource, customAccents:state.customAccents, customBgColor:state.customBgColor});
}

// `level` is how hard this scene may hit, 0..1.
function sceneStyle(concept,look,theme,level,sung){
  const preset=presets.get(look), hard=clamp((level-.25)/.75), fx={};
  for(const [key,most] of Object.entries(concept.fx)) fx[key]=Math.round(most*(key==='fxVignette'?.6+.4*level:hard));
  // Below that a glitch is a fault, not an effect.
  if(level<.6) fx.fxGlitch=0;
  fx.fxGrain=Math.max(fx.fxGrain,Math.round(preset.fxGrain*(.5+.5*level)));
  if(reduceMotion) fx.fxZoom=fx.fxTrails=fx.fxGlitch=fx.fxGrain=0;
  return validStyle({...presets.get('Studio'),...preset,card:false,theme,...fx,
    flash:preset.flash && level>.35, particles:!reduceMotion && level>.8 && concept.fx.shakeIntensity>0,
    shake:!reduceMotion && level>.75 && concept.fx.shakeIntensity>0,
    ...typography(concept,sung,level),
    typeSource:state.typeSource, customAccents:state.customAccents, customBgColor:state.customBgColor});
}

/* Three edits of the same song: [{id,name,tagline,base:{name,style},
   cuts:[{time,name,transition,style}],highlight}]. The same input gives the
   same result; another `round` gives other looks for the same three concepts.
   `photo`, if a background photo is animated, is photoBrief() in focus.js. The
   edits are then about the photo, cuts carry its transition as `photo`, and each
   edit its `amount` of camera movement. */
export function propose({plan,structure,lines=[],round=0,photo=null}){
  const {duration}=plan;
  if(!(duration>0)) throw Error('No audio to analyse');
  const sections=(structure?.sections??[]).filter(s=>s.start<duration)
    .map(s=>({...s,end:Math.min(s.end,duration)}));
  if(!sections.length) sections.push({start:0,end:duration,kind:'instrumental',power:.5,group:0,vocal:null});
  const single=sections.length===1;
  const played=(list)=>list.reduce((n,s)=>n+s.power*(s.end-s.start),0)/Math.max(.001,list.reduce((n,s)=>n+s.end-s.start,0));
  const rest=played(sections.filter(s=>s.kind==='instrumental'));
  const peakGroups=new Set(sections.filter(s=>ROLES[s.kind]==='peak').map(s=>s.group));
  const roleOf=s=>ROLES[s.kind] ?? (peakGroups.has(s.group)?'peak':rest>.66 && !single?'lift':rest<.3?'calm':'verse');
  for(const s of sections) s.role=roleOf(s);
  const loudest=[...sections].sort((a,b)=>(b.role==='peak')-(a.role==='peak') || b.power-a.power || a.start-b.start)[0];

  // Start listening a moment before the best part, so that it can arrive.
  let highlight=loudest.start-4;
  if(single && plan.energy?.length){
    const rate=plan.energy.length/duration, span=Math.max(1,Math.round(6*rate));
    let sum=0, best=-1;
    for(let i=0;i<plan.energy.length;i++){
      sum+=plan.energy[i]-(plan.energy[i-span]??0);
      if(i>=span-1 && sum>best+1e-6){ best=sum; highlight=(i-span+1)/rate-2; }
    }
  }
  highlight=clamp(highlight,0,Math.max(0,duration-12));

  // Room to read between cuts, stretched or tightened per concept.
  const space=duration<45?5:duration<90?7:9, edge=Math.min(space,Math.max(3,duration*.095));
  const during=(s,l)=>(l.time+Math.min(l.end,l.time+4))/2>=s.start && (l.time+Math.min(l.end,l.time+4))/2<s.end;
  const whole=delivery(lines);
  const sings={}, energy={};
  for(const role of new Set(sections.map(s=>s.role))){
    const mine=sections.filter(s=>s.role===role);
    sings[role]=delivery(lines.filter(l=>mine.some(s=>during(s,l))))??whole;
    energy[role]=played(mine);
  }
  const lastPeak=sections.findLast(s=>s.role==='peak');
  const finale=sections.filter(s=>s.role==='peak').length>1 ? lastPeak : null;

  const guests=photo?.mode==='both' && photoVisuals(photo,round);
  return (photo?PHOTO_CONCEPTS:CONCEPTS).map((concept,nth)=>{
    const turn=concept.looks.length, set=concept.looks[round%turn];
    const theme=photo ? (photo.palette?'image':'studio')
      : concept.themes[(round+Math.floor(round/turn))%concept.themes.length];
    // How a cut to this part comes in. The photo has the moves, so the visualiser
    // comes and goes without one of its own.
    const into=role=>photo ? {transition:'cut',photo:concept.photos[round%concept.photos.length][role]}
      : {transition:concept.moves[role]};
    const gap=Math.max(4,space*concept.spread), limit=Math.min(36,Math.floor(duration/(gap*1.52)));
    const part=s=>set[s.role]?s.role:'verse';
    const levelOf=(s,role=part(s))=>{
      const p=energy[role]??energy[s.role];
      if(s===finale) return 1;
      return clamp({calm:.32*p,verse:.22+.4*p,lift:.32+.42*p,peak:.72+.2*p}[role]);
    };
    // `as` is the part whose look, level and type the section takes over.
    const scene=(s,look=set[part(s)],as=part(s))=>{
      const name=lookName(look,theme);
      if(photo){
        // The part this look is made for, which isn't always the section's own.
        const role=Object.keys(set).find(role=>set[role]===look);
        const guest=guests && concept.shows.includes(role) ? guests[nth] : null;
        return {name,style:photoStyle(concept,{theme,mode:guest,round},
          clamp(levelOf(s,as)+(as===role?0:role==='peak'?.3:.1)),sings[as]??sings[part(s)]??whole)};
      }
      return {name,style:sceneStyle(concept,name,theme,levelOf(s,as),sings[as]??sings[part(s)]??whole)};
    };
    // A chorus or drop this long gets a second camera. Sections that follow one
    // another look the same, so they count as one.
    const long=concept.long*(lastPeak?1:.7), endless=Math.max(40,2*concept.long);
    const overlong=new Map(), within=new Set();
    for(let i=0;i<sections.length && !single;i++){
      if(sections[i].role!=='peak') continue;
      let j=i;
      while(sections[j+1]?.role==='peak') j++;
      if(sections[j].end-sections[i].start>endless){
        overlong.set(sections[i],j);
        for(let k=i+1;k<=j;k++) within.add(sections[k]);
      }
      i=j;
    }

    // Whatever starts too early to be cut to is what the video opens with.
    const first=sections.findLast(s=>s.start<edge);
    const wanted=[];
    sections.forEach((s,i)=>{
      if(s.start>=edge && s.start<=duration-edge && !within.has(s)){
        const before=sections[i-1];
        wanted.push({time:s.start,section:s,...scene(s),...into(part(s)),
          weight:s.role==='peak'?3:before.role==='peak'?2:1+Math.abs(s.power-before.power)});
      }
      // A long stretch gets a second camera, on a strong hit. A song with
      // nothing else to cut on gets more, and so does a minute and a half of one
      // part, which is most likely several that sound alike.
      // Without a chorus or drop, that is where the concept's strongest look goes.
      const last=overlong.get(s)??i;
      const length=sections[last].end-s.start, end=sections[last].end, next=sections[last+1];
      let other=set[!lastPeak?'peak':s.role==='lift'?'verse':'lift'];
      if(overlong.has(s))
        other=[set.lift,set.verse,set.calm].find(look=>look && look!==set.peak && !(next && set[part(next)]===look))??other;
      // Otherwise never within a chorus or drop: it has to be the same each time
      // it returns.
      else if((s.role==='calm' || s.role==='peak') && !single || length<long) return;
      if(within.has(s) || next && set[part(next)]===other) return;
      let parts=single?Math.min(12,Math.floor(length/long)+1)
        :overlong.has(s)?2:clamp(Math.floor(length/Math.max(30,long)),2,4);
      // Back on its own look at the end, it would run on into a part that shares it.
      if(parts===3 && !single && next && set[part(next)]===set[part(s)]) parts=4;
      for(let k=1;k<parts;k++){
        const at=s.start+length*k/parts, reach=Math.min(length/parts*.35,8);
        const hits=(plan.hits??[]).filter(t=>Math.abs(t-at)<=reach && t-s.start>=gap && end-t>=gap);
        const cost=t=>Math.abs(t-at)+(lines.some(l=>t>l.time+.1 && t<l.end-.1)?2.5:0);
        // Quiet passages have no strong hits: count whole bars instead.
        const bar=240/structure?.bpm, count=s.start+Math.round((at-s.start)/bar)*bar;
        const time=hits.sort((a,b)=>cost(a)-cost(b) || a-b)[0]??count;
        if(!(time-s.start>=gap && end-time>=gap && time>=edge && time<=duration-edge)) continue;
        wanted.push({time,section:s,...scene(s,k%2?other:undefined),
          ...into(photo && k%2 && other===set.peak?'peak':'extra'),weight:.4});
      }
    });
    wanted.sort((a,b)=>b.weight-a.weight || a.time-b.time);
    // A cut to the look already on screen is none, but would keep others away:
    // two peaks close together must not hide the verse between them. Take such
    // cuts out and choose again.
    const base=scene(first);
    let chosen, idle;
    do{
      chosen=[];
      for(const cut of wanted)
        if(chosen.length<limit && chosen.every(c=>Math.abs(c.time-cut.time)>=gap)) chosen.push(cut);
      chosen.sort((a,b)=>a.time-b.time);
      idle=chosen.find((c,i)=>c.name===(chosen[i-1]??base).name);
      if(idle) wanted.splice(wanted.indexOf(idle),1);
    }while(idle);
    // Two looks taking turns all the way wear thin: every second time the other
    // one comes back, it takes a look the song has no use for.
    const peak=lookName(set.peak,theme), used=new Set([base,...chosen].map(c=>c.name));
    if(chosen.length>=4 && used.size===2 && used.has(peak)){
      const spare=['lift','calm'].filter(role=>set[role] && !used.has(lookName(set[role],theme)));
      const returns=[base,...chosen].filter(c=>c.name!==peak).slice(1);
      if(spare.length) returns.filter((c,i)=>i%2).forEach((cut,i)=>{
        const role=spare[i%spare.length];
        Object.assign(cut,scene(cut.section,set[role],role),into(role));
      });
    }
    // One scene at least has the visualiser: the strongest, if none was to.
    if(guests && ![base,...chosen].some(c=>c.style.visualiser)){
      const one=[base,...chosen].sort((a,b)=>b.style.fxVignette-a.style.fxVignette)[0];
      one.style=validStyle({...one.style,mode:guests[nth],visualiser:true});
    }
    const cuts=chosen.map(({time,name,transition,photo,style})=>({time,name,transition,...(photo && {photo}),style}));
    return {id:concept.id,name:concept.name,tagline:concept.tagline,base,cuts,highlight,
      ...(photo && {amount:concept.amounts[round%concept.amounts.length]})};
  });
}
