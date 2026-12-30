/*
  What every gallery preview shares: one animator, stills drawn lazily, and
  the fonts they need.

  Only one preview in the app moves at a time. Stills are drawn when they come
  into view, one per idle slice, so opening a panel never means a burst of
  full renders in one frame.
*/
import {LYRIC_FONTS,reduceMotion} from '../core/config.js';
import {clock} from '../core/clock.js';
import {isExporting} from '../export/recorder.js';
import {sampleDisplay} from '../render/preview.js';
import {idle} from '../core/utils.js';

const INTENT=80, FRAME=1000/30, FONT_WAIT=1500;

// A dialog stands in the way of everything but what is inside it.
export const busy=host=>clock.offline || isExporting() || document.hidden ||
  [...document.querySelectorAll('dialog[open],.modal-overlay:not([hidden])')].some(el=>!el.contains(host??null));

/* ---------------- the one animation ---------------- */

let current=null, waiting=null, timer=0, raf=0;

// Without a host, whatever is running or about to.
export function stopPreview(host){
  if(!host || host===waiting){ clearTimeout(timer); waiting=null; }
  if(!current || (host && current.host!==host)) return;
  cancelAnimationFrame(raf);
  const done=current;
  current=null;
  delete done.host.dataset.animating;
  done.hide?.();
}

function start(host,preview){
  stopPreview();
  if(busy(host) || !host.getClientRects().length) return;
  const running=current={host,...preview};
  running.show?.();
  running.frame(0);
  if(!reduceMotion) host.dataset.animating='';
  const from=performance.now();
  let last=from;
  const loop=now=>{
    if(current!==running) return;
    if(busy(host) || !host.isConnected || !host.getClientRects().length) return stopPreview();
    raf=requestAnimationFrame(loop);
    if(reduceMotion || now-last<FRAME-4) return;
    last=now;
    running.frame(Math.max(0,now-from)/1000);
  };
  raf=requestAnimationFrame(loop);
}

/* `frame(t)` draws the preview t seconds in, `hide()` puts the still back.
   A mouse has to rest on `host` for a moment, keyboard focus starts at once,
   and touch only ever selects. */
export function hoverable(host,preview){
  const wait=delay=>{
    clearTimeout(timer);
    waiting=host;
    timer=setTimeout(()=>{ waiting=null; start(host,preview); },delay);
  };
  host.addEventListener('pointerenter',e=>{ if(e.pointerType!=='touch') wait(INTENT); });
  host.addEventListener('pointerleave',e=>{ if(e.pointerType!=='touch') stopPreview(host); });
  host.addEventListener('focusin',e=>{ if(e.target.matches(':focus-visible')) wait(0); });
  host.addEventListener('focusout',e=>{ if(!host.contains(e.relatedTarget)) stopPreview(host); });
  // With reduced motion nothing ticks, so an edit has to redraw the still.
  if(reduceMotion) host.addEventListener('input',()=>{ if(current?.host===host) current.frame(0); });
}
document.addEventListener('visibilitychange',()=>{ if(document.hidden) stopPreview(); });

/* ---------------- fonts ---------------- */

const fonts=new Map();
// Never hangs: a face that doesn't arrive is drawn in the fallback one, and
// redrawn by the loadingdone listener below if it turns up later.
export function fontsFor(style){
  const face=LYRIC_FONTS[style.lyrFont]??LYRIC_FONTS.grotesk;
  const {prev,active,next}=sampleDisplay();
  const text=(prev+active+next).toUpperCase()+prev+active+next;
  const wanted=[`${face.active} 54px ${face.stack}`,`${face.ghost} 34px ${face.stack}`,
    '500 34px "Space Grotesk"','700 54px "Space Grotesk"'];
  if(style.lyrAnim==='editorial') wanted.push('400 360px "Anton"');
  return Promise.all(wanted.map(font=>{
    const key=font+text;
    if(!fonts.has(key)) fonts.set(key,Promise.race([
      document.fonts.load(font,text).catch(()=>{}),
      new Promise(resolve=>setTimeout(resolve,FONT_WAIT))
    ]));
    return fonts.get(key);
  }));
}

/* ---------------- stills ---------------- */

const stills=new Map(), queue=new Set();
let pumping=false;
function enqueue(canvas){
  queue.add(canvas);
  if(pumping) return;
  pumping=true;
  idle(pump);
}
async function pump(){
  const canvas=queue.values().next().value;
  queue.delete(canvas);
  const still=stills.get(canvas);
  try{
    if(still?.visible && still.dirty){
      await fontsFor(still.style());
      // Scrolled away, removed, or being animated in the meantime.
      if(still.visible && stills.has(canvas) && !canvas.closest('[data-animating]')){
        still.draw();
        // Refused because an export has the renderer: try again later.
        if(still.dirty) setTimeout(()=>enqueue(canvas),1000);
      }
    }
  }catch(error){
    still.dirty=false;
    console.warn('Preview',error);
  }finally{
    if(queue.size) idle(pump);
    else pumping=false;
  }
}
const seen=new IntersectionObserver(entries=>{
  for(const entry of entries){
    const still=stills.get(entry.target);
    if(!still) continue;
    still.visible=entry.isIntersecting;
    if(still.visible && still.dirty) enqueue(entry.target);
  }
});

/* `style()` says which fonts to wait for. `render()` draws the still and
   returns false if it couldn't. */
export function lazyStill(canvas,style,render){
  const still={
    style, visible:false, dirty:true,
    draw(){ still.dirty=render()===false; },
    refresh(){
      still.dirty=true;
      if(still.visible) enqueue(canvas);
    },
    drop(){ seen.unobserve(canvas); stills.delete(canvas); queue.delete(canvas); }
  };
  stills.set(canvas,still);
  seen.observe(canvas);
  return still;
}
export function refreshStills(){
  for(const still of stills.values()) still.refresh();
}
document.fonts.addEventListener('loadingdone',refreshStills);
