/*
  Smart Create: three edits of the song, playing side by side, to choose from.
  While the dialog is open its own frame loop stands in for the stage's.
*/
import {$,fmtTime} from '../core/utils.js';
import {audio,setStatus} from '../audio/audio.js';
import {state} from '../core/state.js';
import {THEMES,reduceMotion} from '../core/config.js';
import {clock} from '../core/clock.js';
import {isExporting} from '../export/recorder.js';
import {renderDraft} from '../render/preview.js';
import {fontsFor} from './hover.js';
import {dialogPlayer} from './player.js';
import {onLyricsChange} from '../lyrics/lyrics.js';
import {prepareDirector} from '../audio/director.js';
import {prepareStructure} from '../audio/structure.js';
import {propose} from '../edit/arrange.js';
import {songLines} from './sections.js';
import {photoBrief} from './focus.js';
import {photoDirected} from '../render/photo-cuts.js';
import {prepareTake} from '../edit/prepare.js';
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
  const dialog=$('ideasDialog'), grid=$('ideasGrid'), back=$('ideasBack');
  const visible=new Set();
  let shown=null, round=0, version=0, ticket=0, timer=0;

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
    // The camera's path as well, or the pictures would stand still at first.
    await prepareTake();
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
    player.chips();
    $('ideasRound').textContent='Set '+(round+1);
    if(!round && document.activeElement===back) $('ideasMore').focus();
    back.disabled=!round;
  }

  const player=dialogPlayer({dialog,play:'ideasPlay',seek:'ideasSeek',time:'ideasTime',row:'ideasSections',
    sections:()=>shown.structure.sections,
    highlight:()=>shown.list[0].highlight,
    render(){
      const camera=director();
      for(const i of visible) renderDraft(cards[i].canvas,{...shown.list[i],director:camera});
    },
    watched:()=>[shown.list,director(),...cards.map((_,i)=>visible.has(i))],
    synced:share=>grid.style.setProperty('--at',share*100+'%'),
    close:()=>close()});
  const {sync,stills}=player;
  // Pictures scrolled out of sight are not rendered.
  const observer=new IntersectionObserver(entries=>{
    for(const {target,isIntersecting} of entries){
      const i=cards.findIndex(c=>c.canvas===target);
      isIntersecting?visible.add(i):visible.delete(i);
    }
    stills();
  },{root:grid});

  function show(data){
    shown=data;
    player.begin();
    for(const {canvas} of cards) fitCanvas(canvas,state.format,360);
    dialog.showModal();
    grid.scrollLeft=0;
    paint();
    player.run();
    for(const {canvas} of cards) observer.observe(canvas);
  }
  function leave(){
    clearTimeout(timer);
    ticket++;
    observer.disconnect();
    visible.clear();
    player.end();
    shown=null;
  }
  // The close event comes a frame late, so the buttons don't wait for it.
  // Escape has only the event.
  const close=()=>{ dialog.close(); leave(); };
  dialog.addEventListener('close',()=>{ if(!dialog.open) leave(); });
  function choose(i){
    const {file,list}=shown;
    player.applied();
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

  audio.addEventListener('loadedmetadata',()=>{ round=0; });
  return {open};
}
