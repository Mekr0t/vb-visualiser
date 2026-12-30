import {$,clamp,fmtTime} from '../core/utils.js';
import {audio} from '../audio/audio.js';
import {state} from '../core/state.js';
import {lyr,onLyricsChange,setLineTime,saveSync,syncKey} from '../lyrics/lyrics.js';
import {sequence,activeCut,looks,readCuts,transitions,photoMoves,trackCuts,withLettering} from '../edit/looks.js';
import {library,getStyle,onLibraryChange} from '../edit/library.js';
import {nearestHit} from '../audio/director.js';
import {photoOnly} from '../render/photo-cuts.js';
import {edit} from '../edit/history.js';
import {createPacer} from '../core/pace.js';
import {versionOf,migrateCuts,packCuts} from '../core/schema.js';

const HELP='Click a block to seek · Drag to retime · Use + to zoom';

function timeText(s){
  const cs=Math.round(s*100);
  return fmtTime(Math.floor(cs/100))+'.'+String(cs%100).padStart(2,'0');
}

export function initTimeline(refreshStyle,showTool){
  const view=$('trackScroll'), track=$('trackContent'), hint=$('editHint');
  const select=$('nextLook');
  let duration=0, zoom=1, key='', last, moving=false;
  let locked='';     // why this song's stored cuts are left alone
  for(const [name] of looks) select.add(new Option(name,name));
  const own=document.createElement('optgroup');
  own.label='My presets';
  function listPresets(){
    const chosen=select.value;
    own.replaceChildren(...[...library.presets].reverse().map(p=>new Option(p.name,p.id)));
    if(library.presets.length) select.append(own);
    else own.remove();
    select.value=chosen;
    if(select.selectedIndex<0) select.selectedIndex=0;
  }
  onLibraryChange(listPresets);
  listPresets();
  for(const [id,label] of transitions) $('transition').add(new Option(label,id));
  for(const [id,label] of photoMoves) $('photoTransition').add(new Option(label,id));
  const current=()=>activeCut(sequence.cuts,audio.currentTime);
  const pct=t=>clamp(t/duration,0,1)*100+'%';
  const tell=text=>{hint.textContent=text;};
  function buttons(){
    $('zoomOut').disabled=zoom<=1;
    $('zoomIn').disabled=zoom>=64;
  }
  function update(force=false){
    if(!duration || moving) return;
    const t=audio.currentTime, cut=current();
    $('cursorLine').style.left=pct(t);
    $('timeLabel').textContent=timeText(t)+' / '+fmtTime(duration);
    if(force || last!==cut){
      last=cut;
      $('removeCut').disabled=!cut;
      $('cutSettings').hidden=!cut;
      if(cut){
        $('transition').value=cut.transition;
        $('photoTransition').value=cut.photo??'auto';
      }
      const position=sequence.cuts.indexOf(cut)+1;
      [...$('sceneLane').children].forEach((el,i)=>el.classList.toggle('active',i===position));
      refreshStyle(cut);
    }
    if(zoom>1 && !audio.paused){
      const x=t/duration*track.clientWidth-view.scrollLeft;
      if(x<0 || x>view.clientWidth) view.scrollLeft+=x-view.clientWidth*.15;
    }
  }
  // No more often than the picture is drawn, see pace.js.
  const due=createPacer();
  function follow(now){
    if(audio.paused) return;
    if(due(now)) update();
    requestAnimationFrame(follow);
  }
  audio.addEventListener('play',()=>requestAnimationFrame(follow));
  for(const event of ['timeupdate','seeked','pause']) audio.addEventListener(event,()=>update());

  const NEWER='These cuts were saved by a newer version of VB Studio. Reload the page.';
  const UNREADABLE='Some saved cuts can’t be read. Cut changes aren’t saved for this song.';
  // The stored cuts of this song that can be read.
  function loadCuts(){
    let raw=null;
    locked='';
    try{ raw=localStorage.getItem(key); }catch{}
    if(raw===null) return [];
    try{
      const {cuts,complete}=readCuts(migrateCuts(JSON.parse(raw)),duration);
      if(!complete) locked=UNREADABLE;
      return cuts;
    }catch(error){
      locked=error.newer?NEWER:UNREADABLE;
      return [];
    }
  }
  function saveCuts(){
    if(!key) return;
    try{
      // Another tab may have stored a newer version since.
      const stored=localStorage.getItem(key);
      if(!locked && stored!==null){
        try{ versionOf(JSON.parse(stored)); }
        catch(error){ if(error.newer) locked=NEWER; }
      }
      if(locked) return tell(locked);
      // A project may hold a scene past the end measured here, see snapshot() in
      // projects.js. loadCuts() would take it for damage.
      localStorage.setItem(key,JSON.stringify(packCuts(sequence.cuts.filter(c=>c.time<duration))));
    }catch{tell('Cuts are available only in this tab. Storage is unavailable.');}
  }
  function editCuts(name,next){
    edit(name,()=>{ sequence.cuts=next; saveCuts(); });
    draw();
  }
  // `step` is what Undo calls it, and `name` leads the note about it.
  function applyDraft(file,next,applyBase,name,step='Smart Create'){
    if(!duration || moving || sequence.file!==file) return false;
    const count=next.length+1;
    const draft=(name?name+' · ':'')+(count===1?'1 scene':count+' scenes');
    edit(step,()=>{ sequence.cuts=next; applyBase(); saveCuts(); },draft);
    draw();
    tell((step==='Smart Create'?step+' · ':'')+draft+' · Drag blocks to retime');
    return true;
  }
  // `style` only for the user's own preset. The previous scene's must not stay
  // behind under a new name, it would win over the built-in one.
  function replace(name,style){
    const cut=current();
    if(!cut || !duration) return false;
    const next={time:cut.time,name,transition:cut.transition,...(cut.photo && {photo:cut.photo}),...(style && {style})};
    if(JSON.stringify(next)!==JSON.stringify(cut)) editCuts('Change scene',sequence.cuts.map(c=>c===cut?next:c));
    return true;
  }
  // Lettering changed by hand, for every scene. Not a step of its own: it is
  // part of the change to the control, see history.js.
  function letter(patch){
    const cuts=trackCuts(state.audioFile);
    if(!duration || !cuts.length) return;
    const next=cuts.map(cut=>withLettering(cut,patch));
    if(JSON.stringify(next)===JSON.stringify(cuts)) return;
    sequence.cuts=next;
    saveCuts();
    update(true);
  }
  $('transition').onchange=e=>{
    const cut=current();
    if(!cut) return;
    const transition=e.target.value;
    editCuts('Transition',sequence.cuts.map(c=>c===cut?{...c,transition}:c));
    tell(transitions.get(transition)+' · '+cut.name+' at '+timeText(cut.time));
  };
  $('photoTransition').onchange=e=>{
    const cut=current(), photo=e.target.value;
    if(!cut || (cut.photo??'auto')===photo) return;
    editCuts('Photo transition',sequence.cuts.map(c=>c===cut?{...c,photo}:c));
    tell(photoMoves.get(photo)+' · '+cut.name+' at '+timeText(cut.time));
  };
  $('snapHit').onclick=()=>{
    const cut=current(), cuts=sequence.cuts, i=cuts.indexOf(cut);
    if(!cut) return;
    const time=nearestHit(state.audioFile,cut.time,(cuts[i-1]?.time??0)+.1,(cuts[i+1]?.time??duration)-.1);
    if(time===null) return tell('No strong hit within 0.6 s of this cut.');
    if(time===cut.time) return tell('Already aligned with a hit.');
    audio.pause();
    audio.currentTime=time;
    editCuts('Snap to hit',cuts.map(c=>c===cut?{...c,time}:c));
    tell(cut.name+' aligned with a hit at '+timeText(time));
  };
  $('addCut').onclick=()=>{
    const time=Math.round(audio.currentTime*100)/100;
    if(time<.1 || time>duration-.1) return tell('Move the playhead inside the song to add a cut.');
    if(sequence.cuts.some(c=>Math.abs(c.time-time)<.099)) return tell('Move at least 0.1 s away from another cut.');
    // The user's own preset goes into the cut as a copy, see cutStyle().
    const preset=library.presets.find(p=>p.id===select.value);
    const name=preset?.name??select.value, style=preset&&getStyle(preset.id);
    audio.pause();
    audio.currentTime=time;
    tell(name+' starts at '+timeText(time));
    const cut={time,name,transition:'auto',...(style && {style})};
    const next=[...sequence.cuts,cut].sort((a,b)=>a.time-b.time);
    editCuts('Add cut',next);
    // Only the new block moves in; the lane is redrawn all the time.
    $('sceneLane').children[next.indexOf(cut)+1]?.classList.add('added');
  };
  $('removeCut').onclick=()=>{
    const cut=current();
    if(!cut) return;
    tell('Removed '+cut.name+' at '+timeText(cut.time));
    editCuts('Remove cut',sequence.cuts.filter(c=>c!==cut));
  };
  $('clearCuts').onclick=()=>{
    const count=sequence.cuts.length;
    if(!count || moving) return;
    tell(count===1?'Removed 1 scene · Undo brings it back':'Removed '+count+' scenes · Undo brings them back');
    editCuts('Remove all scenes',[]);
  };

  let selectedLine=null;       // {index,text}, the line objects don't outlive an undo
  function block(lane,label,start,end,limits,move,line=null){
    if(end<=0 || start>=duration) return;
    const el=document.createElement('button');
    el.textContent=label;
    el.style.left=pct(start);
    el.style.width=pct(end-Math.max(0,start));
    el.title=label+' · '+timeText(Math.max(start,0))+(move?' · Drag or use arrow keys to retime':'');
    el.setAttribute('aria-label',el.title);
    lane.append(el);
    function inspect(){
      $('lineInspector').hidden=false;
      $('lineText').textContent=label;
      $('lineTime').textContent=timeText(Math.max(0,start));
      for(const [id,delta] of [['lineEarlier',-.1],['lineLater',.1]]){
        const t=move?bound(start+delta):start;
        $(id).disabled=t===start;
        $(id).onclick=()=>{audio.pause();audio.currentTime=t;move(t);};
      }
    }
    const seek=()=>{
      audio.currentTime=clamp(start,0,duration);
      update();
      if(line){
        selectedLine=line;
        for(const sibling of lane.children) sibling.classList.toggle('selected',sibling===el);
        inspect();
      }
      showTool(line?'lyrics':'style');
    };
    const bound=t=>clamp(Math.round(t*100)/100,limits[0],limits[1]);
    if(line && line.index===selectedLine?.index){
      el.classList.add('selected');
      inspect();
    }
    el.onclick=e=>{if(e.detail===0) seek();};
    if(!move){el.onclick=seek;return;}
    el.onkeydown=e=>{
      if(!['ArrowLeft','ArrowRight'].includes(e.key)) return;
      e.preventDefault();
      const t=bound(start+(e.key==='ArrowRight'?1:-1)*(e.shiftKey ? .5 : .05));
      if(t===start) return;
      const index=[...lane.children].indexOf(el);
      move(t);
      lane.children[index]?.focus();
    };
    el.onpointerdown=e=>{
      if(e.button!==0 || !e.isPrimary) return;
      const origin=e.clientX, width=track.getBoundingClientRect().width;
      let value=start, dragged=false;
      el.setPointerCapture(e.pointerId);
      moving=true;
      el.onpointermove=event=>{
        const dx=event.clientX-origin;
        if(!dragged && Math.abs(dx)<3) return;
        if(!dragged) audio.pause();
        dragged=true;
        value=bound(start+dx/width*duration);
        el.style.left=pct(value);
        el.style.width=pct(end-value);
        el.classList.add('dragging');
        tell(label+' · '+timeText(value));
      };
      el.onlostpointercapture=el.onpointercancel=el.onpointerup=event=>{
        el.onpointermove=el.onlostpointercapture=el.onpointercancel=el.onpointerup=null;
        moving=false;
        if(event.type!=='pointerup') return draw();
        if(!dragged) return seek();
        if(value!==start) move(value); else draw();
      };
    };
  }
  function draw(){
    if(!duration) return;
    const scenes=$('sceneLane'), lyrics=$('lyricLane'), ruler=$('ruler');
    $('lineInspector').hidden=true;
    scenes.replaceChildren(); lyrics.replaceChildren(); ruler.replaceChildren();
    track.style.width=zoom*100+'%';
    const spacing=duration/Math.max(2,Math.floor(track.clientWidth/84));
    const step=[.01,.02,.05,.1,.2,.5,1,2,5,10,15,30,60,120,300,600].find(s=>s>=spacing)
      ?? Math.ceil(spacing/600)*600;
    for(let i=0;i*step<duration;i++){
      const tick=document.createElement('span');
      tick.style.left=pct(i*step);
      tick.textContent=step<1?timeText(i*step):fmtTime(i*step);
      ruler.append(tick);
    }
    const cuts=sequence.cuts;
    $('clearCuts').disabled=!cuts.length;
    block(scenes,'Base style',0,cuts[0]?.time??duration);
    cuts.forEach((cut,i)=>{
      const end=cuts[i+1]?.time??duration;
      block(scenes,cut.name,cut.time,end,[(cuts[i-1]?.time??0)+.1,end-.1],time=>{
        tell(cut.name+' starts at '+timeText(time));
        // By time: the cut may have new lettering since the lane was drawn.
        editCuts('Move cut',sequence.cuts.map(c=>c.time===cut.time?{...c,time}:c));
      });
      // Without a visualiser the photo's transition is the only one.
      if(photoOnly()) scenes.lastElementChild.title+=' · '+photoMoves.get(cut.photo??'auto');
      else if(cut.transition!=='cut') scenes.lastElementChild.title+=' · '+transitions.get(cut.transition);
    });
    const offset=lyr.offsetMs/1000;
    const indices=new Map(lyr.lines.map((l,i)=>[l,i]));
    lyr.timed.forEach((line,i)=>{
      const start=line.time-offset, end=(lyr.timed[i+1]?.time??(duration+offset))-offset;
      const prev=lyr.timed[i-1];
      const prevEnd=prev?.words?.at(-1)?.time??prev?.time;
      const wordSpan=Math.max(0,(line.words?.at(-1)?.time??line.time)-line.time);
      const earliest=Math.max(0,-offset,prev ? prevEnd-offset+.05 : 0);
      const latest=Math.min(duration,end)-wordSpan-.05;
      const index=indices.get(line);
      if(!line.text.trim()) return;
      const move=time=>{
        tell(line.text+' · '+timeText(time));
        edit('Move line',()=>{ setLineTime(index,time+offset); saveSync(); });
      };
      block(lyrics,line.text,start,end,[earliest,latest],earliest<=latest?move:null,{index,text:line.text});
    });
    if(!lyrics.children.length) lyrics.textContent='Load timed lyrics to edit this lane';
    buttons();update(true);
  }
  // The playhead stays where it is on screen, or comes to the middle.
  function magnify(factor){
    const at=()=>audio.currentTime/duration*track.clientWidth;
    let x=at()-view.scrollLeft;
    if(!(x>=0 && x<=view.clientWidth)) x=view.clientWidth/2;
    zoom=clamp(zoom*factor,1,64);
    draw();
    view.scrollLeft=at()-x;
  }
  $('zoomIn').onclick=()=>magnify(2);
  $('zoomOut').onclick=()=>magnify(.5);
  onLyricsChange(()=>{
    if(selectedLine && lyr.lines[selectedLine.index]?.text!==selectedLine.text) selectedLine=null;
    draw();
  });
  document.addEventListener('vb:photo',()=>{ if(!moving) draw(); });
  $('lyrOff').addEventListener('input',draw);
  document.addEventListener('keydown',e=>{if(e.key==='['||e.key===']') draw();});
  audio.addEventListener('loadedmetadata',()=>{
    duration=Number.isFinite(audio.duration)?audio.duration:0;
    if(!duration) return;
    zoom=1;
    selectedLine=null;
    moving=false;
    sequence.file=state.audioFile;
    key='vb.cuts.1.'+syncKey();
    sequence.cuts=loadCuts();
    $('cutTools').hidden=false;
    $('player').classList.add('loaded');
    tell(locked||HELP);
    draw();
  });
  new ResizeObserver(()=>{if(!moving && view.clientWidth) draw();}).observe(view);
  // After an undo or redo.
  function restored(cuts){
    if(!duration) return;
    if(cuts) saveCuts();
    tell(locked||HELP);
    draw();
  }
  return {replace,current,applyDraft,letter,restored,busy:()=>moving,
    fit(){if(duration && zoom!==1) magnify(0);}};
}
