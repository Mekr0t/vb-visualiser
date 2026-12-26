/*
  Two designs side by side at the same moment. While the dialog is open its own
  frame loop stands in for the stage's.
*/
import {$,fmtTime} from '../core/utils.js';
import {audio,ensureAudioGraph,graph,setStatus} from '../audio/audio.js';
import {state} from '../core/state.js';
import {looks} from '../edit/looks.js';
import {library,getStyle} from '../edit/library.js';
import {renderScene,renderLive,tickLive} from '../render/preview.js';
import {startRenderLoop,stopRenderLoop} from '../render/render.js';
import {reduceMotion} from '../core/config.js';
import {isRecording} from '../export/recorder.js';
import {clock} from '../core/clock.js';
import {fontsFor,stopPreview} from './hover.js';
import {createGate} from '../core/pace.js';
import {fitCanvas} from '../core/format.js';

// `current()` is the style on screen, `scene()` the cut at the playhead,
// `apply(id)` what picking a card does.
export function initCompare({current,scene,apply}){
  const dialog=$('compareDialog'), seek=$('compareSeek'), play=$('comparePlay');
  const sides=['A','B'].map(letter=>({
    select:$('compare'+letter), canvas:$('canvas'+letter), use:$('use'+letter), style:null
  }));
  let frozen, gate, raf=0, wasRunning=false, seeking=false, started=0, last=0;

  function fill(select,value){
    const group=(label,entries)=>{
      if(!entries.length) return;
      const el=document.createElement('optgroup');
      el.label=label;
      for(const [id,name] of entries) el.append(new Option(name,id));
      select.append(el);
    };
    const named=id=>[id,library.presets.find(p=>p.id===id)?.name??id.slice(id.indexOf(':')+1)];
    select.replaceChildren(new Option('Current look','current'));
    group('My presets',library.presets.map(p=>[p.id,p.name]));
    group('Favorites',library.favorites.map(named));
    group('All styles',looks.map(look=>named('builtin:'+look[0])));
    select.value=value;
  }
  function choose(side){
    const value=side.select.value;
    side.style=value==='current'?frozen:getStyle(value);
    fontsFor(side.style);
    last=0;
  }
  function paint(){
    const cut=scene();
    const target=cut?'the current scene ('+cut.name+')':'the base style';
    const hint='Use replaces '+target+'.';
    if($('compareHint').textContent===hint) return;
    $('compareHint').textContent=hint;
    for(const {use} of sides) use.title='Apply to '+target;
  }

  function frame(now){
    raf=requestAnimationFrame(frame);
    if(state.hasTrack){
      if(!gate(now,...sides.map(s=>s.style))) return;
      tickLive(now);
      for(const side of sides) renderLive(side.canvas,side.style);
      const length=Number.isFinite(audio.duration)?audio.duration:0;
      if(!seeking && length) seek.value=audio.currentTime/length*seek.max;
      $('compareTime').textContent=fmtTime(audio.currentTime)+' / '+fmtTime(length);
      const label=audio.paused?'Play':'Pause';
      if(play.textContent!==label) play.textContent=label;
      paint();
    }else if(!last || (!reduceMotion && now-last>=29)){
      last=now;
      const time=reduceMotion?0:Math.max(0,now-started)/1000;
      for(const side of sides) renderScene(side.canvas,side.style,{time});
    }
  }

  function open(){
    if(isRecording() || clock.offline) return setStatus('Finish recording before comparing styles.',true);
    stopPreview();
    frozen=current();
    // Something other than what A shows: a favourite, or else another built-in.
    const cut=scene();
    const same=id=>JSON.stringify({...frozen,...getStyle(id)})===JSON.stringify(frozen);
    const second=library.favorites.find(id=>!same(id))
      ?? 'builtin:'+looks.find(look=>look[0]!==cut?.name && !same('builtin:'+look[0]))[0];
    fill(sides[0].select,'current');
    fill(sides[1].select,second);
    sides.forEach(choose);
    for(const {canvas} of sides) fitCanvas(canvas,state.format,540);
    $('compareTransport').hidden=!state.hasTrack;
    $('compareHint').textContent='';
    paint();
    dialog.showModal();
    // Not the close button, the first one: Space is for playing here.
    if(state.hasTrack) play.focus();
    wasRunning=stopRenderLoop();
    gate=createGate();
    started=performance.now();
    last=0;
    raf=requestAnimationFrame(frame);
  }
  // Every way out of a dialog ends here: buttons, Escape and script.
  dialog.addEventListener('close',()=>{
    cancelAnimationFrame(raf);
    if(wasRunning) startRenderLoop();
    wasRunning=false;
  });

  $('compareBtn').onclick=open;
  $('closeCompare').onclick=()=>dialog.close();
  for(const side of sides){
    side.select.onchange=()=>choose(side);
    side.use.onclick=()=>{
      const value=side.select.value;
      dialog.close();
      if(value!=='current') apply(value);
    };
  }
  $('compareSwap').onclick=()=>{
    const [a,b]=sides.map(s=>s.select.value);
    sides[0].select.value=b;
    sides[1].select.value=a;
    sides.forEach(choose);
  };
  const toggle=()=>{
    ensureAudioGraph(); graph.actx.resume();
    audio.paused?audio.play():audio.pause();
  };
  play.onclick=toggle;
  const jump=()=>{ if(audio.duration>0) audio.currentTime=seek.value/seek.max*audio.duration; };
  seek.oninput=()=>{ seeking=true; jump(); };
  seek.onchange=()=>{ jump(); seeking=false; };
  dialog.addEventListener('keydown',e=>{
    if(e.code!=='Space' || !state.hasTrack || e.target.closest('button,select')) return;
    e.preventDefault();
    toggle();
  });
}
