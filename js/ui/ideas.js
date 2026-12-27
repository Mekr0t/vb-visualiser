/*
  Smart Create: three edits of the song, playing side by side, to choose from.
  While the dialog is open its own frame loop stands in for the stage's.
*/
import {$,fmtTime} from '../core/utils.js';
import {audio,ensureAudioGraph,graph,setStatus} from '../audio/audio.js';
import {state} from '../core/state.js';
import {THEMES,reduceMotion} from '../core/config.js';
import {clock} from '../core/clock.js';
import {isExporting} from '../export/recorder.js';
import {startRenderLoop,stopRenderLoop} from '../render/render.js';
import {renderDraft,tickLive} from '../render/preview.js';
import {fontsFor,stopPreview} from './hover.js';
import {createGate} from '../core/pace.js';
import {onLyricsChange} from '../lyrics/lyrics.js';
import {prepareDirector} from '../audio/director.js';
import {prepareStructure} from '../audio/structure.js';
import {propose} from '../edit/arrange.js';
import {songLines} from './sections.js';
import {photoBrief} from './focus.js';
import {photoDirected} from '../render/photo-cuts.js';
import {prepareRoute} from '../edit/route.js';
import {fitCanvas} from '../core/format.js';

// How often a look repeats shows in the scene strip.
const SHADES=[1,.62,.4,.8,.25];

function element(tag,props={},...children){
  const el=Object.assign(document.createElement(tag),props);
  el.append(...children);
  return el;
}

