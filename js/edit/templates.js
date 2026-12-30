/*
  Templates: what a proposal of Smart Create looks like, as data. arrange.js maps
  one onto a song. It holds rules only, never times, media or a focus point.

  A template is a visual language: which visuals belong together, one palette and
  typeface, how often it cuts and how, and how far its effects may go. The
  sections of a song are mapped to a few parts (PARTS), and a part looks the same
  every time it returns.

    format     version of this shape, FORMAT. It has nothing to do with the
               version of stored projects in schema.js.
    revision   goes up when the content of a template changes, from 1
    family     which set of rules it has, `visual` or `photo` below
    modes      what it can be used with, as in state.photoMode: off (no animated
               photo), image or both. The first is the one it is best with.
    id         unique within its family; templateKey() is unique in the library
    looks      a look for each part, one set per round. `verse` and `peak` are
               needed, a part without a look of its own takes that of the verse.
    size, caps lettering: percent added to the usual size, and capitals
    long       seconds until a part gets a second camera
    spread     how far apart cuts are, times the usual
    fx         how far each effect goes in the hardest scene
    moves, photos   how a cut to each part comes in, `extra` is a second camera
    timed, lines    how lyrics with word times are animated, and those without

  A template can do without any of these:

    parts      what the lettering and the light of a part have of their own, see OWN
    strongest  in a song without a chorus or drop, the strongest other part that
               stands out is the peak
    colours    palettes of its own, [background, three accents], one per round. They
               stand in for `themes`, or for the photo's palette where it has none.

  and around a photo:

    strict     both formats count, as one edit is exported in both. A visualiser is
               shown only where it leaves the subject alone in each, a pulse only where
               each has room for one; otherwise no visualiser, and light for the pulse.
               Lyrics are to be animated as phrases, whose size it can reckon with.
    aside      suggests a place for the lyrics: `always` the calmest one, or `covered`
               where they would touch the subject. With nothing marked both do so where
               the picture is much calmer elsewhere. Never instead of a chosen place.
    careful    about a face: the most the camera moves while no point is marked
    darkness   how much the photo is dimmed, as in state.bgDarkness

  A definition is checked before use and refused with a reason, checkTemplate().
*/
import {MODES,THEMES,LYRIC_FONTS,LYRIC_ANIMS} from '../core/config.js';
import {validateSettings} from '../core/prefs.js';
import {STYLE_KEYS,presets,transitions,photoMoves} from './looks.js';

export const FORMAT=1;
export const PARTS=['calm','verse','lift','peak'];
// The modes each family can have.
const FAMILIES={visual:['off'],photo:['image','both']};
// Lyric size before a template's own `size` and what a scene adds.
export const TYPE_SIZE={visual:106,photo:100};
// Those that are chosen by name, each in the families it can do.
export const CINEMATIC=['golden-hour','dark-trap','artist-portrait'];

/* ---------------- three directions ---------------- */

