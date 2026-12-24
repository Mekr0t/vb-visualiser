import {$,clamp,fmtTime} from './utils.js';
import {audio} from './audio.js';
import {state} from './state.js';
import {lyr,onLyricsChange,setLineTime,saveSync,syncKey} from './lyrics.js';
import {sequence,activeCut,looks,validCuts,transitions} from './looks.js';
import {library,getStyle,onLibraryChange} from './library.js';
import {nearestHit} from './director.js';

function timeText(s){
  const cs=Math.round(s*100);
  return fmtTime(Math.floor(cs/100))+'.'+String(cs%100).padStart(2,'0');
}

export function initTimeline(refreshStyle,showTool){
  const view=$('trackScroll'), track=$('trackContent'), hint=$('editHint');
  const select=$('nextLook'), undo=[], redo=[];
  let duration=0, zoom=1, key='', last, moving=false, internal=false;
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
  const current=()=>activeCut(sequence.cuts,audio.currentTime);
  const pct=t=>clamp(t/duration,0,1)*100+'%';
  const tell=text=>{hint.textContent=text;};
  function buttons(){
    $('undoCut').disabled=!undo.length;
    $('redoCut').disabled=!redo.length;
    const draft=undo.at(-1)?.draft;
    $('smartUndo').hidden=!draft;
    $('smartStatus').textContent=draft || '';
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
      if(cut) $('transition').value=cut.transition;
      const position=sequence.cuts.indexOf(cut)+1;
      [...$('sceneLane').children].forEach((el,i)=>el.classList.toggle('active',i===position));
      refreshStyle(cut);
    }
    if(zoom>1 && !audio.paused){
      const x=t/duration*track.clientWidth-view.scrollLeft;
      if(x<0 || x>view.clientWidth) view.scrollLeft+=x-view.clientWidth*.15;
    }
  }
  function follow(){
    if(audio.paused) return;
    update();
    requestAnimationFrame(follow);
  }
  audio.addEventListener('play',()=>requestAnimationFrame(follow));
  for(const event of ['timeupdate','seeked','pause']) audio.addEventListener(event,()=>update());

  function run(command,forward){
    internal=true;
    try{
      command[forward?'apply':'reverse']();
      if(command.lyrics){
        saveSync();
      }else if(key){
        try{localStorage.setItem(key,JSON.stringify(sequence.cuts));}
        catch{tell('Cuts are available only in this tab. Storage is unavailable.');}
      }
    }finally{internal=false;}
    draw();
  }
  function commit(command){
    run(command,true);
    undo.push(command);
    if(undo.length>80) undo.shift();
    redo.length=0;
    buttons();
  }
  function history(forward){
    const change=(forward?redo:undo).pop();
    if(!change) return;
    tell(forward?'Redone':'Undone');
    run(change,forward);
    (forward?undo:redo).push(change);
    buttons();
  }
  $('undoCut').onclick=()=>history(false);
  $('smartUndo').onclick=()=>history(false);
  $('redoCut').onclick=()=>history(true);
  document.addEventListener('keydown',e=>{
    if(!duration || !(e.ctrlKey||e.metaKey) || e.altKey || moving ||
       document.querySelector('dialog[open],.modal-overlay:not([hidden])') ||
       e.target.closest('input,textarea,select,[contenteditable]')) return;
    const k=e.key.toLowerCase();
    if(k!=='z' && k!=='y') return;
    e.preventDefault();
    history(k==='y'||e.shiftKey);
  });
  function editCuts(next){
    const before=sequence.cuts;
    commit({apply:()=>{sequence.cuts=next;},reverse:()=>{sequence.cuts=before;}});
  }
  function applyDraft(file,next,applyBase,restoreBase,name){
    if(!duration || moving || sequence.file!==file) return false;
    const before=sequence.cuts;
    const count=next.length+1;
    const draft=(name?name+' · ':'')+(count===1?'1 scene':count+' scenes');
    commit({draft,
      apply:()=>{ sequence.cuts=next; applyBase(); },
      reverse:()=>{ sequence.cuts=before; restoreBase(); }
    });
    tell('Smart Create · '+draft+' · Drag blocks to retime');
    return true;
  }
  // `style` only for the user's own preset. The previous scene's must not stay
  // behind under a new name, it would win over the built-in one.
  function replace(name,style){
    const cut=current();
    if(!cut || !duration) return false;
    const next={time:cut.time,name,transition:cut.transition,...(style && {style})};
    if(JSON.stringify(next)!==JSON.stringify(cut)) editCuts(sequence.cuts.map(c=>c===cut?next:c));
    return true;
  }
  $('transition').onchange=e=>{
    const cut=current();
    if(!cut) return;
    const transition=e.target.value;
    editCuts(sequence.cuts.map(c=>c===cut?{...c,transition}:c));
    tell(transitions.get(transition)+' · '+cut.name+' at '+timeText(cut.time));
  };
  $('snapHit').onclick=()=>{
    const cut=current(), cuts=sequence.cuts, i=cuts.indexOf(cut);
    if(!cut) return;
    const time=nearestHit(state.audioFile,cut.time,(cuts[i-1]?.time??0)+.1,(cuts[i+1]?.time??duration)-.1);
    if(time===null) return tell('No strong hit within 0.6 s of this cut.');
    if(time===cut.time) return tell('Already aligned with a hit.');
    audio.pause();
    audio.currentTime=time;
    editCuts(cuts.map(c=>c===cut?{...c,time}:c));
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
    editCuts([...sequence.cuts,{time,name,transition:'auto',...(style && {style})}].sort((a,b)=>a.time-b.time));
  };
  $('removeCut').onclick=()=>{
    const cut=current();
    if(!cut) return;
    tell('Removed '+cut.name+' at '+timeText(cut.time));
    editCuts(sequence.cuts.filter(c=>c!==cut));
  };

  let selectedLine=null;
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
    if(line && line===selectedLine){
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
    block(scenes,'Base style',0,cuts[0]?.time??duration);
    cuts.forEach((cut,i)=>{
      const end=cuts[i+1]?.time??duration;
      block(scenes,cut.name,cut.time,end,[(cuts[i-1]?.time??0)+.1,end-.1],time=>{
        tell(cut.name+' starts at '+timeText(time));
        editCuts(cuts.map(c=>c===cut?{...cut,time}:c));
      });
      if(cut.transition!=='cut') scenes.lastElementChild.title+=' · '+transitions.get(cut.transition);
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
        const before=line.time;
        tell(line.text+' · '+timeText(time));
        commit({lyrics:true,apply:()=>setLineTime(index,time+offset),reverse:()=>setLineTime(index,before)});
      };
      block(lyrics,line.text,start,end,[earliest,latest],earliest<=latest?move:null,line);
    });
    if(!lyrics.children.length) lyrics.textContent='Load timed lyrics to edit this lane';
    buttons();update(true);
  }
  function magnify(factor){
    zoom=clamp(zoom*factor,1,64);
    draw();
    view.scrollLeft=audio.currentTime/duration*track.clientWidth-view.clientWidth/2;
  }
  $('zoomIn').onclick=()=>magnify(2);
  $('zoomOut').onclick=()=>magnify(.5);
  onLyricsChange(()=>{
    if(internal) return;
    selectedLine=null;
    // Never replay line indices into a new lyric source or editor revision.
    for(const stack of [undo,redo])
      for(let i=stack.length-1;i>=0;i--) if(stack[i].lyrics) stack.splice(i,1);
    draw();
  });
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
    try{sequence.cuts=validCuts(JSON.parse(localStorage.getItem(key)),duration);}
    catch{sequence.cuts=[];}
    undo.length=redo.length=0;
    $('cutTools').hidden=false;
    $('player').classList.add('loaded');
    tell('Click a block to seek · Drag to retime · Use + to zoom');
    draw();
  });
  new ResizeObserver(()=>{if(!moving && view.clientWidth) draw();}).observe(view);
  return {replace,current,applyDraft,fit(){if(duration && zoom!==1) magnify(0);}};
}
