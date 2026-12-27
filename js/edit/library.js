import {presets,validStyle} from './looks.js';
import {SCHEMA,versionOf,migrateLibrary} from '../core/schema.js';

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
  persistent:true,     // false = storage refused, everything lasts until reload
  notice:''            // why what is stored is left alone, if it is
};
// Stored records that can't be shown, written back as they were.
let unread=[], unreadFavorites=[];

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

// A library this app can't read as a whole is never written over.
function leave(error){
  library.notice=error.newer
    ? 'Your presets and favorites were saved by a newer version of VB Studio. Reload the page.'
    : 'Your saved presets and favorites can’t be read. Changes here aren’t saved.';
}

// What is stored, or an error. Only nothing at all is an empty library.
function parse(raw){
  if(raw===null) return {};
  const saved=JSON.parse(raw);
  if(!saved || typeof saved!=='object' || Array.isArray(saved)) throw Error('Not a library');
  versionOf(saved);
  for(const list of [saved.favorites,saved.presets])
    if(list!==undefined && !Array.isArray(list)) throw Error('Not a list');
  return saved;
}

function load(){
  let raw=null;
  library.favorites=[]; library.presets=[]; library.notice='';
  unread=[]; unreadFavorites=[];
  try{ raw=localStorage.getItem(KEY); }
  catch{ library.persistent=false; }
  let saved, read;
  try{ saved=parse(raw); read=migrateLibrary(saved); }
  catch(error){ leave(error); return; }
  (saved.presets??[]).forEach((original,i)=>{
    const entry=read.presets[i];
    const {id,name}=entry??{}, style=validStyle(entry?.style);
    if(library.presets.length<MAX && style && typeof id==='string' && id.startsWith(USER) &&
       !find(id) && typeof name==='string' && name.trim())
      library.presets.push({id,name:uniqueName(name),style});
    else unread.push(original);
  });
  for(const id of saved.favorites??[])
    if(exists(id)){ if(!library.favorites.includes(id)) library.favorites.push(id); }
    else if(unread.some(entry=>entry?.id===id)) unreadFavorites.push(id);
}

const listeners=new Set();
const notify=()=>{ for(const fn of [...listeners]) fn(library); };
// Called after every change made here or in another tab. Returns a function
// that stops it.
export function onLibraryChange(fn){
  listeners.add(fn);
  return ()=>listeners.delete(fn);
}
// Another tab may have stored what can't be read here since this one last did.
function mayWrite(){
  if(library.notice) return false;
  let raw=null;
  try{ raw=localStorage.getItem(KEY); }catch{ /* refused, and so will writing be */ }
  try{ parse(raw); return true; }
  catch(error){ leave(error); return false; }
}
function changed(){
  if(mayWrite()){
    const favorites=[...library.favorites,...unreadFavorites], own=[...library.presets,...unread];
    try{
      localStorage.setItem(KEY,JSON.stringify({schema:SCHEMA,favorites,presets:own}));
      library.persistent=true;
    }catch{ library.persistent=false; }   // private mode or quota
  }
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
  do id=USER+Math.random().toString(36).slice(2,12); while(find(id) || unread.some(p=>p?.id===id));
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
