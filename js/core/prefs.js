import { MODES, THEMES, LYRIC_FONTS, LYRIC_ANIMS } from './config.js';
import { state } from './state.js';
import { ZONES } from '../ui/safezones.js';
import { FORMATS } from './format.js';
import { CHOICES } from '../export/batch.js';

/*
  Settings persistence.

  Only what describes how the app looks and behaves. Deliberately excluded:
  - per-track data (title, artist, file name, cover art) — belongs to a song,
    not to the app
  - the lyric sync offset, which is an alignment for one particular file and
    would be actively wrong to reapply to the next one
  - anything backed by an uploaded image (custom background, custom cover):
    the file can't survive a reload, so restoring the toggle would leave a
    switch that's on with nothing behind it

  Everything is validated on the way in. A stale or hand-edited entry must not
  be able to wedge the app — an unknown theme name would throw on every frame.
*/

const KEY='vb.prefs.v1';

export const KEYS=[
  'format',
  'mode','theme','visualiser','flash','particles','shake','card','artBg','wm','safe','lyrics',
  'sensV','bgDarkness','shakeIntensity','wmText','recFps','panelW','safeZone',
  'multiExport','exportVertical','exportWide',
  'fxTrails','fxZoom','fxGlitch','fxVignette','fxGrain','typeSource',
  'lyrFont','lyrSize','lyrPos','lyrOutline','lyrColor','lyrThemeColor','lyrCaps','lyrAnim',
  'customAccents','customBgColor','openSections','estimateMode','director','studio'
];

const isHex=v=>typeof v==='string' && /^#[0-9a-f]{6}$/i.test(v);

const num=(lo,hi)=>Object.assign(
  v=>typeof v==='number' && isFinite(v) && v>=lo && v<=hi,
  {schema:{type:'number',minimum:lo,maximum:hi}}
);

// Booleans are covered by the typeof check in loadPrefs; these are the ones
// where the wrong value would break something rather than just look odd.
const VALID={
  format:        v=>Object.hasOwn(FORMATS,v),
  mode:          v=>MODES.includes(v),
  theme:         v=>Object.prototype.hasOwnProperty.call(THEMES,v),
  lyrFont:       v=>Object.prototype.hasOwnProperty.call(LYRIC_FONTS,v),
  lyrAnim:       v=>Object.prototype.hasOwnProperty.call(LYRIC_ANIMS,v),
  estimateMode:  v=>v==='syllables'||v==='audio',
  typeSource:    v=>v==='title'||v==='artist'||v==='watermark',
  lyrColor:      isHex,
  customBgColor: isHex,
  customAccents: v=>Array.isArray(v) && v.length===3 && v.every(isHex),
  // Ids only; unknown ones are harmless (they just match no section) but a
  // non-array here would break the open/closed pass on boot.
  openSections:  v=>Array.isArray(v) && v.every(s=>typeof s==='string'),
  wmText:        v=>typeof v==='string' && v.length<=40,
  recFps:        v=>v===30||v===60,
  safeZone:      v=>v==='off'||Object.hasOwn(ZONES,v),
  exportVertical:v=>CHOICES.includes(v),
  exportWide:    v=>CHOICES.includes(v),
  panelW:        num(240,640),
  sensV:         num(0,100),
  bgDarkness:    num(0,150),
  shakeIntensity:num(0,100),
  lyrSize:       num(70,140),
  lyrPos:        num(0,100),
  lyrOutline:    num(0,100),
  fxTrails:      num(0,100),
  fxZoom:        num(0,100),
  fxGlitch:      num(0,100),
  fxVignette:    num(0,100),
  fxGrain:       num(0,100),
};

// Automation uses the same rules as persistence, but fails the entire patch.
// Never partially apply a Director response or allow arbitrary state mutation.
export function validateSettings(settings){
  if(!settings || typeof settings!=='object' || Array.isArray(settings))
    throw new TypeError('Settings must be an object');
  const errors=[];
  for(const [key,value] of Object.entries(settings)){
    if(!KEYS.includes(key)) errors.push(`Unknown setting: ${key}`);
    else if(typeof value!==typeof state[key] || (VALID[key] && !VALID[key](value)))
      errors.push(`Invalid setting: ${key}`);
  }
  if(errors.length) throw new TypeError(errors.join('; '));
  return settings;
}

export function applySettings(settings){
  validateSettings(settings);
  Object.assign(state,settings);
}

// A deliberately smaller creative surface than all persisted UI preferences.
export function directorSchema(){
  const enums={mode:MODES,theme:Object.keys(THEMES),lyrFont:Object.keys(LYRIC_FONTS),
    lyrAnim:Object.keys(LYRIC_ANIMS)};
  const keys=['mode','theme','lyrFont','lyrAnim','visualiser','flash','particles','shake',
    'card','artBg','lyrics','sensV','bgDarkness','shakeIntensity','fxTrails','fxZoom',
    'fxGlitch','fxVignette','fxGrain','lyrSize','lyrPos','lyrOutline','lyrColor',
    'lyrThemeColor','lyrCaps'];
  const properties=Object.fromEntries(keys.map(key=>[key,
    enums[key] ? {type:'string',enum:enums[key].filter(v=>v!=='custom' && v!=='image')} :
    VALID[key]?.schema || (key==='lyrColor' ? {type:'string',pattern:'^#[0-9a-fA-F]{6}$'} :
    {type:typeof state[key]})]));
  return {type:'object',properties,required:keys,additionalProperties:false};
}

// Applies saved settings onto `state` before any UI wiring runs, so the
// existing "force the DOM back in line with state" code picks them up for
// free. Returns true if anything was restored.
export function loadPrefs(){
  let saved=null;
  try{ saved=JSON.parse(localStorage.getItem(KEY)||'null'); }catch(_){}
  if(!saved || typeof saved!=='object') return false;

  let applied=0;
  for(const k of KEYS){
    if(!Object.prototype.hasOwnProperty.call(saved,k)) continue;
    const val=saved[k];
    if(typeof val!==typeof state[k]) continue;      // shape drift between versions
    if(VALID[k] && !VALID[k](val)) continue;
    state[k]=val;
    applied++;
  }
  // The karaoke sweep used to be its own checkbox; carry an old saved one
  // over to the animation picker that replaced it.
  if(saved.sweep===true && !Object.prototype.hasOwnProperty.call(saved,'lyrAnim')){
    state.lyrAnim='sweep';
    applied++;
  }
  return applied>0;
}

export function currentPrefs(){
  return Object.fromEntries(KEYS.map(k=>[k,state[k]]));
}
export function savePrefs(){
  try{
    localStorage.setItem(KEY,JSON.stringify(currentPrefs()));
  }catch(_){/* private mode or quota — settings just won't stick */}
}

// Controls fire input events continuously while dragging, so coalesce.
let timer=null;
export function queueSavePrefs(){
  clearTimeout(timer);
  timer=setTimeout(savePrefs,300);
}

export function clearPrefs(){
  clearTimeout(timer);
  try{ localStorage.removeItem(KEY); }catch(_){}
}
