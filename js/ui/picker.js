/*
  Templates: the three that are chosen by name (CINEMATIC), tried on the song one
  at a time and applied as one step. What is shown is a draft kept here: nothing
  of the project changes before Apply. It is built again when what it goes by
  changes, see signature().
*/
import {$} from '../core/utils.js';
import {audio,setStatus} from '../audio/audio.js';
import {state} from '../core/state.js';
import {reduceMotion} from '../core/config.js';
import {clock} from '../core/clock.js';
import {isExporting} from '../export/recorder.js';
import {renderDraft,renderScene,draftStyle,sampleDisplay} from '../render/preview.js';
import {composeBg,closeBg,lendLayers} from '../render/assets.js';
import {buildPath} from '../render/camera.js';
import {fontsFor,hoverable,lazyStill,stopPreview} from './hover.js';
import {dialogPlayer} from './player.js';
import {lyr,lyricsRevision} from '../lyrics/lyrics.js';
import {prepareDirector} from '../audio/director.js';
import {prepareStructure} from '../audio/structure.js';
import {prepareSong,buildProposal} from '../edit/arrange.js';
import {CINEMATIC,getTemplate,templateNeeds} from '../edit/templates.js';
import {captureCurrentStyle,trackCuts} from '../edit/looks.js';
import {songLines} from './sections.js';
import {photoBrief,photoSituation} from './focus.js';
import {prepareTake} from '../edit/prepare.js';
import {fitCanvas,placeKey,shadeKey} from '../core/format.js';

// Why there is no visualiser beside a photo, see strictGuest() in arrange.js.
const ALONE={
  unmarked:'No visualiser here until a focus point says what has to stay clear.',
  subject:'No visualiser here: each of this template’s would cover the focus point.',
  lyrics:'No visualiser here: those that leave the focus point clear would be behind the words.'
};

function element(tag,props={},...children){
  const el=Object.assign(document.createElement(tag),props);
  el.append(...children);
  return el;
}

// The lyrics as the song is analysed with them, and whether that is still so.
const lyricsNow=()=>[lyricsRevision(),lyr.offsetMs,state.lyrics].join();
const refused=()=>isExporting() || clock.offline;
// Everything a draft is made from, and what is said about applying it.
const signature=()=>JSON.stringify([lyricsNow(),state.format,state.customBgImage?.src,state.customBg,
  state.videoBg,state.videoShown,state.photoMode,!!state.photoPath,state.focus,state.focusSize,
  state.textVertical,state.textWide,state.shadeVertical,state.shadeWide,
  state.bgFit,state.bgZoom,state.bgX,state.bgY,state.safe,state.typeSource,state.customAccents,
  state.customBgColor,trackCuts(state.audioFile).length,refused()]);

/* `ready()`: the track can be edited. `apply(file,{idea,mode,director,places,path})`
   takes the draft shown, see applyIdea(). `mark()` leads to the focus point. */
