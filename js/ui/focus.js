/*
  The panel for composing around the background photo: the point of interest,
  where the lyrics sit, a suggestion for both, the camera's movement, and whether
  the photo is animated with or without a visualiser.
*/
import {$} from '../core/utils.js';
import {state} from '../core/state.js';
import {FORMATS,placeKey,shadeKey} from '../core/format.js';
import {LYRIC_ANIMS,THEMES,reduceMotion} from '../core/config.js';
import {audio} from '../audio/audio.js';
import {needRoute,retryRoute,analysing,wantsRoute} from '../edit/route.js';
import {buildCustomBg} from '../render/assets.js';
import {analyse,photoFrame,visibleArea,frameBrief,suggest,problem} from '../render/photo.js';
import {photoDirected,photoOnly,photoShown} from '../render/photo-cuts.js';
import {lyr,onLyricsChange} from '../lyrics/lyrics.js';
import {sequence,cutStyle} from '../edit/looks.js';
import {edit} from '../edit/history.js';
import {ZONES,clearArea} from './safezones.js';

const PAD=220;     // tallest the whole photo is shown

const sizeOf=img=>({width:img.naturalWidth||img.width,height:img.naturalHeight||img.height});
const settings=()=>({fit:state.bgFit,zoom:state.bgZoom,x:state.bgX,y:state.bgY,
  focus:state.focus,focusSize:state.focusSize});
// What suggest() and problem() weigh, for one format.
function layout(name){
  const img=state.customBgImage, cells=analyse(img);
  if(!cells) return null;
  return {cells,size:sizeOf(img),settings:settings(),format:FORMATS[name],
    chars:Math.max(0,...lyr.lines.map(line=>line.text.trim().length))||undefined,
    lyrSize:state.lyrSize,lyrPos:state.lyrPos,darkness:state.bgDarkness,
    visual:state.visualiser && !photoOnly()?state.mode:null,card:state.card,mark:state.wm && !!state.wmText,
    zone:name==='vertical' && ZONES[state.safeZone]?clearArea(ZONES[state.safeZone]):null};
}
/* The composition as buildProposal() takes it: what frameBrief() says of each format,
   whether the subject is `marked` and the camera's `path`. Null while no photo is
   animated. `mode` is for a template that would animate it, see templateNeeds(). */
export function photoBrief(mode=state.photoMode){
  if(mode==='off' || !photoShown()) return null;
  // A proposal comes with lettering of its own and without the song card, and its
  // visualiser is chosen around the lyrics.
  const own={cells:analyse(state.customBgImage),size:sizeOf(state.customBgImage),settings:settings(),
    lyrPos:50,visual:null,card:false};
  return {mode,palette:!!THEMES.image.ready,format:state.format,
    lyrics:state.lyrics && lyr.loaded, marked:state.focus.length>0, path:state.photoPath,
    frames:Object.fromEntries(Object.values(FORMATS).map(format=>[format.name,
      frameBrief({...layout(format.name),...own,format},state[placeKey(format.name)])]))};
}
// The same for templateNeeds(): which backgrounds there are.
export const photoSituation=()=>({photo:!!state.customBgImage,shown:state.customBg,
  covered:covered(),marked:state.focus.length>0,mode:state.photoMode,lyrics:state.lyrics && lyr.loaded});
const covered=()=>state.videoBg && state.videoShown;
function reframe(){
  if(state.customBgImage) buildCustomBg(state.customBgImage);
}

