import {ART_MODES,DEPTH_MODES,reduceMotion} from './config.js';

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
export const sequence={file:null,cuts:[]};
export const transitions=new Map([
  ['auto','Auto'],['dive','Fly through'],['split','Fracture'],['roll','Camera roll'],['cut','Hard cut']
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
       !presets.has(cut.name)||cut.time<=(cuts.at(-1)?.time??0)) continue;
    cuts.push({time:cut.time,name:cut.name,transition:transitions.has(cut.transition)?cut.transition:'cut'});
  }
  return cuts;
}
