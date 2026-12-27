/*
  Making the camera's path (render/camera.js) for the loaded song. It belongs to
  the song and is stored with the project, so it is made only where there is
  none: movement or a photo animation switched on, whose Auto transitions go by it,
  a project without one, another song. A path is made
  again only if it is one of this session that lacks something, see `poor`.
*/
import {state} from '../core/state.js';
import {clock} from '../core/clock.js';
import {holding} from '../core/take.js';
import {audio} from '../audio/audio.js';
import {prepareStructure} from '../audio/structure.js';
import {prepareDirector} from '../audio/director.js';
import {songLines} from '../ui/sections.js';
import {isExporting} from '../export/recorder.js';
import {buildPath,evenPath} from '../render/camera.js';

let pending=null;               // {file,done} of the song being analysed
let poor=null;                  // the path to make again: once there are lyrics, or an even one asked for anew

// While there is a proper path, another one is made without a word.
export const analysing=()=>!!pending && pending.file===state.audioFile &&
  (!state.photoPath || !!state.photoPath.even);
// Whether the project should have a path. When one is drawn by, see needs() in prepare.js.
export const wantsRoute=()=>state.photoMove || state.photoMode!=='off';
const rendering=()=>isExporting() || clock.offline || holding();

// Resolves once state.photoPath has been dealt with. `vb:route` tells of both ends.
export function prepareRoute(file){
  if(pending?.file===file) return pending.done;
  const job=pending={file}, old=state.photoPath;
  const report=()=>document.dispatchEvent(new Event('vb:route'));
  job.done=(async()=>{
    let path=null, lines=[];
    try{
      const [,{hits}]=await Promise.all([prepareStructure(file),prepareDirector(file)]);
      if(file===state.audioFile){
        // Read only now, to have the lyrics that arrived meanwhile.
        lines=songLines();
        const {duration,sections}=await prepareStructure(file,lines);
        path=buildPath({duration,sections,hits});
      }
    }catch(error){
      console.warn('Camera path',error);
      if(old) poor=null;
      else if(file===state.audioFile) path=evenPath(audio.duration);
    }
    if(pending===job) pending=null;
    // Another song, movement switched off or another path meanwhile: not wanted.
    // An old path also stays for as long as it is being filmed.
    if(path && file===state.audioFile && wantsRoute() &&
      (!state.photoPath || (state.photoPath===old && !rendering()))){
      state.photoPath=path;
      poor=lines.length || path.even ? null : path;
    }
    report();
  })();
  report();
  return job.done;
}

// Call whenever movement may have come to need a path, or a better one.
export function needRoute(){
  if(!wantsRoute() || !state.audioFile || !(audio.duration>0) || !Number.isFinite(audio.duration)) return;
  if(!state.photoPath || (state.photoPath===poor && !rendering() && (poor.even || songLines().length)))
    prepareRoute(state.audioFile);
}
// Movement was switched on by hand: a song that couldn't be analysed gets another try.
export function retryRoute(){
  if(state.photoPath?.even) poor=state.photoPath;
}