export function initPicker({ready,apply,mark}){
  const dialog=$('templatesDialog'), canvas=$('tplCanvas'), list=$('tplCards');
  const back=$('tplBack'), use=$('tplApply'), calm=$('tplCalmBox'), formats=[...$('tplFormat').children];
  // `data` is the song as analysed, `drafts` one for each card and `shown` the one in the preview.
  let data=null, drafts=[], at=0, round=0, format='vertical', shown=null;
  let project='', seen='', said='', ticket=0, pending=false, failed=false, timer=0, composed=null, lent=null;

  const cards=CINEMATIC.map((id,i)=>{
    const picture=element('canvas',{width:120,height:213});
    picture.setAttribute('aria-hidden','true');
    const name=element('span',{className:'tplName'}), tagline=element('span',{className:'tplLine'});
    const need=element('span',{className:'tplNeed'});
    name.id='tplName-'+id; tagline.id='tplLine-'+id; need.id='tplNeed-'+id;
    const button=element('button',{type:'button',className:'tplCard'},
      element('span',{className:'tplStill'},picture),element('span',{className:'tplText'},name,tagline,need));
    button.dataset.template=id;
    button.setAttribute('role','radio');
    button.setAttribute('aria-labelledby',name.id);
    button.setAttribute('aria-describedby',tagline.id+' '+need.id);
    button.onclick=()=>select(i);
    list.append(button);
    // The small picture: the look of its chorus on a made-up song, over the photo if it has one.
    const style=()=>{
      const d=drafts[i];
      if(!d?.idea) return captureCurrentStyle();
      const {mode}=d.needs, {darkness}=d.idea;
      return {...draftStyle(d.idea,d.idea.highlight+5),photoMode:mode,customBg:mode!=='off',
        ...(darkness!==undefined && {bgDarkness:darkness})};
    };
    const draw=time=>{
      if(!drafts[i]) return true;
      picture.parentElement.classList.toggle('empty',!drafts[i].idea);
      if(!drafts[i].idea) return true;
      return renderScene(picture,style(),{time,format,disp:state.lyrics?sampleDisplay(time):null});
    };
    const still=lazyStill(picture,style,()=>draw(0));
    hoverable(button,{frame:draw,hide:()=>still.draw()});
    return {button,picture,name,tagline,need,still};
  });

  const director=mode=>mode==='off' && !reduceMotion && !state.safe;
  const fonts=()=>Promise.all(drafts.flatMap(d=>d.idea?[d.idea.base,...d.idea.cuts]:[]).map(s=>fontsFor(s.style)));

  // Analyses the track, once for its lyrics. Null when another track took over.
  async function prepare(file){
    if(data?.file===file && data.lyrics===lyricsNow()) return data;
    const plan=await prepareDirector(file);
    await prepareStructure(file);
    await prepareTake();
    for(;;){
      const lyrics=lyricsNow(), lines=songLines();
      const structure=await prepareStructure(file,lines);
      if(file!==state.audioFile) return null;
      // Lyrics that arrived in the meantime count too.
      if(lyrics!==lyricsNow()) continue;
      const {duration,sections}=structure;
      return {file,lyrics,structure,
        song:prepareSong({plan:{...plan,duration:audio.duration},structure,lines}),
        // For a preview of a camera the project has no path for yet, the one it will make.
        path:buildPath({duration,sections,hits:plan.hits})};
    }
  }

  // The three drafts, from the song as analysed and the project as it is.
  function build(){
    seen=signature();
    project=state.format;
    const still=state.safe || reduceMotion, situation=photoSituation();
    drafts=CINEMATIC.map(id=>{
      const needs=templateNeeds(id,situation), {key,mode}=needs;
      if(!key) return {needs,template:getTemplate('photo/'+id)};
      const brief=mode==='off'?null:photoBrief(mode);
      const idea=buildProposal(data.song,getTemplate(key),
        {round,still,photo:brief && {...brief,path:state.photoPath??data.path}});
      return {needs,template:getTemplate(key),idea};
    });
    compose();
  }
  function free(){
    if(composed) closeBg(composed);
    composed=null;
  }
  // The selected draft as it will be applied, with all that changes for its preview.
  function compose(){
    free();
    const {needs:{mode},idea}=drafts[at];
    // What the preview draws, on the canvas itself for whoever looks: the tests.
    canvas.draft=shown=null;
    if(!idea) return;
    const places=calm.checked && idea.places || {};
    const set={photoMode:mode};
    if(mode!=='off' && !state.photoPath) set.photoPath=data.path;
    for(const [name,{place,shade}] of Object.entries(places)) Object.assign(set,{[placeKey(name)]:place,[shadeKey(name)]:shade});
    // A crop of its own for the other place, the project's stays.
    if(Object.keys(places).length) set.customBgCanvas=composed=composeBg(state.customBgImage,set);
    canvas.draft=shown={...idea,idea,mode,places,set,format,director:director(mode)};
  }

  // What the selected template says about itself: [text, button, what that does].
  function notes(){
    const {needs:{status,key},idea,template}=drafts[at], out=[];
    const without=key?.startsWith('visual/');
    const instead=without?' This is the variant without a photo.':'';
    const choose=['Choose a photo',()=>$('bgInput').click()];
    const focus=['Set focus point',()=>{ close(); mark(); }];
    if(failed) out.push(['Could not analyse the song with its new lyrics.','Try again',()=>{ seen=''; watch(); }]);
    if(status==='photo') out.push([template.name+' needs a photo.',...choose]);
    else if(status==='video') out.push([(without?'A video background covers your photo.':
      'A video background covers your photo, which this template needs.')+instead,
      'Show the photo instead',()=>$('showPhoto').click()]);
    else if(status==='hidden') out.push([(without?'Custom background is off.':
      'Custom background is off, and this template needs your photo.')+instead,
      'Turn it on',()=>$('tCustomBg').click()]);
    else if(without && !state.customBgImage) out.push(['This is the variant without a photo.',...choose]);
    if(status==='mark') out.push(['Set a focus point on the face or whatever has to stay clear.',...focus]);
    if(idea?.alone) out.push([ALONE[idea.alone],...(idea.alone==='unmarked' && status!=='mark'?focus:[])]);
    return out;
  }
  function need({status,key}){
    if(!key) return status==='photo'?'Needs a photo':status==='video'?'Needs your photo, now under a video'
      :'Needs Custom background on';
    if(key.startsWith('visual/')) return 'Variant without a photo';
    return status==='mark'?'Better with a focus point':'Uses your photo';
  }

  function paint(){
    const {idea,template,needs}=drafts[at];
    cards.forEach((card,i)=>{
      const d=drafts[i];
      card.name.textContent=d.template.name;
      card.tagline.textContent=d.template.tagline;
      card.need.textContent=need(d.needs);
      card.button.setAttribute('aria-checked',String(i===at));
      card.button.tabIndex=i===at?0:-1;
      card.still.refresh();
    });
    canvas.hidden=!idea;
    canvas.setAttribute('aria-label','Preview of '+template.name);
    $('tplEmpty').hidden=!!idea;
    $('tplEmpty').textContent=idea?'':need(needs);
    $('tplCalm').hidden=!idea?.places;
    // Rebuilt only when it says something else, so that a button keeps the focus.
    const found=notes(), text=JSON.stringify(found.map(([words,button])=>[words,button]));
    if(text!==said){
      said=text;
      const held=$('tplNeeds').contains(document.activeElement) && document.activeElement.textContent;
      $('tplNeeds').replaceChildren(...found.map(([words,label,act])=>{
        const line=element('p',{},words);
        if(label){
          const button=element('button',{type:'button',textContent:label});
          button.onclick=act;
          line.append(' ',button);
        }
        return line;
      }));
      // The button that was pressed may be gone.
      if(held) ([...$('tplNeeds').querySelectorAll('button')].find(b=>b.textContent===held)??cards[at].button).focus({preventScroll:true});
    }
    const count=trackCuts(state.audioFile).length;
    $('tplReplace').textContent=refused()?'Finish recording before applying a template.'
      :failed?'':pending?'Updating…':!count?''
      :count===1?'Replaces your 1 scene. Undo brings it back.'
      :`Replaces your ${count} scenes. Undo brings them back.`;
    use.textContent='Apply '+template.name;
    use.disabled=!idea || pending || refused();
    $('tplRound').textContent='Version '+(round+1);
    if(!round && document.activeElement===back) $('tplMore').focus();
    back.disabled=!round;
    for(const b of formats) b.setAttribute('aria-pressed',String(b.dataset.format===format));
  }

  const player=dialogPlayer({dialog,play:'tplPlay',seek:'tplSeek',time:'tplTime',row:'tplSections',
    sections:()=>data.structure.sections,
    highlight:()=>(drafts[at].idea ?? drafts.find(d=>d.idea)?.idea ?? data.song).highlight,
    render:()=>{ if(shown) renderDraft(canvas,shown); },
    watched:()=>[shown],
    close:()=>close()});

  // After anything that changes the preview.
  function redrawn(){
    paint();
    player.sync();
    player.stills();
    fonts().then(player.stills);
  }
  function select(i){
    if(i===at) return;
    at=i;
    compose();
    redrawn();
  }
  list.addEventListener('keydown',e=>{
    const by={ArrowRight:1,ArrowDown:1,ArrowLeft:-1,ArrowUp:-1}[e.key], n=cards.length;
    const to=by?(at+by+n)%n:e.key==='Home'?0:e.key==='End'?n-1:null;
    if(to===null) return;
    e.preventDefault();
    cards[to].button.focus();
    select(to);
  });
  // Browsers may take what lies behind the foot for visible.
  dialog.addEventListener('focusin',e=>{
    if(e.target!==dialog && e.target.matches(':focus-visible') && !e.target.closest('.ideasTop,.tplFoot')) e.target.scrollIntoView({block:'nearest'});
  });
  calm.onchange=()=>{ compose(); redrawn(); };

  // The preview's own, the project keeps its format.
  function showFormat(name){
    lent?.();
    format=name;
    dialog.dataset.format=name;
    lent=name===state.format?null:lendLayers(name);
    fitCanvas(canvas,name,540);
    for(const {picture} of cards) fitCanvas(picture,name,120);
  }
  for(const b of formats) b.onclick=()=>{
    if(b.dataset.format===format) return;
    showFormat(b.dataset.format);
    compose();
    redrawn();
  };

  // Another version of the same three, and back.
  function turn(by){
    round=Math.max(0,round+by);
    build();
    // Lyrics that have just arrived are not in this yet: watch() still has to see them.
    if(data.lyrics!==lyricsNow()) seen='';
    redrawn();
  }
  $('tplMore').onclick=()=>turn(1);
  back.onclick=()=>turn(-1);

  // Another photo, late lyrics, a format: built again, leaving the playhead alone.
  async function watch(){
    if(!dialog.open || signature()===seen) return;
    // The preview follows a new format of the project.
    if(state.format!==project) showFormat(project=state.format);
    if(data.lyrics===lyricsNow()){
      pending=failed=false;
      ticket++;
      build();
      return redrawn();
    }
    // The lyrics are analysed again first. Until then the old draft can't be taken.
    seen=signature();
    const mine=++ticket;
    pending=true;
    failed=false;
    paint();
    try{
      const next=await prepare(data.file);
      if(!next || mine!==ticket || !dialog.open) return;
      data=next;
      pending=false;
      build();
      player.chips();
      redrawn();
    }catch(error){
      console.warn('Templates',error);
      if(mine!==ticket || !dialog.open) return;
      failed=true;
      paint();
    }
  }
  function show(){
    player.begin();
    dialog.showModal();
    dialog.scrollTop=0;
    said='';
    player.chips();
    paint();
    player.run();
    timer=setInterval(watch,200);
  }
  function leave(){
    clearInterval(timer);
    ticket++;
    pending=failed=false;
    stopPreview();
    player.end();
    free();
    lent?.();
    lent=shown=null;
  }
  // As in ideas.js: the close event comes a frame late.
  const close=()=>{ dialog.close(); leave(); };
  dialog.addEventListener('close',()=>{ if(!dialog.open) leave(); });
  $('closeTpl').onclick=close;
  use.onclick=()=>{
    if(refused()) return paint();
    // Not what is shown any more: look first.
    if(signature()!==seen) return watch();
    if(!shown || pending) return;
    const {idea,mode,places}=shown;
    player.applied();
    apply(data.file,{idea,mode,places,director:shown.director,path:state.photoPath??data.path});
    close();
  };
  document.addEventListener('vb:recording',()=>setTimeout(watch));

  async function open(){
    const file=state.audioFile, button=$('templatesBtn');
    if(!file || !ready() || audio.error || dialog.open || button.disabled) return;
    if(refused()) return setStatus('Finish recording before using a template.',true);
    const typed=button.matches(':focus-visible');
    button.disabled=true;
    button.textContent='Analysing…';
    try{
      const next=await prepare(file);
      if(!next || file!==state.audioFile) return;
      data=next;
      calm.checked=true;
      showFormat(state.format);
      build();
      await fonts();
      // Never on top of something opened while it was thinking.
      if(file===state.audioFile && !audio.error && ready() && !refused() &&
        !document.querySelector('dialog[open],.modal-overlay:not([hidden])')){
        // Something may have changed while the fonts were loading.
        if(signature()!==seen || data.lyrics!==lyricsNow()){
          const again=await prepare(file);
          if(!again || file!==state.audioFile) return free();
          data=again;
          showFormat(state.format);
          build();
        }
        return show();
      }
      lent?.();
      lent=null;
      free();
    }catch(error){
      if(file===state.audioFile) setStatus('Could not try templates on this song. Check the audio or choose a style manually.',true);
      console.warn('Templates',error);
    }finally{
      button.disabled=false;
      button.textContent='Templates';
      if(typed && !dialog.open && document.activeElement===document.body) button.focus();
    }
  }

  audio.addEventListener('loadedmetadata',()=>{ round=0; data=null; });
  return {open};
}
