/*
  Previews of single settings: the lyric animation tiles, those of both kinds of
  transition, and the small floating frame beside the panel. The selects stay the source of
  truth, tiles only set them.
*/
import {$,clamp} from '../core/utils.js';
import {LYRIC_ANIMS,THEMES,reduceMotion} from '../core/config.js';
import {state} from '../core/state.js';
import {sequence,cutStyle,captureCurrentStyle,transitions,photoMoves} from '../edit/looks.js';
import {renderScene,renderTransition,renderPhotoCut,resolveTransition,sampleDisplay} from '../render/preview.js';
import {photoChoice} from '../render/render.js';
import {photoDirected,photoOnly} from '../render/photo-cuts.js';
import {hoverable,lazyStill} from './hover.js';
import {lyr,onLyricsChange,wordsFullyTimed} from '../lyrics/lyrics.js';
import {onPaletteChange} from '../render/palette.js';
import {fitCanvas} from '../core/format.js';

/* Where each animation puts its text, in coordinates of the vertical frame,
   which these tiles show in either format, all 8:5. Depth
   type and Cover story also build words into the picture above, as Satellite
   does around the two sculptures. */
const BAND={x:170,y:1125,w:740,h:462};
const CROPS={
  depth:{x:0,y:760,w:1080,h:675}, editorial:{x:0,y:140,w:1080,h:675},
  oneword:{x:200,y:1135,w:680,h:425}
};
const AROUND={x:0,y:810,w:1080,h:675};
function cropFor(anim,style){
  if(anim==='satellite' && ['knot','alloy'].includes(style.mode)) return AROUND;
  const crop=CROPS[anim];
  // The text follows the height slider, so does the plain band.
  return crop??{...BAND,y:BAND.y+(style.lyrPos-50)*7};
}
const FULL={x:0,y:330,w:1080,h:1200};
// The photo's crop and the camera's room are the format's, so its tiles show that one.
const PHOTO={vertical:FULL,wide:{x:474,y:0,w:972,h:1080}};
const LOOP=1.8, HOLD=.35, MOVE=1.05;

function element(tag,props={},...children){
  const el=Object.assign(document.createElement(tag),props);
  el.append(...children);
  return el;
}

// A radio group mirroring `select`, one canvas per option.
function tileGroup(select,name,size,draw,style){
  const box=element('div',{className:'tiles'});
  box.setAttribute('role','radiogroup');
  box.setAttribute('aria-label',name);
  const tiles=[...select.options].map(option=>{
    const key=option.value;
    const canvas=element('canvas',{width:size[0],height:size[1]});
    canvas.setAttribute('aria-hidden','true');
    const label=element('span',{className:'tileName',textContent:option.textContent});
    const button=element('button',{type:'button',className:'tile'},canvas,label);
    button.setAttribute('role','radio');
    button.dataset.value=key;
    const still=lazyStill(canvas,()=>style(key),()=>draw(canvas,key,null));
    hoverable(button,{frame:time=>draw(canvas,key,time),hide:()=>still.draw()});
    // Also when already chosen: the scene on screen shows it, others may not.
    button.onclick=()=>{
      select.value=key;
      select.dispatchEvent(new Event('change',{bubbles:true}));
      sync();
    };
    box.append(button);
    return {key,button,label,still};
  });
  function sync(){
    for(const {key,button} of tiles){
      const on=select.value===key;
      button.setAttribute('aria-checked',String(on));
      button.tabIndex=on?0:-1;
    }
  }
  box.addEventListener('keydown',e=>{
    const i=tiles.findIndex(t=>t.button===document.activeElement);
    const columns=tiles.filter(t=>t.button.offsetTop===tiles[0].button.offsetTop).length;
    const step={ArrowLeft:-1,ArrowRight:1,ArrowUp:-columns,ArrowDown:columns}[e.key];
    const to=e.key==='Home'?0:e.key==='End'?tiles.length-1
      :step===undefined?null:clamp(i+step,0,tiles.length-1);
    if(i<0 || to===null) return;
    e.preventDefault(); e.stopPropagation();
    tiles[to].button.focus();
    tiles[to].button.click();
  });
  select.addEventListener('change',sync);
  select.classList.add('srSelect');
  select.tabIndex=-1;
  select.setAttribute('aria-hidden','true');
  sync();
  return {box,tiles,sync,refresh(){ for(const t of tiles) t.still.refresh(); }};
}

