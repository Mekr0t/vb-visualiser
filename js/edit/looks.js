import {ART_MODES,DEPTH_MODES,reduceMotion} from '../core/config.js';
import {state} from '../core/state.js';
import {validateSettings} from '../core/prefs.js';

export const looks=[
  ['Particle Galaxy','galaxy','soda','phrase','serif',118,0,0],
  ['Infinity Tunnel','tunnel','neon','roll','bebas',114,0,0],
  ['Afterglow','horizon','studio','stills','serif',106,0,0],
  ['Rough Print','press','ember','stamp','anton',109,0,0],
  ['Liquid Chrome','mercury','soda','mirror','bebas',106,0,0],
  ['Type Helix','helix','neon','offset','grotesk',105,0,0],
  ['Shatter','shatter','ember','poster','anton',110,0,0],
  ['Black Hole','eclipse','ember','poster','anton',110,0,0],
  ['Crystal','crystal','soda','editorial','serif',106,0,0],
  ['Depth type','alloy','neon','depth','anton',108,0,0],
  ['Satellite','knot','neon','satellite','anton',110,0,0],
  ['Cover story','alloy','studio','editorial','serif',106,0,0],
  ['Chrome knot','knot','soda','poster','anton',110,0,0],
  ['Molten','alloy','ember','roll','bebas',112,0,0],
  ['Silk','silk','soda','phrase','grotesk',110,0,0],
  ['Pulse','ring','neon','phrase','bebas',125,54,22],
  ['Ember','bars','ember','sweep','anton',135,0,35],
  ['Studio','bars','studio','none','grotesk',100,0,0],
];
export function lookValues([name,mode,theme,anim,font,size,trails,zoom]){
  const classic=name==='Studio';
  const art=ART_MODES.includes(mode);
  const sculpted=art||DEPTH_MODES.includes(mode)||['silk','knot','alloy','eclipse','crystal'].includes(mode);
  return {
    tVisualiser:true, tFlash:!reduceMotion && !art, tParticles:!reduceMotion && !sculpted,
    tShake:false, tCard:classic, tLyrCaps:font==='bebas'||font==='anton',
    tLyrThemeColor:sculpted, lyrColor:'#ffffff', lyrAnim:anim, lyrFont:font,
    lyrSize:size, lyrPos:50, lyrOutline:classic?60:32,
    fxTrails:reduceMotion?0:trails, fxZoom:reduceMotion?0:zoom,
    fxGlitch:0, fxVignette:classic?0:30, fxGrain:reduceMotion?0:mode==='press'?54:mode==='horizon'?16:0
  };
}

// The same preset definitions drive the form, preview and offline frames.
export const presets=new Map(looks.map(look=>{
  const patch={mode:look[1],theme:look[2]};
  for(const [id,value] of Object.entries(lookValues(look))){
    const key=/^t[A-Z]/.test(id)?id[1].toLowerCase()+id.slice(2):id;
    patch[key]=value;
  }
  return [look[0],patch];
}));
// Everything one saved look consists of. A preset leaves out the last four, so
// it follows whatever the user has set for them.
export const STYLE_KEYS=[...new Set([...presets.values()].flatMap(Object.keys)),
  'typeSource','shakeIntensity','customAccents','customBgColor'];
// The lettering. A change in the Lyrics panel goes to the whole video.
export const LYRIC_KEYS=STYLE_KEYS.filter(key=>key.startsWith('lyr'));
export const lyricControl=key=>({lyrCaps:'tLyrCaps',lyrThemeColor:'tLyrThemeColor'})[key]??key;
export function captureCurrentStyle(){
  return structuredClone(Object.fromEntries(STYLE_KEYS.map(key=>[key,state[key]])));
}
// A clean copy, or null. A partial style is refused: whatever it left out
// would silently follow the project it is dropped into.
export function validStyle(raw){
  if(!raw || typeof raw!=='object' || !STYLE_KEYS.every(key=>Object.hasOwn(raw,key))) return null;
  const style=Object.fromEntries(STYLE_KEYS.map(key=>[key,raw[key]]));
  try{ return structuredClone(validateSettings(style)); }
  catch{ return null; }
}
// A cut made from the user's own preset carries the style itself, so projects
// and exports don't depend on the preset library. One named after a built-in
// keeps only the lettering changed since, beside the name, so that everything
// else still follows that preset and the user's settings.
export const cutStyle=cut=>cut.style??(cut.lyr?{...presets.get(cut.name),...cut.lyr}:presets.get(cut.name));
export const withLettering=(cut,patch)=>cut.style
  ? {...cut,style:{...cut.style,...patch}} : {...cut,lyr:{...cut.lyr,...patch}};
function validLettering(raw){
  const patch=Object.fromEntries(LYRIC_KEYS.filter(key=>raw && Object.hasOwn(raw,key)).map(key=>[key,raw[key]]));
  try{ return Object.keys(patch).length ? validateSettings(patch) : null; }
  catch{ return null; }
}

export const sequence={file:null,cuts:[]};
export const transitions=new Map([
  ['auto','Auto'],['dive','Fly through'],['split','Fracture'],['roll','Camera roll'],['cut','Hard cut']
]);
// What a cut does to the background photo, beside its transition.
export const photoMoves=new Map([
  ['auto','Auto'],['none','None'],['sweep','Light sweep'],['focus','Focus pull'],['pulse','Zoom pulse']
]);
export function activeCut(cuts,time){
  return cuts.findLast(c=>c.time<=time);
}
export function trackCuts(file){
  return file && file===sequence.file ? sequence.cuts : [];
}
export function validCuts(raw,duration){
  if(!Array.isArray(raw)) return [];
  const cuts=[];
  for(const cut of raw){
    if(!Number.isFinite(cut?.time)||cut.time<.1||cut.time>=duration||
       cut.time<=(cuts.at(-1)?.time??0)) continue;
    const {time,name}=cut, own=cut.style!=null;
    const style=own?validStyle(cut.style):null;
    if(own ? !style||typeof name!=='string'||!name.trim()||name.length>40 : !presets.has(name)) continue;
    const transition=transitions.has(cut.transition)?cut.transition:'cut';
    const lyr=own?null:validLettering(cut.lyr);
    // Left out it means Auto.
    const photo=photoMoves.has(cut.photo) && {photo:cut.photo};
    cuts.push({time,name,transition,...photo,...(own && {style}),...(lyr && {lyr})});
  }
  return cuts;
}
// The same, and whether every stored cut survived with nothing left out.
export function readCuts(raw,duration){
  const cuts=validCuts(raw,duration);
  const whole=cut=>(cut.transition===undefined || transitions.has(cut.transition)) &&
    (cut.photo===undefined || photoMoves.has(cut.photo)) &&
    (cut.style!=null || cut.lyr==null || typeof cut.lyr==='object' &&
      Object.keys(cut.lyr).length===Object.keys(validLettering(cut.lyr)??{}).length);
  return {cuts,complete:Array.isArray(raw) && cuts.length===raw.length && raw.every(whole)};
}
