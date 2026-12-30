/*
  What a dialog with live previews of an edit has in common, Smart Create's and
  the templates': its own frame loop in place of the stage's, play and seek, the
  song's sections, and giving back the playhead as it was.
*/
import {$,fmtTime} from '../core/utils.js';
import {audio,ensureAudioGraph,graph} from '../audio/audio.js';
import {reduceMotion} from '../core/config.js';
import {clock} from '../core/clock.js';
import {startRenderLoop,stopRenderLoop} from '../render/render.js';
import {tickLive} from '../render/preview.js';
import {stopPreview} from './hover.js';
import {createGate} from '../core/pace.js';

/* `play`, `seek`, `time`, `row`: the ids of its controls. `sections()` are the
   song's, `highlight()` where listening starts, `render()` draws the previews,
   `watched()` is what that reads besides what the stage does, see createGate().
   `synced(share)` is told how far the song is, 0..1. `close()` closes it. */
export function dialogPlayer({dialog,sections,highlight,render,watched,synced,close,...ids}){
  const play=$(ids.play), seek=$(ids.seek), time=$(ids.time), row=$(ids.row);
  let memo=null, raf=0, gate, wasRunning=false, seeking=false, marked=-1, settle=0, on=false;

  const start=()=>audio.play().catch(()=>{});
  const resume=()=>{ ensureAudioGraph(); graph.actx.resume(); };
  function draw(now){
    if(clock.offline) return;
    tickLive(now);
    render();
  }
  function sync(){
    const at=audio.currentTime, duration=audio.duration||0;
    if(!seeking && duration) seek.value=at/duration*seek.max;
    seek.setAttribute('aria-valuetext',fmtTime(at));
    time.textContent=fmtTime(at)+' / '+fmtTime(duration);
    const label=audio.paused?'Play':'Pause';
    if(play.textContent!==label) play.textContent=label;
    synced?.(duration?at/duration:0);
    const now=sections().findLastIndex(s=>s.start<=at+.05);
    if(now===marked) return;
    marked=now;
    [...row.children].forEach((chip,i)=>chip.toggleAttribute('aria-current',i===now));
    const chip=row.children[now];
    if(chip) row.scrollLeft=chip.offsetLeft-(row.clientWidth-chip.offsetWidth)/2;
  }
  function frame(now){
    raf=requestAnimationFrame(frame);
    if(!gate(now,...watched())) return;
    draw(now);
    sync();
  }
  // With reduced motion there is no loop. A second still lets a line settle.
  function stills(){
    if(!reduceMotion || !dialog.open) return;
    draw(performance.now());
    clearTimeout(settle);
    settle=setTimeout(()=>{ if(dialog.open) draw(performance.now()); },450);
  }

  // A chip for each section. The one with the focus keeps it.
  function chips(){
    const at=[...row.children].indexOf(document.activeElement);
    row.replaceChildren(...sections().map(s=>{
      const chip=Object.assign(document.createElement('button'),
        {type:'button',textContent:s.label,title:s.label+' · '+fmtTime(s.start)});
      chip.onclick=()=>{ audio.currentTime=s.start; };
      return chip;
    }));
    row.children[Math.min(at,row.children.length-1)]?.focus({preventScroll:true});
    marked=-1;
  }

  // Before the dialog opens: what to give back when it closes.
  function begin(){
    memo={time:audio.currentTime,paused:audio.paused,ended:audio.ended};
    stopPreview();
  }
  // Once it is open.
  function run(){
    on=true;
    // Not the close button: Space is for playing here.
    play.focus({preventScroll:true});
    wasRunning=stopRenderLoop();
    gate=createGate();
    resume();
    audio.currentTime=highlight();
    start();
    sync();
    if(!reduceMotion) raf=requestAnimationFrame(frame);
  }
  function end(){
    cancelAnimationFrame(raf);
    clearTimeout(settle);
    on=false;
    if(wasRunning) startRenderLoop();
    wasRunning=seeking=false;
    // The playhead goes back to where it was, playing or not.
    if(memo){
      audio.currentTime=memo.time;
      memo.paused?audio.pause():start();
    }
    memo=null;
  }
  // An edit is taken: a song that had ended goes back to its beginning.
  function applied(){
    if(memo?.ended) memo={time:0,paused:true};
  }

  const toggle=()=>{
    resume();
    audio.paused?start():audio.pause();
  };
  play.onclick=toggle;
  const jump=()=>{ if(audio.duration>0) audio.currentTime=seek.value/seek.max*audio.duration; };
  seek.oninput=()=>{ seeking=true; jump(); };
  seek.onchange=()=>{ jump(); seeking=false; };
  dialog.addEventListener('keydown',e=>{
    if(e.code!=='Space' || e.target.closest('button,input[type=checkbox]')) return;
    e.preventDefault();
    toggle();
  });
  for(const event of ['timeupdate','play','pause','seeked'])
    audio.addEventListener(event,()=>{ if(dialog.open && on) sync(); });
  audio.addEventListener('seeked',stills);
  audio.addEventListener('ended',()=>{
    if(!dialog.open || !on) return;
    audio.currentTime=highlight();
    start();
  });
  // Another track, or none: nothing here is about it.
  for(const event of ['emptied','error']) audio.addEventListener(event,()=>{
    memo=null;
    if(dialog.open) close();
  });
  return {begin,run,end,applied,chips,sync,stills};
}