// `current()` is the style on screen, `cut()` the scene at the playhead.
export function initTiles({current,cut}){
  /* ---- lyric animation ---- */
  const animStyle=key=>({...current(),lyrAnim:key});
  const anims=tileGroup($('lyrAnim'),'Lyric animation',[300,188],(canvas,key,time)=>
    renderScene(canvas,animStyle(key),{time:time??0,crop:cropFor(key,animStyle(key))}),animStyle);
  $('lyrAnim').after(anims.box);
  function paintNeeds(){
    const lacking=lyr.loaded && (lyr.plain || !lyr.lines.some(wordsFullyTimed));
    for(const {key,button,label} of anims.tiles){
      const need=lacking && LYRIC_ANIMS[key].word;
      button.classList.toggle('needsWords',need);
      button.title=need?LYRIC_ANIMS[key].label+' · Needs word timings':LYRIC_ANIMS[key].label;
      label.textContent=LYRIC_ANIMS[key].label;
    }
  }

  /* ---- transitions ---- */
  function pair(){
    const scene=cut(), base=captureCurrentStyle();
    if(!scene) return [base,base];
    const before=sequence.cuts[sequence.cuts.indexOf(scene)-1];
    return [before?{...base,...cutStyle(before)}:base, {...base,...cutStyle(scene)}];
  }
  const moves=tileGroup($('transition'),'Transition',[180,200],(canvas,kind,time)=>{
    const [from,to]=pair();
    const p=time===null?.45:clamp((time%LOOP-HOLD)/MOVE,0,1);
    return renderTransition(canvas,kind,from,to,p,{time:time??0,crop:FULL});
  },()=>pair()[1]);
  $('snapHit').after(moves.box);

  /* ---- transitions of the background photo ---- */
  // What `kind` comes to at the scene's cut, and why; null without an animated photo.
  const choice=kind=>{
    const i=sequence.cuts.indexOf(cut());
    return i<0 ? null : photoChoice(sequence.cuts,i,kind);
  };
  // Nothing but the photo, so that what happens to it can be seen this small.
  const bare={visualiser:false,particles:false,flash:false,shake:false,card:false,wm:false,bgDarkness:0,
    fxTrails:0,fxZoom:0,fxGlitch:0,fxVignette:0,fxGrain:0};
  const photos=tileGroup($('photoTransition'),'Photo transition',[180,200],(canvas,kind,time)=>
    renderPhotoCut(canvas,choice(kind)??{kind:'none'},{...pair()[1],...bare},
      time===null?.5:clamp((time%LOOP-HOLD)/MOVE,0,1),{time:time??0,format:state.format,crop:PHOTO[state.format]}),()=>pair()[1]);
  $('cutSettings').append(photos.box);
  const note=element('p',{className:'hint',id:'transitionNote'});
  $('cutSettings').append(note);
  function paintMoves(){
    const [from,to]=pair();
    const auto=moves.tiles.find(t=>t.key==='auto');
    const resolved=resolveTransition('auto',{...state,...from},{...state,...to});
    const text='Auto · '+transitions.get(resolved);
    auto.label.textContent=auto.button.title=text;
    note.textContent=state.safe?'Safe mode is on, so every transition plays as a hard cut.'
      :reduceMotion?'Reduced motion is on, so every transition plays as a hard cut.':'';
    paintPhotos();
    note.hidden=!note.textContent;
  }
  // Which of the two kinds there are.
  function offer(){
    const directed=photoDirected(), only=photoOnly();
    for(const el of [$('cutSettings').querySelector('label[for=transition]'),moves.box]) el.hidden=only;
    for(const el of [$('cutSettings').querySelector('label[for=photoTransition]'),photos.box]) el.hidden=!directed;
  }
  function paintPhotos(){
    if(!photoDirected()) return;
    const auto=choice('auto'), pulse=choice('pulse');
    for(const {key,button,label} of photos.tiles)
      label.textContent=button.title=key==='auto' ? 'Auto · '+photoMoves.get(auto.kind) : photoMoves.get(key);
    if(note.textContent || pulse.kind==='pulse') return;
    note.textContent=pulse.strong ? 'The visualiser moves at this cut as well, so Zoom pulse plays as Light sweep.'
      : 'This photo has no room to zoom here, so Zoom pulse plays as Light sweep.';
  }

  /* ---- keeping up ---- */
  let animSeen='', moveSeen='', photoSeen='', photo=null, timer=0;
  function update(){
    const {prev,active,next}=sampleDisplay();
    const world=JSON.stringify([prev,active,next,state.wm,state.artBg,state.customBg,state.safe,photoOnly(),
      THEMES.auto.accents,THEMES.image.accents,
      state.focus,state.focusSize,state.textVertical,state.textWide,state.shadeVertical,state.shadeWide]);
    const style={...current(),lyrAnim:''};
    const animNow=world+JSON.stringify(style);
    if(animNow!==animSeen){ animSeen=animNow; anims.refresh(); }
    if(cut()){
      const moveNow=world+JSON.stringify(pair());
      if(moveNow!==moveSeen){ moveSeen=moveNow; moves.refresh(); }
      if(photoDirected()){
        const photoNow=moveNow+state.format+JSON.stringify(photos.tiles.map(t=>choice(t.key)));
        // Any change of the photo or its crop makes a new background.
        if(photoNow!==photoSeen || photo!==state.customBgCanvas) photos.refresh();
        photoSeen=photoNow; photo=state.customBgCanvas;
      }
      paintMoves();
    }
  }
  function refresh(){
    anims.sync();
    moves.sync();
    photos.sync();
    offer();
    clearTimeout(timer);
    timer=setTimeout(update,150);
  }
  onLyricsChange(()=>{ paintNeeds(); refresh(); });
  onPaletteChange(refresh);
  for(const event of ['vb:photo','vb:route','vb:format']) document.addEventListener(event,refresh);
  paintNeeds();
  refresh();

  initSettingPreviews(current);
  return {refresh};
}