// `ready()`: the track can be edited. `apply(file,proposal,director)` takes one.
export function initIdeas({ready,apply}){
  const dialog=$('ideasDialog'), grid=$('ideasGrid'), row=$('ideasSections');
  const seek=$('ideasSeek'), play=$('ideasPlay'), back=$('ideasBack');
  const visible=new Set();
  let shown=null, memo=null, round=0, version=0, ticket=0, timer=0, settle=0;
  let raf=0, gate, wasRunning=false, seeking=false, marked=-1;

  const cards=[0,1,2].map(i=>{
    const canvas=element('canvas',{width:360,height:640});
    canvas.setAttribute('role','img');
    const name=element('h3',{id:'ideaName'+i}), tagline=element('p');
    const strip=element('div',{className:'ideaStrip'});
    strip.setAttribute('role','img');
    const use=element('button',{type:'button',className:'ideaUse',textContent:'Use this'});
    use.onclick=()=>choose(i);
    const el=element('article',{className:'idea'},canvas,name,tagline,strip,use);
    el.setAttribute('aria-labelledby',name.id);
    grid.append(el);
    return {canvas,name,tagline,strip,use};
  });

  const refused=()=>isExporting() || clock.offline;
  // The photo has a camera of its own: a second one on top would be too much.
  const director=()=>!reduceMotion && !state.safe && !photoDirected();
  const fonts=list=>Promise.all(list.flatMap(p=>[p.base,...p.cuts]).map(s=>fontsFor(s.style)));
  const make=data=>propose({plan:{...data.plan,duration:audio.duration},
    structure:data.structure,lines:data.lines,round,photo:photoBrief()});

  // Analyses the track and proposes from the lyrics loaded by then. Null when
  // another track took over.
  async function build(file){
    const plan=await prepareDirector(file);
    await prepareStructure(file);
    // The camera's path, or the pictures would stand still at first.
    if(photoDirected() && !state.photoPath) await prepareRoute(file);
    for(;;){
      const seen=version, lines=songLines();
      const structure=await prepareStructure(file,lines);
      if(file!==state.audioFile) return null;
      const data={file,plan,structure,lines};
      data.list=make(data);
      await fonts(data.list);
      // Lyrics that arrived in the meantime count too.
      if(seen===version) return data;
    }
  }

  function paint(){
    const {list,structure}=shown, duration=audio.duration;
    list.forEach((idea,i)=>{
      const card=cards[i], scenes=[{time:0,...idea.base},...idea.cuts];
      const names=[...new Set(scenes.map(s=>s.name))];
      card.name.textContent=idea.name;
      card.tagline.textContent=idea.tagline;
      card.canvas.setAttribute('aria-label','Preview of '+idea.name);
      card.use.setAttribute('aria-label','Use this: '+idea.name);
      card.strip.setAttribute('aria-label',(scenes.length===1?'1 scene':scenes.length+' scenes')+': '+names.join(', '));
      card.strip.replaceChildren(...scenes.map((scene,k)=>{
        const block=element('span',{title:scene.name+' · '+fmtTime(scene.time)});
        block.style.flexGrow=(scenes[k+1]?.time??duration)-scene.time;
        block.style.background=THEMES[scene.style.theme].accents[0];
        block.style.opacity=SHADES[names.indexOf(scene.name)%SHADES.length];
        return block;
      }),element('i'));
    });
    const at=[...row.children].indexOf(document.activeElement);
    row.replaceChildren(...structure.sections.map(s=>{
      const chip=element('button',{type:'button',textContent:s.label,title:s.label+' · '+fmtTime(s.start)});
      chip.onclick=()=>{ audio.currentTime=s.start; };
      return chip;
    }));
    row.children[Math.min(at,row.children.length-1)]?.focus({preventScroll:true});
    marked=-1;
    $('ideasRound').textContent='Set '+(round+1);
    if(!round && document.activeElement===back) $('ideasMore').focus();
    back.disabled=!round;
  }

  function sync(){
    const time=audio.currentTime, duration=audio.duration||0;
    if(!seeking && duration) seek.value=time/duration*seek.max;
    seek.setAttribute('aria-valuetext',fmtTime(time));
    $('ideasTime').textContent=fmtTime(time)+' / '+fmtTime(duration);
    const label=audio.paused?'Play':'Pause';
    if(play.textContent!==label) play.textContent=label;
    grid.style.setProperty('--at',(duration?time/duration*100:0)+'%');
    const now=shown.structure.sections.findLastIndex(s=>s.start<=time+.05);
    if(now===marked) return;
    marked=now;
    [...row.children].forEach((chip,i)=>chip.toggleAttribute('aria-current',i===now));
    const chip=row.children[now];
    if(chip) row.scrollLeft=chip.offsetLeft-(row.clientWidth-chip.offsetWidth)/2;
  }
  function render(now){
    if(clock.offline) return;
    tickLive(now);
    const camera=director();
    for(const i of visible) renderDraft(cards[i].canvas,{...shown.list[i],director:camera});
  }
  function frame(now){
    raf=requestAnimationFrame(frame);
    if(!gate(now,shown.list,director(),...cards.map((_,i)=>visible.has(i)))) return;
    render(now);
    sync();
  }
  // With reduced motion there is no loop. A second still lets a line settle.
  function stills(){
    if(!reduceMotion || !dialog.open) return;
    render(performance.now());
    clearTimeout(settle);
    settle=setTimeout(()=>{ if(dialog.open) render(performance.now()); },450);
  }
  // Pictures scrolled out of sight are not rendered.
  const observer=new IntersectionObserver(entries=>{
    for(const {target,isIntersecting} of entries){
      const i=cards.findIndex(c=>c.canvas===target);
      isIntersecting?visible.add(i):visible.delete(i);
    }
    stills();
  },{root:grid});

  const start=()=>audio.play().catch(()=>{});
  function show(data){
    shown=data;
    memo={time:audio.currentTime,paused:audio.paused,ended:audio.ended};
    stopPreview();
    for(const {canvas} of cards) fitCanvas(canvas,state.format,360);
    dialog.showModal();
    grid.scrollLeft=0;
    paint();
    // Not the close button: Space is for playing here.
    play.focus({preventScroll:true});
    wasRunning=stopRenderLoop();
    gate=createGate();
    for(const {canvas} of cards) observer.observe(canvas);
    ensureAudioGraph(); graph.actx.resume();
    audio.currentTime=data.list[0].highlight;
    start();
    sync();
    if(!reduceMotion) raf=requestAnimationFrame(frame);
  }
  function leave(){
    cancelAnimationFrame(raf);
    clearTimeout(timer);
    clearTimeout(settle);
    ticket++;
    observer.disconnect();
    visible.clear();
    if(wasRunning) startRenderLoop();
    wasRunning=seeking=false;
    // The playhead goes back to where it was, playing or not.
    if(memo){
      audio.currentTime=memo.time;
      memo.paused?audio.pause():start();
    }
    memo=shown=null;
  }
  // The close event comes a frame late, so the buttons don't wait for it.
  // Escape has only the event.
  const close=()=>{ dialog.close(); leave(); };
  dialog.addEventListener('close',()=>{ if(!dialog.open) leave(); });
  function choose(i){
    const {file,list}=shown;
    if(memo.ended) memo={time:0,paused:true};
    apply(file,list[i],director());
    close();
  }

  async function open(){
    const file=state.audioFile, button=$('smartCreate');
    if(!file || !ready() || audio.error || dialog.open || button.disabled) return;
    if(refused()) return setStatus('Finish recording before creating an edit.',true);
    const typed=button.matches(':focus-visible');
    button.disabled=true;
    $('smartLabel').textContent='Analysing…';
    try{
      const data=await build(file);
      if(!data || file!==state.audioFile || audio.error || !ready() || refused()) return;
      // Never on top of something opened while it was thinking.
      if(document.querySelector('dialog[open],.modal-overlay:not([hidden])')) return;
      show(data);
    }catch(error){
      if(file===state.audioFile) setStatus('Could not create an edit. Check the audio or choose a style manually.',true);
      console.warn('Smart Create',error);
    }finally{
      button.disabled=false;
      $('smartLabel').textContent='Smart Create';
      if(typed && !dialog.open && document.activeElement===document.body) button.focus();
    }
  }

  function turn(by){
    round=Math.max(0,round+by);
    shown.list=make(shown);
    paint();
    sync();
    stills();
    fonts(shown.list).then(stills);
  }
  $('ideasMore').onclick=()=>turn(1);
  back.onclick=()=>turn(-1);
  $('closeIdeas').onclick=close;

  // Late lyrics (LRCLIB) redo the same round, leaving the playhead alone.
  function changed(){
    version++;
    if(!dialog.open) return;
    clearTimeout(timer);
    timer=setTimeout(async()=>{
      const mine=++ticket;
      try{
        const data=await build(shown.file);
        if(!data || mine!==ticket || !dialog.open) return;
        // The round may have turned while this was being built.
        data.list=make(data);
        shown=data;
        paint();
        sync();
        stills();
      }catch(error){ console.warn('Smart Create',error); }
    },300);
  }
  onLyricsChange(changed);
  $('tLyrics').addEventListener('change',changed);

  const toggle=()=>{
    ensureAudioGraph(); graph.actx.resume();
    audio.paused?start():audio.pause();
  };
  play.onclick=toggle;
  const jump=()=>{ if(audio.duration>0) audio.currentTime=seek.value/seek.max*audio.duration; };
  seek.oninput=()=>{ seeking=true; jump(); };
  seek.onchange=()=>{ jump(); seeking=false; };
  dialog.addEventListener('keydown',e=>{
    if(e.code!=='Space' || e.target.closest('button')) return;
    e.preventDefault();
    toggle();
  });
  for(const event of ['timeupdate','play','pause','seeked'])
    audio.addEventListener(event,()=>{ if(dialog.open && shown) sync(); });
  audio.addEventListener('seeked',stills);
  audio.addEventListener('ended',()=>{
    if(!dialog.open) return;
    audio.currentTime=shown.list[0].highlight;
    start();
  });
  // Another track, or none: nothing here is about it.
  for(const event of ['emptied','error']) audio.addEventListener(event,()=>{
    memo=null;
    if(dialog.open) close();
  });
  audio.addEventListener('loadedmetadata',()=>{ round=0; });
  return {open};
}
