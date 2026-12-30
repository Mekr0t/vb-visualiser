/*
  Every slider: the track filled up to the thumb, and for settings, reset by
  double-click or Delete to the value the app starts with.
*/
import {state} from '../core/state.js';
import {mark,fold} from '../edit/history.js';

// Read at import time, before saved preferences are applied over them.
const DEFAULTS={...state,offsetMs:0};

const KEYS={
  lyrOff:'offsetMs',lyrSize:'lyrSize',lyrPos:'lyrPos',lyrOutline:'lyrOutline',
  fxTrails:'fxTrails',fxZoom:'fxZoom',fxGlitch:'fxGlitch',fxVignette:'fxVignette',fxGrain:'fxGrain',
  sens:'sensV',bgDark:'bgDarkness',shakeInt:'shakeIntensity',focusSize:'focusSize',photoAmount:'photoAmount',
  ...Object.fromEntries(['bg','cover','vid'].flatMap(p=>['Zoom','X','Y'].map(k=>[p+k,p+k])))
};
const native=Object.getOwnPropertyDescriptor(HTMLInputElement.prototype,'value');

// A slider centred on zero fills from the middle.
function fill(input){
  const min=+input.min||0, max=input.max===''?100:+input.max;
  const at=v=>(v-min)/(max-min||1)*100;
  const to=at(+native.get.call(input)), from=min===-max?50:0;
  input.style.setProperty('--from',Math.min(from,to)+'%');
  input.style.setProperty('--to',Math.max(from,to)+'%');
}

function resettable(input,value){
  const label=input.closest('.slider-row')?.querySelector('.lbl span:last-child');
  const unit=input.id==='lyrOff'?(value/1000).toFixed(2)+' s':value+(/^(bg|cover|vid)[XY]$/.test(input.id)?'':'%');
  const reset=()=>{
    if(input.disabled || input.value===String(value)) return;
    input.value=value;
    for(const type of ['input','change']) input.dispatchEvent(new Event(type,{bubbles:true}));
  };
  // The two clicks move the thumb before the reset. It all undoes as one.
  let since=null, last=-1e9;
  for(const el of [input,label]){
    if(!el) continue;
    el.title='Double-click to reset to '+unit;
    el.addEventListener('pointerdown',()=>{
      if(performance.now()-last>600) since=mark();
      last=performance.now();
    });
    el.addEventListener('dblclick',()=>{ reset(); fold(since); });
  }
  input.title+=' (or press Delete)';
  input.addEventListener('keydown',e=>{
    if(e.key!=='Delete' && e.key!=='Backspace') return;
    e.preventDefault();
    const before=mark();
    reset();
    fold(before);
  });
}

export function initSliders(){
  for(const input of document.querySelectorAll('input[type=range]')){
    // Code sets `value` without an event: undo, restore, playback.
    Object.defineProperty(input,'value',{configurable:true,
      get(){ return native.get.call(this); },
      set(v){ native.set.call(this,v); fill(this); }});
    input.addEventListener('input',()=>fill(input));
    new MutationObserver(()=>fill(input)).observe(input,{attributeFilter:['min','max']});
    fill(input);
    if(Object.hasOwn(KEYS,input.id)) resettable(input,DEFAULTS[KEYS[input.id]]);
  }
}
