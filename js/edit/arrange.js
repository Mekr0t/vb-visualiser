import {MODES,reduceMotion} from '../core/config.js';
import {state} from '../core/state.js';
import {presets,validStyle} from './looks.js';
import {FORMATS} from '../core/format.js';
import {visualCover} from '../render/photo.js';
import {sungEnd} from '../audio/structure.js';
import {TYPE_SIZE,deepFreeze,getTemplate,lookName,templateKey,usable} from './templates.js';

/*
  Pure arrangement planner. All times are in audio seconds, including lyric
  starts (the caller subtracts the user's sync offset). No edits to sources.

  prepareSong() works out what any video of a song needs, once. buildProposal()
  makes one video of it from a template (templates.js), and propose() the three
  that Smart Create offers. Sections are mapped to a few roles, the parts of a
  template, and a role looks the same every time it returns.
*/
// The three that propose() makes, without a photo and around one.
const PROPOSED={visual:['visual/cinematic','visual/kinetic','visual/graphic'],
  photo:['photo/cinematic','photo/dynamic','photo/minimal']};
const ROLES={intro:'calm',outro:'calm',break:'calm',verse:'verse',prechorus:'lift',bridge:'lift',
  chorus:'peak',drop:'peak'};
const clamp=(x,a=0,b=1)=>Math.max(a,Math.min(b,x));

/* A visualiser for a template that leaves the subject alone in the project's format,
   and the lyrics as well if one can. Where none of its own does, any that does, or
   else the one that covers least. None in `taken` unless it has to. */
