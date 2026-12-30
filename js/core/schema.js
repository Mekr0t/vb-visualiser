/*
  Versions of stored work: projects, their history, the preset library and the
  timeline's cuts. Imports nothing from the app, so that reading old data can't
  depend on what happens to be open.

  Migrating only adds what a later version introduced, with the value that
  version fixed for everything older. Everything else is left as it is, for the
  strict checks that follow to accept or refuse.

  To add a setting, add it to the app (docs/development.md lists the places) and
  then one entry here, for example
    {settings:{fxBloom:0}, style:['fxBloom']},
  `settings`: new keys of the saved settings (prefs.js KEYS) with their value in
  older work; `style`: those of them that are also part of a style (looks.js
  STYLE_KEYS); `options`: the same for a project's other choices (`extras` in
  projects.js). The values are history: never change an entry that has shipped.
*/
export const ADDED=[
  // The composition around the background photo. Off, as older work was made.
  {options:{focus:[],focusSize:20,textVertical:'default',textWide:'default',
    shadeVertical:false,shadeWide:false,imagePalette:[]}},
  // The camera over that photo. Older work stands still.
  {options:{photoMove:false,photoAmount:50,photoPath:null}},
  // Animate Image and Image + Visualizer. Older work has neither.
  {options:{photoMode:'off'}},
];
export const SCHEMA=1+ADDED.length;

// Added before versions were marked, so only unmarked work can lack them.
const UNMARKED={format:'vertical',safeZone:'off',multiExport:false,exportVertical:'range',exportWide:'full'};

const isObject=v=>!!v && typeof v==='object' && !Array.isArray(v);
function fill(target,values){
  if(!isObject(target)) return;
  for(const [key,value] of Object.entries(values))
    if(!Object.hasOwn(target,key)) target[key]=structuredClone(value);
}

// The version of stored data. `newer` on the error: it is sound, only too new.
export function versionOf(data){
  const version=data?.schema===undefined?1:data.schema;
  if(Number.isInteger(version) && version>=1){
    if(version<=SCHEMA) return version;
    throw Object.assign(Error('Made in a newer version of VB Studio. Reload the page to open it.'),{newer:true});
  }
  throw Error('Damaged data: its version can’t be read.');
}

const after=from=>ADDED.slice(from-1);
// Only a whole style of one's own gets the new keys. A built-in scene follows
// its preset, and its changed lettering stays just what was changed.
function migrateStyle(style,from){
  for(const {settings={},style:keys=[]} of after(from))
    fill(style,Object.fromEntries(keys.map(key=>[key,settings[key]])));
}
const migrateScenes=(cuts,from)=>{
  if(Array.isArray(cuts)) for(const cut of cuts) if(isObject(cut?.style)) migrateStyle(cut.style,from);
};

// These three return a migrated copy and leave their argument alone.

// A project's current edit or a history entry.
export function migrateEntry(raw){
  const from=versionOf(raw), entry=structuredClone(raw);
  if(!isObject(entry)) return entry;
  if(raw.schema===undefined) fill(entry.prefs,UNMARKED);
  for(const {settings={},options={}} of after(from)){
    fill(entry.prefs,settings);
    fill(entry.options,options);
  }
  migrateScenes(entry.cuts,from);
  // Stamped when it was brought up to date; else it keeps the one it has.
  if(from<SCHEMA) entry.schema=SCHEMA;
  return entry;
}

export function migrateLibrary(raw){
  const from=versionOf(raw), saved=structuredClone(raw);
  if(Array.isArray(saved?.presets)) for(const preset of saved.presets) migrateStyle(preset?.style,from);
  return saved;
}

// Stored cuts: a bare array while there is one version, {schema,cuts} after.
export function migrateCuts(raw){
  const marked=isObject(raw), from=marked?versionOf(raw):1;
  const cuts=structuredClone(marked?raw.cuts:raw);
  migrateScenes(cuts,from);
  return cuts;
}
export const packCuts=cuts=>SCHEMA===1?cuts:{schema:SCHEMA,cuts};