// `framing()` repaints the position sliders, which a new point puts back to 0.
export function initFocus({framing}){
  const pad=$('focusPad'), buttons=[...document.querySelectorAll('#textSeg button')];
  const modes=[...document.querySelectorAll('#photoSeg button')];

  function draw(){
    const img=state.customBgImage, room=pad.parentElement.clientWidth;
    if(!img || !room) return;       // hidden: the observer calls again
    const size=sizeOf(img), ratio=size.height/size.width;
    const h=Math.min(PAD,room*ratio), w=h/ratio, dpr=devicePixelRatio||1;
    pad.style.width=w+'px'; pad.style.height=h+'px';
    pad.width=Math.max(1,Math.round(w*dpr)); pad.height=Math.max(1,Math.round(h*dpr));
    const c=pad.getContext('2d');
    c.scale(pad.width/w,pad.height/h);
    c.imageSmoothingQuality='high';
    c.drawImage(img,0,0,w,h);
    const format=FORMATS[state.format];
    const area=visibleArea(size,photoFrame(size,settings(),format,state[placeKey(format.name)]),format);
    const x=area.x*w, y=area.y*h, aw=area.w*w, ah=area.h*h;
    c.beginPath(); c.rect(0,0,w,h); c.rect(x,y,aw,ah);
    c.fillStyle='rgba(0,0,0,.6)'; c.fill('evenodd');
    c.strokeStyle='#fff'; c.lineWidth=1;
    c.strokeRect(x+.5,y+.5,Math.max(0,aw-1),Math.max(0,ah-1));
    if(!state.focus.length) return;
    const fx=state.focus[0]*w, fy=state.focus[1]*h;
    // Dark under light, to be seen on any picture.
    for(const [colour,width] of [['rgba(0,0,0,.7)',4],['#d9a44a',2]]){
      c.strokeStyle=colour; c.lineWidth=width;
      for(const r of [state.focusSize/100*Math.min(w,h),5]){
        c.beginPath(); c.arc(fx,fy,r,0,Math.PI*2); c.stroke();
      }
    }
  }

  // Why the photo stands still, or moves in a way of its own.
  function camera(){
    if(!wantsRoute()) return '';
    const what=state.photoMode==='off' ? 'Camera movement is' : 'Camera movement and photo transitions are';
    if(state.safe) return what+' off in Safe mode.';
    if(reduceMotion) return what+' off while reduced motion is on.';
    if(analysing()) return 'Analysing the song…';
    if(!state.photoPath?.even) return '';
    return state.photoMove ? 'Even movement, as the song couldn’t be analysed.'
      : 'Photo transitions don’t follow the music, as the song couldn’t be analysed.';
  }

  // What the animation does right now, and what it is waiting for.
  function direction(){
    if(state.photoMode==='off') return '';
    if(covered()) return 'Waits, as the video background is on top. Until then everything looks as it does with Off.';
    if(!state.customBg) return 'Waits until Custom background is on. Until then the video looks as it does with Off.';
    return (state.photoMode==='image' ? 'The photo moves by itself, without the visualiser.'
      : 'The photo moves behind the visualiser.')+
      (state.hasTrack ? '' : ' Add a song for movement and cuts that follow the music.');
  }

  // Whether a visualiser is drawn, and which transitions are offered, goes by this.
  let animated='';
  function tell(){
    const now=photoDirected()?state.photoMode:'off';
    if(now===animated) return;
    animated=now;
    document.dispatchEvent(new Event('vb:photo'));
  }

  function hint(){
    tell();
    if(!state.customBgImage) return;
    const said=direction();
    if($('photoModeHint').textContent!==said) $('photoModeHint').textContent=said;
    const place=state[placeKey(state.format)];
    const fixed=[state.lyrAnim,...sequence.cuts.map(cut=>cutStyle(cut).lyrAnim??state.lyrAnim)]
      .find(anim=>!LYRIC_ANIMS[anim]?.block);
    const stuck=place!=='default' && fixed;
    let text='';
    if(stuck) text=(LYRIC_ANIMS[fixed]?.label??'This animation')+
      ' stays in the middle, so the text position doesn’t move it.';
    else if(covered())
      text='The video background is on top. The photo layout shows once it’s off.';
    else if(!state.customBg){
      if(place!=='default' || state.focus.length)
        text='Turn on Custom background to see the photo layout.';
    }else if(place!=='default' || state.focus.length){
      const found=layout(state.format);
      const why=found && problem(found,place,place!=='default' && state[shadeKey(state.format)]);
      if(why) text='Here the text '+why+'.';
    }
    text=[text,camera()].filter(Boolean).join(' ');
    if($('photoHint').textContent!==text) $('photoHint').textContent=text;
    $('showPhoto').hidden=!covered();
    $('usePhrase').hidden=!stuck;
  }

  function paint(){
    $('photoCtl').hidden=!state.customBgImage;
    for(const b of modes){
      const on=b.dataset.photo===state.photoMode;
      b.classList.toggle('on',on);
      b.setAttribute('aria-pressed',String(on));
    }
    const [x,y]=state.focus, set=state.focus.length>0;
    $('focusSize').value=state.focusSize;
    $('focusSizeVal').textContent=state.focusSize+'%';
    $('focusSize').disabled=$('focusClear').disabled=!set;
    const said=set?`Focus point ${Math.round(x*100)}% from the left, ${Math.round(y*100)}% from the top.`
      :'No focus point.';
    if($('focusStatus').textContent!==said) $('focusStatus').textContent=said;
    const place=state[placeKey(state.format)];
    $('textFormat').textContent=FORMATS[state.format].label;
    for(const b of buttons){
      const on=b.dataset.place===place;
      b.classList.toggle('on',on);
      b.setAttribute('aria-pressed',String(on));
    }
    $('tShade').checked=state[shadeKey(state.format)];
    $('tShade').disabled=place==='default';
    $('tMove').checked=state.photoMove;
    $('photoAmount').value=state.photoAmount;
    $('photoAmountVal').textContent=state.photoAmount+'%';
    $('photoAmount').disabled=!state.photoMove;
    needRoute();
    draw();
    hint();
  }
  // The crop follows the point and the place.
  function changed(){
    reframe();
    paint();
  }
  // `nudged`: the same point a little further, so a correction still holds.
  function setPoint(x,y,nudged){
    state.focus=[x,y].map(v=>Math.round(Math.min(1,Math.max(0,v))*1e4)/1e4);
    // The sliders correct an automatic crop: an older correction would miss.
    if(!nudged && (state.bgX || state.bgY)){
      state.bgX=state.bgY=0;
      framing();
    }
    changed();
  }

  /* A drag reports like a range slider's: `input` while it moves, `change` at
     the end, which makes it one step to undo. */
  let dragging=false;
  const report=type=>pad.dispatchEvent(new Event(type,{bubbles:true}));
  function point(e){
    const box=pad.getBoundingClientRect();
    setPoint((e.clientX-box.left)/box.width,(e.clientY-box.top)/box.height);
    report('input');
  }
  pad.addEventListener('pointerdown',e=>{
    if(e.button!==0) return;
    dragging=true;
    try{ pad.setPointerCapture(e.pointerId); }catch{}
    point(e);
  });
  pad.addEventListener('pointermove',e=>{ if(dragging) point(e); });
  for(const type of ['pointerup','pointercancel','lostpointercapture']) pad.addEventListener(type,()=>{
    if(!dragging) return;
    dragging=false;
    report('change');
  });
  const ARROWS={ArrowLeft:[-1,0],ArrowRight:[1,0],ArrowUp:[0,-1],ArrowDown:[0,1]};
  pad.addEventListener('keydown',e=>{
    if(e.ctrlKey || e.metaKey || e.altKey) return;
    const arrow=ARROWS[e.key], remove=e.key==='Delete'||e.key==='Backspace';
    if(!arrow && !remove) return;
    e.preventDefault();
    if(remove){
      state.focus=[];
      return changed();
    }
    const set=state.focus.length>0, [x,y]=set?state.focus:[.5,.5], step=e.shiftKey?.05:.01;
    setPoint(x+arrow[0]*step,y+arrow[1]*step,set);
  });

  $('focusSize').addEventListener('input',e=>{ state.focusSize=+e.target.value; changed(); });
  $('focusClear').onclick=()=>{ state.focus=[]; changed(); };
  for(const b of buttons) b.onclick=()=>{ state[placeKey(state.format)]=b.dataset.place; changed(); };
  $('tShade').addEventListener('change',e=>{ state[shadeKey(state.format)]=e.target.checked; paint(); });
  // Switched on it brings the camera along, which can then be switched off again.
  for(const b of modes) b.onclick=()=>{
    const mode=b.dataset.photo;
    if(mode===state.photoMode) return;
    if(state.photoMode==='off'){ state.photoMove=true; retryRoute(); }
    state.photoMode=mode;
    paint();
  };
  // The other switch for the lyrics does the work, and paints this one.
  $('tPhotoLyrics').addEventListener('change',e=>{
    if(e.target.checked!==state.lyrics) $('tLyrics').click();
  });
  $('tMove').addEventListener('change',e=>{
    state.photoMove=e.target.checked;
    if(state.photoMove) retryRoute();
    paint();
  });
  $('photoAmount').addEventListener('input',e=>{ state.photoAmount=+e.target.value; paint(); });
  // Through the controls of the backgrounds, as one step.
  $('showPhoto').onclick=()=>{
    edit('Video background',()=>{
      $('tVideoBg').click();
      if(!state.customBg) $('tCustomBg').click();
    });
    hint();
  };
  $('suggestBtn').onclick=()=>{
    if(!state.customBgImage) return;
    if(!analyse(state.customBgImage)){
      $('photoHint').textContent='This photo can’t be read for a suggestion.';
      return;
    }
    edit('Photo layout',()=>{
      for(const name of Object.keys(FORMATS)){
        const {place,shade}=suggest(layout(name));
        state[placeKey(name)]=place;
        state[shadeKey(name)]=shade;
      }
    });
    changed();
  };
  // Through the lyrics control, so the base and every scene follow.
  $('usePhrase').onclick=()=>{
    $('lyrAnim').value='phrase';
    $('lyrAnim').dispatchEvent(new Event('change',{bubbles:true}));
    hint();
  };

  document.addEventListener('vb:format',paint);
  for(const event of ['vb:route','vb:video']) document.addEventListener(event,hint);
  audio.addEventListener('loadedmetadata',paint);
  onLyricsChange(()=>{ hint(); needRoute(); });
  $('tLyrics').addEventListener('change',needRoute);
  // A path that had to stay as it was for the length of a take or an export.
  document.addEventListener('vb:recording',needRoute);
  $('exportDialog').addEventListener('close',needRoute);
  new ResizeObserver(draw).observe(pad.parentElement);
  return {paint,hint};
}