function guestFor({visuals},{format,lyrics,frames},round,taken){
  const all=MODES.map(mode=>({mode,...visualCover(FORMATS[format],mode,lyrics,frames[format])}));
  const clear=all.filter(v=>v.subject<=.03), least=[...all].sort((a,b)=>a.subject-b.subject);
  const own=visuals.map(mode=>clear.find(v=>v.mode===mode)).filter(Boolean);
  const from=[own.filter(v=>v.text<=.2),own,clear,least.slice(0,1)].find(list=>list.length);
  const free=from.filter(v=>!taken.has(v.mode)), list=free.length?free:from;
  return list[round%list.length].mode;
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

function typography(template,sung,level){
  const {pace,long,timed}=sung??{pace:'slow',timed:false};
  const size=TYPE_SIZE.visual+template.size+{slow:14,mid:0,fast:-6}[pace]-(long?18:0)+Math.round(12*(level-.5));
  return {lyrAnim:template[timed?'timed':'lines'][pace],
    // Long lines in capitals need the narrower of the two poster faces.
    lyrFont:long && template.font==='anton'?'bebas':template.font,
    lyrSize:clamp(size,76,134), lyrCaps:template.caps};
}

// The same for a photo.
function photoStyle(template,{theme,mode,round},level,sung){
  const hard=clamp((level-.25)/.75), of=list=>list[round%list.length], fx={};
  for(const [key,most] of Object.entries(template.fx)) fx[key]=Math.round(most*(key==='fxVignette'?.25+.75*level:hard));
  if(level<.6) fx.fxGlitch=0;
  for(const [key,least] of Object.entries(template.least??{})) fx[key]=Math.max(least,fx[key]);
  if(reduceMotion) fx.fxZoom=fx.fxTrails=fx.fxGlitch=fx.fxGrain=0;
  const {long,timed,pace}=sung??{timed:false,pace:'slow'}, font=of(template.fonts);
  const size=TYPE_SIZE.photo+template.size+(pace==='slow'?6:pace==='fast'?-6:0)-(long?12:0)+Math.round(14*(level-.5)*template.growth);
  const anim=of(timed?template.timed:template.lines), {punch}=template;
  return validStyle({...presets.get('Studio'),mode:mode??'bars',visualiser:!!mode,theme,card:false,...fx,
    flash:!reduceMotion && punch && level>.35, particles:!reduceMotion && punch && level>.8,
    shake:!reduceMotion && punch && level>.75,
    lyrAnim:anim, lyrFont:long && font==='anton'?'bebas':font, lyrSize:clamp(size,76,134), lyrCaps:template.caps,
    lyrThemeColor:false, lyrOutline:50,
    typeSource:state.typeSource, customAccents:state.customAccents, customBgColor:state.customBgColor});
}

// `level` is how hard this scene may hit, 0..1.
function sceneStyle(template,look,theme,level,sung){
  const preset=presets.get(look), hard=clamp((level-.25)/.75), fx={};
  for(const [key,most] of Object.entries(template.fx)) fx[key]=Math.round(most*(key==='fxVignette'?.6+.4*level:hard));
  // Below that a glitch is a fault, not an effect.
  if(level<.6) fx.fxGlitch=0;
  fx.fxGrain=Math.max(fx.fxGrain,Math.round(preset.fxGrain*(.5+.5*level)));
  if(reduceMotion) fx.fxZoom=fx.fxTrails=fx.fxGlitch=fx.fxGrain=0;
  return validStyle({...presets.get('Studio'),...preset,card:false,theme,...fx,
    flash:preset.flash && level>.35, particles:!reduceMotion && level>.8 && template.fx.shakeIntensity>0,
    shake:!reduceMotion && level>.75 && template.fx.shakeIntensity>0,
    ...typography(template,sung,level),
    typeSource:state.typeSource, customAccents:state.customAccents, customBgColor:state.customBgColor});
}

/* What every proposal of a song goes by: its sections with their roles, where to
   listen first, how each role is sung and how loud it is. Frozen, so that several
   templates and rounds can be built from the same one. */
export function prepareSong({plan,structure,lines=[]}){
  const {duration}=plan;
  if(!(duration>0)) throw Error('No audio to analyse');
  const sections=(structure?.sections??[]).filter(s=>s.start<duration)
    .map(({start,end,kind,power,group})=>({start,end:Math.min(end,duration),kind,power,group}));
  if(!sections.length) sections.push({start:0,end:duration,kind:'instrumental',power:.5,group:0});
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

  // Room to read between cuts, stretched or tightened per template.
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

  // Strong hits, and the length of a bar for passages without any.
  return deepFreeze({duration,sections,single,lastPeak,finale,highlight,space,edge,whole,sings,energy,
    lines:lines.map(({time,end})=>({time,end})),hits:[...(plan.hits??[])],bar:240/structure?.bpm});
}

/* One edit of a prepared song: {id,name,tagline,base:{name,style},
   cuts:[{time,name,transition,style}],highlight}. The same input gives the same
   result; another `round` gives other looks of the same template.
   `photo`, if a background photo is animated, is photoBrief() in focus.js. The
   edit is then about the photo, cuts carry its transition as `photo`, and the
   edit its `amount` of camera movement.
   `taken` is for several edits side by side: a Set of visualisers that others
   have, to which the one chosen here is added. On its own a template gets its
   first choice for the round. */
export function buildProposal(song,definition,{round=0,photo=null,taken=new Set()}={}){
  const template=usable(definition), mode=!photo?'off':photo.mode==='both'?'both':'image';
  if(!template.modes.includes(mode)) throw Error(`${templateKey(template)} cannot be used ${
    {off:'without an animated photo',image:'with a photo alone',both:'with a photo and a visualiser'}[mode]}`);
  const {duration,sections,single,lastPeak,finale,highlight,space,edge,whole,sings,energy,lines,hits:strong,bar}=song;
  const guest=mode==='both' ? guestFor(template,photo,round,taken) : null;
  if(guest) taken.add(guest);
  const turn=template.looks.length, set=template.looks[round%turn];
  const theme=photo ? (photo.palette?'image':'studio')
    : template.themes[(round+Math.floor(round/turn))%template.themes.length];
  // How a cut to this part comes in. The photo has the moves, so the visualiser
  // comes and goes without one of its own.
  const into=role=>photo ? {transition:'cut',photo:template.photos[round%template.photos.length][role]}
    : {transition:template.moves[role]};
  const gap=Math.max(4,space*template.spread), limit=Math.min(36,Math.floor(duration/(gap*1.52)));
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
      const shown=guest && template.shows.includes(role) ? guest : null;
      return {name,style:photoStyle(template,{theme,mode:shown,round},
        clamp(levelOf(s,as)+(as===role?0:role==='peak'?.3:.1)),sings[as]??sings[part(s)]??whole)};
    }
    return {name,style:sceneStyle(template,name,theme,levelOf(s,as),sings[as]??sings[part(s)]??whole)};
  };
  // A chorus or drop this long gets a second camera. Sections that follow one
  // another look the same, so they count as one.
  const long=template.long*(lastPeak?1:.7), endless=Math.max(40,2*template.long);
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
    // Without a chorus or drop, that is where the template's strongest look goes.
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
      const hits=strong.filter(t=>Math.abs(t-at)<=reach && t-s.start>=gap && end-t>=gap);
      const cost=t=>Math.abs(t-at)+(lines.some(l=>t>l.time+.1 && t<l.end-.1)?2.5:0);
      // Quiet passages have no strong hits: count whole bars instead.
      const count=s.start+Math.round((at-s.start)/bar)*bar;
      const time=hits.sort((a,b)=>cost(a)-cost(b) || a-b)[0]??count;
      if(!(time-s.start>=gap && end-time>=gap && time>=edge && time<=duration-edge)) continue;
      wanted.push({time,section:s,...scene(s,k%2?other:undefined),
        ...into(photo && k%2 && other===set.peak?'peak':'extra'),weight:.4});
    }
  });
  // A cut to the look already on screen is none, but would keep others away:
  // two peaks close together must not hide the verse between them. Take such
  // cuts out and choose again.
  const base=scene(first);
  const choose=list=>{
    const left=[...list].sort((a,b)=>b.weight-a.weight || a.time-b.time);
    for(;;){
      const chosen=[];
      for(const cut of left)
        if(chosen.length<limit && chosen.every(c=>Math.abs(c.time-cut.time)>=gap)) chosen.push(cut);
      chosen.sort((a,b)=>a.time-b.time);
      const idle=chosen.find((c,i)=>c.name===(chosen[i-1]??base).name);
      if(!idle) return chosen;
      left.splice(left.indexOf(idle),1);
    }
  };
  let chosen=choose(wanted);
  // Without a chorus or drop, parts that look the same and are each too short for
  // a second camera can pass for minutes as one still scene. Then they take turns.
  if(!lastPeak && !single && [...chosen,{time:duration}].some((c,i)=>c.time-(chosen[i-1]?.time??0)>120)){
    let since=0, turned=false;
    sections.forEach((s,i)=>{
      const before=sections[i-1];
      if(!before || part(before)!==part(s) || before.end-before.start>=long){ since=s.start; turned=false; }
      else if(s.start-since>=long && s.start>=edge && s.start<=duration-edge){
        since=s.start; turned=!turned;
        if(turned) wanted.push({time:s.start,section:s,...scene(s,set.peak),...into(photo?'peak':'extra'),weight:.3});
      }
    });
    chosen=choose(wanted);
  }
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
  if(guest && ![base,...chosen].some(c=>c.style.visualiser)){
    const one=[base,...chosen].sort((a,b)=>b.style.fxVignette-a.style.fxVignette)[0];
    one.style=validStyle({...one.style,mode:guest,visualiser:true});
  }
  const cuts=chosen.map(({time,name,transition,photo,style})=>({time,name,transition,...(photo && {photo}),style}));
  return {id:template.id,name:template.name,tagline:template.tagline,base,cuts,highlight,
    ...(photo && {amount:template.amounts[round%template.amounts.length]})};
}

/* Three edits of the same song, as buildProposal() returns them, that differ in
   their visualisers too as far as they can. */
export function propose({plan,structure,lines=[],round=0,photo=null}){
  const song=prepareSong({plan,structure,lines}), taken=new Set();
  return PROPOSED[photo?'photo':'visual'].map(key=>buildProposal(song,getTemplate(key),{round,photo,taken}));
}
