import {presets,validStyle} from './looks.js';

/*
  Favourites and the user's own presets, across all projects.

  Kept apart from the settings in prefs.js: resetting those must not take the
  library with it. Scenes don't look anything up here, they carry a copy of the
  style (see cutStyle), so deleting a preset never changes an existing edit.
*/

const KEY='vb.library.v1';
const MAX=60, NAME_MAX=40;
const BUILTIN='builtin:', USER='user:';

export const library={
  favorites:[],        // ids, oldest first
  presets:[],          // {id,name,style}
  persistent:true      // false = storage refused, everything lasts until reload
};

const find=id=>library.presets.find(p=>p.id===id);
const exists=id=>typeof id==='string' &&
  (id.startsWith(BUILTIN) ? presets.has(id.slice(BUILTIN.length)) : !!find(id));

// By code point, so an emoji at the limit isn't cut in half.
function clip(text,max){
  let out='';
  for(const ch of text){ if(out.length+ch.length>max) break; out+=ch; }
  return out.trimEnd();
}
// The name is all that tells presets apart on screen, and a scene named like a
// built-in one would read as that one.
function uniqueName(name,own){
  const base=clip(String(name??'').trim(),NAME_MAX)||'My style';
  const taken=new Set([...presets.keys(),
    ...library.presets.filter(p=>p!==own).map(p=>p.name)].map(n=>n.toLowerCase()));
  let unique=base;
  for(let n=2;taken.has(unique.toLowerCase());n++)
    unique=clip(base,NAME_MAX-1-String(n).length)+' '+n;
  return unique;
}

/* ---------------- storage ---------------- */

function load(){
  let raw=null;
  library.favorites=[]; library.presets=[];
  try{ raw=localStorage.getItem(KEY); }
  catch{ library.persistent=false; }
  let saved=null;
  try{ saved=JSON.parse(raw); }catch{ /* malformed: start empty */ }
  for(const entry of Array.isArray(saved?.presets)?saved.presets:[]){
    if(library.presets.length>=MAX) break;
    const {id,name}=entry??{}, style=validStyle(entry?.style);
    if(!style || typeof id!=='string' || !id.startsWith(USER) || find(id) ||
       typeof name!=='string' || !name.trim()) continue;
    library.presets.push({id,name:uniqueName(name),style});
  }
  for(const id of Array.isArray(saved?.favorites)?saved.favorites:[])
    if(exists(id) && !library.favorites.includes(id)) library.favorites.push(id);
}

const listeners=new Set();
const notify=()=>{ for(const fn of [...listeners]) fn(library); };
// Called after every change made here or in another tab. Returns a function
// that stops it.
export function onLibraryChange(fn){
  listeners.add(fn);
  return ()=>listeners.delete(fn);
}
function changed(){
  const {favorites,presets:own}=library;
  try{
    localStorage.setItem(KEY,JSON.stringify({favorites,presets:own}));
    library.persistent=true;
  }catch{ library.persistent=false; }   // private mode or quota
  notify();
}

load();
addEventListener('storage',e=>{
  // A null key means everything was cleared. What this tab failed to save
  // exists nowhere else, so it isn't given up for the other tab's version.
  if((e.key!==KEY && e.key!==null) || !library.persistent) return;
  load();
  notify();
});

/* ---------------- changes ---------------- */

export const isFavorite=id=>library.favorites.includes(id);
// Returns whether it is a favourite now.
export function toggleFavorite(id){
  const on=!isFavorite(id) && exists(id);
  if(!on && !isFavorite(id)) return false;
  library.favorites=on ? [...library.favorites,id] : library.favorites.filter(f=>f!==id);
  changed();
  return on;
}

// A copy: callers apply it to state or put it into a scene. Null if unknown.
export function getStyle(id){
  if(!exists(id)) return null;
  return structuredClone(find(id)?.style ?? presets.get(id.slice(BUILTIN.length)));
}

function checked(style){
  const clean=validStyle(style);
  if(!clean) throw Error('This style has missing or invalid settings and can’t be saved.');
  return clean;
}
function checkRoom(){
  if(library.presets.length>=MAX)
    throw Error(`You can save up to ${MAX} presets. Delete one to make room.`);
}

// Returns the saved {id,name,style}; the name may have gained a number.
export function addPreset(name,style){
  checkRoom();
  const clean=checked(style);
  let id;
  do id=USER+Math.random().toString(36).slice(2,12); while(find(id));
  const preset={id,name:uniqueName(name),style:clean};
  library.presets=[...library.presets,preset];
  changed();
  return preset;
}
// These two return the preset, or null if there is none with that id.
export function renamePreset(id,name){
  const preset=find(id);
  if(!preset) return null;
  preset.name=uniqueName(name,preset);
  changed();
  return preset;
}
export function updatePreset(id,style){
  const preset=find(id);
  if(!preset) return null;
  preset.style=checked(style);
  changed();
  return preset;
}

// Returns what restorePreset() needs to put it back where it was, or null.
export function removePreset(id){
  const preset=find(id);
  if(!preset) return null;
  const removed={preset,index:library.presets.indexOf(preset),favorite:library.favorites.indexOf(id)};
  library.presets=library.presets.filter(p=>p!==preset);
  library.favorites=library.favorites.filter(f=>f!==id);
  changed();
  return removed;
}
export function restorePreset(removed){
  if(!removed) return null;
  const {preset,index,favorite}=removed;
  if(find(preset.id)) return find(preset.id);
  checkRoom();
  const back={...preset,name:uniqueName(preset.name)};
  library.presets=library.presets.toSpliced(index,0,back);
  if(favorite>=0) library.favorites=library.favorites.toSpliced(favorite,0,preset.id);
  changed();
  return back;
}