/* ---- the floating frame ---- */
function initSettingPreviews(current){
  const desktop=matchMedia('(hover: hover) and (pointer: fine)');
  const canvas=element('canvas',{width:270,height:480});
  const caption=element('span');
  const popup=element('div',{id:'settingPreview',hidden:true},canvas,caption);
  popup.setAttribute('aria-hidden','true');
  document.body.append(popup);

  // `patch(style)` gives the one change to show and the caption that goes with it.
  function attach(host,patch){
    let text='';
    function place(){
      const panel=$('console').getBoundingClientRect(), at=host.getBoundingClientRect();
      popup.style.left=Math.min(panel.right+14,innerWidth-popup.offsetWidth-8)+'px';
      popup.style.top=clamp(at.top+at.height/2-popup.offsetHeight/2,
        8,innerHeight-popup.offsetHeight-8)+'px';
    }
    hoverable(host,{
      frame(time){
        if(!desktop.matches || innerWidth<=880){ popup.hidden=true; return; }
        const style=current(), [change,label]=patch(style);
        fitCanvas(canvas,state.format,270);
        if(!renderScene(canvas,{...style,...change},{time})) return;
        if(label!==text || popup.hidden) caption.textContent=text=label;
        popup.hidden=false;
        place();
      },
      hide(){ popup.hidden=true; }
    });
  }
  const off=text=>state.safe?text+' · Off in Safe mode':text;

  for(const button of document.querySelectorAll('#modeSeg button'))
    attach(button,()=>[{mode:button.dataset.mode,visualiser:true},
      button.textContent.trim()+(photoOnly()?' · Not drawn with Animate Image':'')]);
  for(const button of document.querySelectorAll('#themeRow button'))
    attach(button,()=>[{theme:button.dataset.theme},button.textContent.trim()+' colors']);
  for(const [id,label] of [['fxTrails','Trails'],['fxZoom','Beat zoom'],['fxGlitch','Glitch on beat'],
                           ['fxVignette','Vignette'],['fxGrain','Film grain']]){
    attach($(id).closest('.slider-row'),style=>style[id]>0
      ? [{},off(label+' · '+style[id]+'%')]
      : [{[id]:70},off(label+' · Preview at 70%')]);
  }
  attach($('tFlash').closest('label'),()=>[{flash:true},'Beat flash']);
  attach($('tShake').closest('label'),style=>[
    {shake:true,shakeIntensity:style.shakeIntensity||70},
    reduceMotion?'Screen shake · Off with reduced motion':off('Screen shake')]);
}
