/*
  The full screen player: the picture as large as it goes, with controls that
  fade. #stage is what goes full screen; where the browser won't (iPhone), the
  same layout fills the page instead. Nothing here touches the canvas.
*/
import {$,fmtTime,clamp} from '../core/utils.js';
import {audio,ensureAudioGraph,graph} from '../audio/audio.js';
import {state} from '../core/state.js';
import {createPacer} from '../core/pace.js';

const IDLE=2000;
const PLAY='M8 5v14l11-7z', PAUSE='M6 5h4v14H6zM14 5h4v14h-4z';
const around=['studioBar','tools','console','player','panelResize','startPanel'];

export function initWatch(){
  const stage=$('stage'), bar=$('watchBar'), seek=$('watchSeek'), play=$('watchPlay');
  let on=false, native=false, opening=0, timer=0, raf=0, seeking=false, back=null, scrolled=[];
  const fullscreen=()=>document.fullscreenElement??document.webkitFullscreenElement;
  const scrollers=()=>[document.documentElement,$('app'),$('console')];

  function paint(){
    const duration=audio.duration>0?audio.duration:0, time=audio.currentTime;
    $('watchControls').hidden=!state.hasTrack || !duration;
    if(!duration) return;
    if(!seeking) seek.value=time/duration*seek.max;
    seek.setAttribute('aria-valuetext',fmtTime(time)+' of '+fmtTime(duration));
    $('watchTime').textContent=fmtTime(time)+' / '+fmtTime(duration);
    // The sections lane already knows them, when it has found any.
    const lane=$('sectionLane');
    $('watchSection').textContent=lane.hidden?'':lane.querySelector('.active')?.textContent??'';
    play.setAttribute('aria-label',audio.paused?'Play':'Pause');
    play.querySelector('path').setAttribute('d',audio.paused?PLAY:PAUSE);
  }
  function marks(){
    const lane=$('sectionLane');
    $('watchMarks').replaceChildren(...(lane.hidden?[]:[...lane.children].slice(1)).map(section=>{
      const tick=document.createElement('i');
      tick.style.left=section.style.left;
      return tick;
    }));
  }
  const due=createPacer();
  function follow(now){
    if(now===undefined || due(now)) paint();
    raf=on && !audio.paused?requestAnimationFrame(follow):0;
  }
  function wake(){
    if(!on) return;
    stage.classList.remove('idle');
    clearTimeout(timer);
    timer=setTimeout(function sleep(){
      // Not from under the pointer or the keyboard.
      if(seeking || bar.querySelector('#watchControls:hover,#watchExit:hover,:focus-visible'))
        timer=setTimeout(sleep,IDLE);
      else stage.classList.add('idle');
    },IDLE);
  }

  async function enter(){
    if(on) return;
    on=true;
    native=false;
    const mine=++opening;
    back=document.activeElement;
    scrolled=scrollers().map(el=>[el,el.scrollLeft,el.scrollTop]);
    document.body.classList.add('watch');
    for(const id of around) $(id).inert=true;
    bar.hidden=false;
    marks();
    cancelAnimationFrame(raf);
    follow();
    stage.focus({preventScroll:true});
    wake();
    try{
      const asked=(stage.requestFullscreen??stage.webkitRequestFullscreen)?.call(stage,{navigationUI:'hide'});
      if(!asked) return;             // not there, or an old one that only sends events
      await asked;
      // Left again while the browser was still deciding.
      if(!on) close();
      // Left within a frame, the events come too late to have seen it full.
      else if(fullscreen()===stage) native=true;
      else if(mine===opening) leave();
    }catch{/* refused: the page layout stands in */}
  }
  async function close(){
    if(!fullscreen()) return;
    try{ await (document.exitFullscreen??document.webkitExitFullscreen).call(document); }catch{}
  }
  function leave(){
    if(!on) return;
    on=false;
    const closed=close();
    clearTimeout(timer);
    cancelAnimationFrame(raf);
    seeking=false;
    bar.hidden=true;
    stage.classList.remove('idle');
    document.body.classList.remove('watch');
    for(const id of around) $(id).inert=false;
    const restore=()=>{ for(const [el,x,y] of scrolled){ el.scrollLeft=x; el.scrollTop=y; } };
    restore();
    const refocus=()=>{
      if(on || document.querySelector('dialog[open]')) return;
      if(back?.isConnected && back!==document.body) back.focus({preventScroll:true});
      else document.activeElement?.blur();
      restore();
    };
    refocus();
    // Again once the browser has put its own window back: until then the rest
    // of the page can't take focus.
    closed.then(()=>requestAnimationFrame(refocus));
  }

  // Seconds forward or back.
  function skip(by){
    if(!(audio.duration>0)) return;
    audio.currentTime=clamp(audio.currentTime+by,0,audio.duration);
    paint();
    wake();
  }

  for(const type of ['fullscreenchange','webkitfullscreenchange']) document.addEventListener(type,()=>{
    if(fullscreen()===stage) native=true;
    else if(native) leave();         // Esc or the browser's own exit
  });
  for(const type of ['pointermove','pointerdown','focusin']) stage.addEventListener(type,wake);
  document.addEventListener('keydown',wake);
  // A dialog that opens by itself needs the page back.
  const watcher=new MutationObserver(()=>{ if(document.querySelector('dialog[open]')) leave(); });
  for(const dialog of document.querySelectorAll('dialog')) watcher.observe(dialog,{attributeFilter:['open']});
  $('watchExit').onclick=leave;
  play.onclick=()=>{
    ensureAudioGraph(); graph.actx.resume();
    audio.paused?audio.play():audio.pause();
  };
  seek.oninput=()=>{
    seeking=true;
    if(audio.duration>0) audio.currentTime=seek.value/seek.max*audio.duration;
    paint();
  };
  seek.onchange=()=>{ seeking=false; wake(); };
  audio.addEventListener('play',()=>{ if(on){ cancelAnimationFrame(raf); follow(); } });
  for(const type of ['pause','seeked','timeupdate','loadedmetadata','emptied'])
    audio.addEventListener(type,()=>{ if(on) paint(); });
  new MutationObserver(()=>{ if(on){ marks(); paint(); } }).observe($('sectionLane'),{childList:true,attributeFilter:['hidden']});

  return {enter,leave,skip,get on(){ return on; }};
}