const VISUAL=[
  {format:1, revision:1, family:'visual', modes:['off'],
    id:'cinematic',name:'Cinematic',tagline:'Wide, slow scenes and film titles',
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
  {format:1, revision:1, family:'visual', modes:['off'],
    id:'kinetic',name:'Kinetic',tagline:'Fast cuts, hard hits, huge type',
    looks:[
      {calm:'Chrome knot',verse:'Shatter',lift:'Molten',peak:'Infinity Tunnel'},
      {calm:'Molten',verse:'Infinity Tunnel',lift:'Shatter',peak:'Liquid Chrome'},
      {calm:'Shatter',verse:'Chrome knot',lift:'Infinity Tunnel',peak:'Molten'}],
    themes:['neon','soda','ember'],
    font:'anton', caps:true, size:6, long:14, spread:.6,
    moves:{calm:'split',verse:'split',lift:'dive',peak:'dive',extra:'cut'},
    timed:{slow:'satellite',mid:'poster',fast:'oneword'}, lines:{slow:'poster',mid:'poster',fast:'phrase'},
    fx:{fxZoom:52,fxTrails:38,fxGlitch:36,fxVignette:34,fxGrain:10,shakeIntensity:46}},
  {format:1, revision:1, family:'visual', modes:['off'],
    id:'graphic',name:'Graphic',tagline:'Print, rhythm and moving letters',
    looks:[
      {calm:'Pulse',verse:'Rough Print',lift:'Bars',peak:'Type Helix'},
      {calm:'Type Helix',verse:'Pulse',lift:'Type Helix',peak:'Rough Print'},
      {calm:'Rough Print',verse:'Type Helix',lift:'Pulse',peak:'Bars'}],
    themes:['ember','neon','studio'],
    font:'grotesk', caps:true, size:0, long:22, spread:.75,
    moves:{calm:'cut',verse:'cut',lift:'cut',peak:'roll',extra:'cut'},
    timed:{slow:'offset',mid:'offset',fast:'stamp'}, lines:{slow:'stamp',mid:'stamp',fast:'sweep'},
    fx:{fxZoom:30,fxTrails:0,fxGlitch:14,fxVignette:16,fxGrain:44,shakeIntensity:22}},

  // Without a photo. The same ids around one are below.
  {format:1, revision:1, family:'visual', modes:['off'],
    id:'golden-hour',name:'Golden Hour',tagline:'Low sun, honey light and short phrases',
    looks:[
      {verse:'Silk',lift:'Molten',peak:'Afterglow'},
      {verse:'Particle Galaxy',lift:'Silk',peak:'Molten'},
      {verse:'Molten',lift:'Particle Galaxy',peak:'Silk'}],
    colours:[['#1a0d05','#ffb454','#ffe2ad','#e8703a'],['#190b08','#ff9d5c','#ffd7a1','#d9604c'],['#171005','#f7c65b','#fff0c9','#d98a32']],
    font:'serif', caps:false, size:0, long:40, spread:1.2, strongest:true,
    moves:{verse:'cut',lift:'roll',peak:'roll',extra:'roll'},
    timed:{slow:'phrase',mid:'phrase',fast:'phrase'}, lines:{slow:'phrase',mid:'phrase',fast:'phrase'},
    parts:{verse:{ink:'#ffe9c9',size:-16,vignette:46},lift:{ink:'#ffe9c9'},peak:{ink:'#ffc870',size:16,vignette:8}},
    fx:{fxZoom:8,fxTrails:26,fxGlitch:0,fxVignette:48,fxGrain:16,shakeIntensity:0}},
  {format:1, revision:1, family:'visual', modes:['off'],
    id:'dark-trap',name:'Dark Trap',tagline:'A black room, plain type and one hit on the beat',
    looks:[
      {verse:'Black Hole',peak:'Chrome knot'},
      {verse:'Pulse',peak:'Shatter'},
      {verse:'Chrome knot',peak:'Infinity Tunnel'}],
    colours:[['#050506','#e3263b','#f4f1f2','#6e1420'],['#040507','#8f9bff','#eef0ff','#2c2f73'],['#050605','#b9f24a','#f2f7e6','#3f5a1c']],
    font:'bebas', caps:true, size:4, long:44, spread:1.5, strongest:true,
    moves:{verse:'cut',peak:'split',extra:'cut'},
    timed:{slow:'phrase',mid:'phrase',fast:'phrase'}, lines:{slow:'phrase',mid:'phrase',fast:'phrase'},
    parts:{verse:{ink:'#aeb9c8',size:-18,vignette:92},peak:{size:18,timed:'oneword',lines:'poster',flash:true,vignette:44}},
    fx:{fxZoom:46,fxTrails:0,fxGlitch:16,fxVignette:80,fxGrain:12,shakeIntensity:0}}
];

/* ---------------- three directions around a photo ---------------- */

/* With an animated background photo the picture is there already: a template only
   says how it is lit, cut and lettered, and how far its camera goes (`amounts`).
   Its looks are named for that, and the visualiser is a guest at best: `visuals`
   lists those that suit it, `shows` the roles that have one. Everything in a list
   takes turns by the round. All the animations do without a visualiser and can be
   set as a block (config.js), wherever the lyrics were put. `growth` is how much
   the lettering grows with a scene's level, `punch` allows flashes, bursts and
   shake, and `least` is how low an effect may go. */
const PHOTO=[
  {format:1, revision:1, family:'photo', modes:['image','both'],
    id:'cinematic',name:'Cinematic',tagline:'A slow push, calm type and passing light',
    looks:[{verse:'Slow push',lift:'Approach',peak:'Close-up'}],
    amounts:[64,78,56], fonts:['serif','grotesk','serif'], caps:false, size:0, growth:1, long:36, spread:1.1, punch:false,
    photos:[{verse:'focus',lift:'sweep',peak:'sweep',extra:'focus'},{verse:'none',lift:'focus',peak:'sweep',extra:'none'},
      {verse:'sweep',lift:'sweep',peak:'sweep',extra:'focus'}],
    timed:['phrase','reveal','none'], lines:['none','phrase','sweep'],
    visuals:['silk','galaxy','eclipse','crystal','ring','wave','alloy','horizon','mercury','type'], shows:['peak'],
    fx:{fxZoom:10,fxTrails:0,fxGlitch:0,fxVignette:46,fxGrain:18,shakeIntensity:0}, least:{fxGrain:8}},
  {format:1, revision:1, family:'photo', modes:['image','both'],
    id:'dynamic',name:'Dynamic',tagline:'Beat accents and a hit on every peak',
    looks:[{calm:'Breath',verse:'Accents',lift:'Build-up',peak:'Impact'}],
    amounts:[46,36,58], fonts:['anton','bebas','anton'], caps:true, size:8, growth:1, long:14, spread:.6, punch:true,
    photos:[{calm:'none',verse:'focus',lift:'sweep',peak:'pulse',extra:'pulse'},
      {calm:'focus',verse:'sweep',lift:'pulse',peak:'pulse',extra:'sweep'},
      {calm:'none',verse:'pulse',lift:'focus',peak:'pulse',extra:'focus'}],
    timed:['oneword','pop','spotlight'], lines:['phrase','sweep','phrase'],
    visuals:['bars','shatter','knot','orbit','tunnel','helix','press','wave','type'], shows:['lift','peak'],
    fx:{fxZoom:62,fxTrails:20,fxGlitch:26,fxVignette:22,fxGrain:8,shakeIntensity:42}},
  {format:1, revision:1, family:'photo', modes:['image','both'],
    id:'minimal',name:'Minimal',tagline:'An almost still photo and few words',
    looks:[{verse:'Still',peak:'Deeper'}],
    amounts:[14,8,20], fonts:['grotesk','system','bebas'], caps:false, size:-14, growth:.4, long:48, spread:1.3, punch:false,
    photos:[{verse:'none',peak:'none',extra:'none'},{verse:'none',peak:'focus',extra:'none'},
      {verse:'none',peak:'none',extra:'focus'}],
    timed:['none','spotlight','sweep'], lines:['none','sweep','phrase'],
    // The same one throughout, or its coming and going would be the loudest thing here.
    visuals:['wave','type','ring','bars','silk','mercury'], shows:['calm','verse','lift','peak'],
    fx:{fxZoom:0,fxTrails:0,fxGlitch:0,fxVignette:64,fxGrain:0,shakeIntensity:0}},

  // The colours are the photo's own; warm is only the lettering.
  {format:1, revision:1, family:'photo', modes:['image','both'],
    id:'golden-hour',name:'Golden Hour',tagline:'A bright photo, honey light and short phrases',
    looks:[{verse:'Warm drift',lift:'Low sun',peak:'Golden light'}],
    colours:[['#1a0d05','#ffb454','#ffe2ad','#e8703a']],
    amounts:[80,88,72], fonts:['serif'], caps:false, size:2, growth:.6, long:40, spread:1.2, punch:false,
    photos:[{verse:'none',lift:'focus',peak:'sweep',extra:'none'},{verse:'focus',lift:'none',peak:'sweep',extra:'focus'}],
    timed:['phrase'], lines:['phrase'],
    parts:{verse:{ink:'#ffe9c9',size:-10,vignette:74,grain:4},lift:{ink:'#ffe9c9'},peak:{ink:'#ffc870',size:22,flash:true,vignette:0,grain:20}},
    visuals:['silk','galaxy','ring','wave','horizon'], shows:['peak'],
    strongest:true, strict:true, aside:'covered', darkness:34,
    fx:{fxZoom:6,fxTrails:0,fxGlitch:0,fxVignette:60,fxGrain:14,shakeIntensity:0}, least:{fxGrain:6}},
  {format:1, revision:1, family:'photo', modes:['both','image'],
    id:'dark-trap',name:'Dark Trap',tagline:'A photo in the dark, plain type and one hit on the beat',
    looks:[{verse:'Blackout',peak:'Strike'}],
    colours:[['#050506','#e3263b','#f4f1f2','#6e1420']],
    amounts:[34,26,42], fonts:['bebas'], caps:true, size:4, growth:.6, long:44, spread:1.5, punch:false,
    photos:[{verse:'none',peak:'pulse',extra:'none'}],
    timed:['phrase'], lines:['phrase'],
    parts:{verse:{ink:'#aeb9c8',size:-14,vignette:96},peak:{ink:'#ff4a55',font:'anton',size:24,flash:true,vignette:36}},
    visuals:['eclipse','knot','shatter','ring','galaxy','bars','wave'], shows:['peak'],
    strongest:true, strict:true, aside:'covered', darkness:74,
    fx:{fxZoom:44,fxTrails:0,fxGlitch:12,fxVignette:90,fxGrain:10,shakeIntensity:0}},
  {format:1, revision:1, family:'photo', modes:['image','both'],
    id:'artist-portrait',name:'Artist Portrait 2D',tagline:'The face stays clear, the words stand beside it',
    looks:[{verse:'Portrait',lift:'Closer',peak:'In focus'}],
    amounts:[44,36,50], fonts:['grotesk','system'], caps:false, size:-8, growth:.4, long:46, spread:1.3, punch:false,
    photos:[{verse:'none',lift:'none',peak:'focus',extra:'none'}],
    timed:['phrase'], lines:['phrase'],
    parts:{verse:{ink:'#f2ede4',vignette:0},peak:{caps:true,size:20,vignette:80,grain:40}},
    visuals:['wave','ring','bars'], shows:['peak'],
    strongest:true, strict:true, aside:'always', careful:12, darkness:38,
    fx:{fxZoom:0,fxTrails:0,fxGlitch:0,fxVignette:34,fxGrain:0,shakeIntensity:0}}
];

export const BUILT_IN=[...VISUAL,...PHOTO];

// The two bar presets are named after their palette.
export function lookName(name,theme){
  return name==='Bars' ? {ember:'Ember',studio:'Studio'}[theme]??'Pulse' : name;
}

/* ---------------- checking a definition ---------------- */

/* A check is called with a value, where it is and `say(where,what is wrong)`.
   What is allowed comes from the lists the app itself goes by. */
const show=v=>typeof v==='string' ? JSON.stringify(v.slice(0,40)) : Array.isArray(v) ? 'a list'
  : typeof v==='function' ? 'a function' : v && typeof v==='object' ? 'an object' : String(v);
const isSet=v=>!!v && typeof v==='object' && !Array.isArray(v);
const known=(what,has)=>(v,at,say)=>{ if(typeof v!=='string' || !has(v)) say(at,`unknown ${what} ${show(v)}`); };
const number=(lo,hi)=>(v,at,say)=>{ if(!Number.isFinite(v) || v<lo || v>hi) say(at,`${show(v)} is not a number from ${lo} to ${hi}`); };
// What this setting allows, on top of `from`.
const setting=(key,from=0)=>(v,at,say)=>{
  try{ if(Number.isFinite(v)) return void validateSettings({[key]:from+v}); }catch{}
  say(at,`${show(v)} is not a number ${key} allows`+(from?` on top of ${from}`:''));
};
const text=most=>(v,at,say)=>{ if(typeof v!=='string' || !v.trim() || v.length>most) say(at,`${show(v)} is not a text of 1 to ${most} characters`); };
const yesNo=(v,at,say)=>{ if(typeof v!=='boolean') say(at,`${show(v)} is not true or false`); };
const list=check=>(v,at,say)=>{
  if(!Array.isArray(v)) return say(at,`${show(v)} instead of a list`);
  if(!v.length) return say(at,'is empty');
  for(const [i,item] of v.entries()) check(item,`${at}[${i}]`,say);
};
// `checks` has one for each name allowed.
const set=(checks,needed)=>(v,at,say)=>{
  if(!isSet(v)) return say(at,`${show(v)} instead of a set of rules`);
  const inside=key=>at?at+'.'+key:key;
  for(const key of needed) if(!Object.hasOwn(v,key)) say(inside(key),'is missing');
  for(const [key,item] of Object.entries(v))
    Object.hasOwn(checks,key) ? checks[key](item,inside(key),say) : say(inside(key),'is not a known name here');
};
const each=(names,check)=>Object.fromEntries(names.map(name=>[name,check]));

const part=known('part',v=>PARTS.includes(v));
const font=known('font',v=>Object.hasOwn(LYRIC_FONTS,v));
const visualiser=known('visualiser',v=>MODES.includes(v));
const theme=(v,at,say)=>{
  if(typeof v!=='string' || !Object.hasOwn(THEMES,v)) say(at,`unknown theme ${show(v)}`);
  else if(THEMES[v].dynamic) say(at,`theme ${show(v)} has no colours of its own`);
};
// `words`: it may need word times. `block`: it has to work as a block.
const animation=({words,block})=>(v,at,say)=>{
  if(typeof v!=='string' || !Object.hasOwn(LYRIC_ANIMS,v)) return say(at,`unknown lyric animation ${show(v)}`);
  if(!words && LYRIC_ANIMS[v].word) say(at,`lyric animation ${show(v)} needs word times`);
  if(block && !LYRIC_ANIMS[v].block) say(at,`lyric animation ${show(v)} cannot be set as a block over a photo`);
};
const colour=(v,at,say)=>{ if(typeof v!=='string' || !/^#[0-9a-f]{6}$/i.test(v)) say(at,`${show(v)} is not a colour such as "#ffb454"`); };
const palette=(v,at,say)=>{
  list(colour)(v,at,say);
  if(Array.isArray(v) && v.length && v.length!==4) say(at,`${v.length} colours instead of 4`);
};
const oneOf=(...names)=>(v,at,say)=>{ if(!names.includes(v)) say(at,`${show(v)} is not one of ${names.join(', ')}`); };
/* What a part may have of its own: `size` on top of the template's, `caps`, `font` and
   one animation each for `timed` and `lines` instead of it, the colour of the lyrics,
   `ink`, `flash` on the beat, and `vignette` and `grain`, how much there is of them
   however hard the scene is. */
const OWN=photo=>({size:number(-40,40), caps:yesNo, font, flash:yesNo, vignette:setting('fxVignette'), grain:setting('fxGrain'),
  timed:animation({words:true,block:photo}), lines:animation({block:photo}),
  ink:colour});
const PACES=['slow','mid','fast'];
// Those the planner reckons with. A later one may be left to the presets.
const EFFECTS=['fxZoom','fxTrails','fxGlitch','fxVignette','fxGrain','shakeIntensity'];

// Every field of a definition, as [checks, names it can't do without].
function fieldsFor({family,modes,looks,colours}){
  const effects=Object.fromEntries(STYLE_KEYS.filter(key=>key.startsWith('fx') || key==='shakeIntensity').map(key=>[key,setting(key)]));
  // A cut can lead to any part that has a look in some round.
  const used=PARTS.filter(name=>['verse','peak'].includes(name) ||
    Array.isArray(looks) && looks.some(one=>isSet(one) && Object.hasOwn(one,name)));
  const cuts=check=>set(each([...PARTS,'extra'],check),[...used,'extra']);
  const photo=family==='photo';
  const checks={
    format:()=>{}, family:()=>{},
    revision:(v,at,say)=>{ if(!Number.isSafeInteger(v) || v<1) say(at,`${show(v)} is not a whole number from 1`); },
    id:(v,at,say)=>{ if(typeof v!=='string' || !/^[a-z][a-z0-9-]{0,39}$/.test(v)) say(at,`${show(v)} is not a name of small letters, digits and hyphens`); },
    name:text(40), tagline:text(120),
    modes:list((v,at,say)=>{
      if(!Object.values(FAMILIES).flat().includes(v)) say(at,`unknown mode ${show(v)}`);
      else if(!FAMILIES[family].includes(v)) say(at,`mode ${show(v)} does not go with the family ${show(family)}`);
    }),
    // Around a photo a look is only a name, which a cut has to be able to carry.
    looks:list(set(each(PARTS,photo?text(40):known('look',v=>presets.has(lookName(v)))),['verse','peak'])),
    size:setting('lyrSize',TYPE_SIZE[family]), caps:yesNo, long:number(4,600), spread:number(.25,4),
    fx:set(effects,EFFECTS)
  };
  const extra={parts:set(each(PARTS,set(OWN(photo),[])),[]), strongest:yesNo, colours:list(palette)};
  if(!photo){
    // Colours of its own are instead of a theme.
    Object.assign(checks,{...(colours===undefined && {themes:list(theme)}), font, moves:cuts(known('transition',v=>transitions.has(v))),
      timed:set(each(PACES,animation({words:true})),PACES), lines:set(each(PACES,animation({})),PACES)});
    return [{...checks,...extra},Object.keys(checks)];
  }
  Object.assign(checks,{amounts:list(number(0,100)), fonts:list(font),
    photos:list(cuts(known('photo transition',v=>photoMoves.has(v)))),
    timed:list(animation({words:true,block:true})), lines:list(animation({block:true})),
    growth:number(0,2), punch:yesNo});
  const needed=Object.keys(checks);
  // Without a visualiser in any of its modes nothing is said about one.
  if(Array.isArray(modes) && modes.includes('both')) needed.push('visuals','shows');
  return [{...checks,...extra, visuals:list(visualiser), shows:list(part), least:set(effects,[]),
    strict:yesNo, aside:oneOf('always','covered'), careful:number(0,100), darkness:setting('bgDarkness')},needed];
}

export const templateKey=({family,id})=>family+'/'+id;
// How a message calls a definition that may lack even a name.
const nameOf=(raw,otherwise)=>[raw?.family,raw?.id].every(v=>typeof v==='string' && v) ? templateKey(raw).slice(0,80) : otherwise;

// What is wrong with a definition, a sentence each. Nothing if it can be used.
export function checkTemplate(raw,otherwise='A template'){
  const errors=[];
  let who=otherwise;
  const say=(at,what)=>errors.push(`${who}${at && ', '+at}: ${what}`);
  try{
    who=nameOf(raw,otherwise);
    if(!isSet(raw)) say('',`${show(raw)} instead of a definition`);
    // Another format may have other fields, so nothing else is said about it.
    else if(raw.format!==FORMAT) say('format',`${show(raw.format)} is not supported, only ${FORMAT}`);
    else if(typeof raw.family!=='string' || !Object.hasOwn(FAMILIES,raw.family)) say('family',`unknown family ${show(raw.family)}`);
    else{
      set(...fieldsFor(raw))(raw,'',say);
      if(isSet(raw.least) && isSet(raw.fx)) for(const [key,value] of Object.entries(raw.least))
        if(typeof value==='number' && value>raw.fx[key]) say('least.'+key,`${show(value)} is above its fx, ${show(raw.fx[key])}`);
    }
  }catch(error){ say('','cannot be read, '+error?.message); }
  return errors;
}

/* ---------------- the library ---------------- */

export function deepFreeze(value){
  if(value && typeof value==='object' && !Object.isFrozen(value)) Object.values(Object.freeze(value)).forEach(deepFreeze);
  return value;
}
// Those that passed. They are frozen copies, so they stay as they were checked.
const passed=new WeakSet();
function accept(raw,otherwise){
  if(passed.has(raw)) return {template:raw,errors:[]};
  // What is checked is the copy: nothing can change it afterwards.
  let copy=null, failed=null;
  try{ copy=structuredClone(raw); }catch(error){ failed=error; }
  const errors=checkTemplate(failed?raw:copy,otherwise);
  if(failed && !errors.length) errors.push(`${otherwise}: is not plain data`);
  if(errors.length) return {template:null,errors,key:nameOf(copy,otherwise)};
  passed.add(deepFreeze(copy));
  return {template:copy,errors};
}
// A definition ready for the planner. Throws with the reasons if it isn't one.
export function usable(raw){
  const {template,errors}=accept(raw,'A template');
  if(!template) throw Error(errors.join('; '));
  return template;
}

/* {templates: Map of key and template, refused: [{key,errors}]}. Of two with the
   same key the first one stays. One refused leaves the others alone. */
export function loadTemplates(definitions){
  const templates=new Map(), refused=[];
  if(!Array.isArray(definitions)) return {templates,refused:[{key:'library',errors:[`library: ${show(definitions)} instead of a list`]}]};
  for(const [i,raw] of definitions.entries()){
    const {template,errors,key=templateKey(template)}=accept(raw,'template '+(i+1));
    if(!template) refused.push({key,errors});
    else if(templates.has(key)) refused.push({key,errors:[`${key}, id: is already taken`]});
    else templates.set(key,template);
  }
  return {templates,refused};
}

// The built-in ones, read when they are first needed and not while the app starts.
let builtIn=null;
export function library(){
  if(!builtIn){
    builtIn=loadTemplates(BUILT_IN);
    for(const {errors} of builtIn.refused) console.warn('Template refused:',errors.join('; '));
  }
  return builtIn;
}
export function getTemplate(key){
  const {templates,refused}=library(), found=templates.get(key);
  if(!found) throw Error(refused.find(one=>one.key===key)?.errors.join('; ') ?? `No template ${show(key)}`);
  return found;
}

/* What the template `id` needs as things are, `now` as photoSituation() in focus.js
   has it: {photo: there is one, shown: Custom background is on, covered: by a video,
   marked: the subject is, mode: state.photoMode, lyrics: they are shown}. It changes
   nothing by itself.
     status   ready    it can be used
              mark     so it can, but better with the face marked: it is about one, or
                       has lyrics or a visualiser to keep clear of it
              photo    needs a background photo
              video    has a photo, which a video covers: offer Show the photo instead
              hidden   has a photo, but Custom background is off
     key, mode   the definition to build now, and with which photoMode. Both null if
              there is none; with `video` and `hidden` the one that needs no photo. */
export function templateNeeds(id,{photo,shown,covered,marked,mode,lyrics},{templates}=library()){
  const around=templates.get('photo/'+id), alone=templates.get('visual/'+id);
  if(!around && !alone) throw Error(`No template ${show(id)}`);
  const otherwise=alone ? {key:templateKey(alone),mode:'off'} : {key:null,mode:null};
  if(!around || !photo) return {status:alone?'ready':'photo',...otherwise};
  if(covered) return {status:'video',...otherwise};
  if(!shown) return {status:'hidden',...otherwise};
  // A project that doesn't animate its photo yet gets what suits the template best.
  const use=around.modes.includes(mode)?mode:around.modes[0];
  const helps=around.careful!==undefined || around.aside && lyrics || around.strict && use==='both';
  return {status:!marked && helps?'mark':'ready',key:templateKey(around),mode:use};
}
