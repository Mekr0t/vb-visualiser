/*
  The song's sections as a lane in the timeline, filled in once the track has
  been analysed. An estimate to steer by: nothing here is saved or edited.
*/
import {$,fmtTime} from '../core/utils.js';
import {audio} from '../audio/audio.js';
import {state} from '../core/state.js';
import {lyr,onLyricsChange,wordsFullyTimed} from '../lyrics/lyrics.js';
import {prepareStructure} from '../audio/structure.js';

// The lyrics as the section and edit planners take them: in audio seconds.
export function songLines(){
  if(!state.lyrics || lyr.plain) return [];
  const offset=lyr.offsetMs/1000;
  return lyr.timed.map((line,i)=>({
    time:line.time-offset,
    end:(lyr.timed[i+1]?.time??line.time+8)-offset,
    words:wordsFullyTimed(line)?line.words.map(w=>({time:w.time-offset,text:w.text})):null,
    text:line.text
  })).filter(l=>l.text.trim() && l.end>0 && l.time<audio.duration);
}

export function initSections(){
  const lane=$('sectionLane'), label=$('sectionLabel');
  let sections=[], ticket=0, timer=0;
  function mark(){
    const now=sections.findLastIndex(s=>s.start<=audio.currentTime+.05);
    [...lane.children].forEach((el,i)=>{
      el.classList.toggle('active',i===now);
      el.toggleAttribute('aria-current',i===now);
    });
  }
  function show(list){
    // A single section says nothing the waveform doesn't.
    sections=list.length>1?list:[];
    lane.hidden=label.hidden=!sections.length;
    const duration=audio.duration;
    lane.replaceChildren(...sections.map((s,i)=>{
      const el=document.createElement('button');
      const end=sections[i+1]?.start??duration;
      el.type='button';
      el.textContent=s.label;
      el.dataset.kind=s.kind;
      el.style.left=s.start/duration*100+'%';
      el.style.width=Math.max(0,end-s.start)/duration*100+'%';
      el.title=s.label+' · '+fmtTime(s.start);
      el.onclick=()=>{ audio.currentTime=s.start; };
      return el;
    }));
    mark();
  }
  async function refresh(){
    const mine=++ticket, file=state.audioFile;
    if(!file || !(audio.duration>0 && Number.isFinite(audio.duration))) return;
    try{
      const found=await prepareStructure(file,songLines());
      if(mine===ticket && file===state.audioFile) show(found.sections);
    }catch(error){
      if(mine!==ticket) return;
      show([]);
      console.warn('Sections',error);
    }
  }
  const later=()=>{ clearTimeout(timer); timer=setTimeout(refresh,250); };
  audio.addEventListener('emptied',()=>{ ticket++; show([]); });
  audio.addEventListener('loadedmetadata',()=>{ show([]); refresh(); });
  for(const event of ['timeupdate','seeked']) audio.addEventListener(event,mark);
  onLyricsChange(later);
  $('tLyrics').addEventListener('change',later);
  $('lyrOff').addEventListener('input',later);
  document.addEventListener('keydown',e=>{ if(e.key==='['||e.key===']') later(); });
  return {refresh:later};
}
