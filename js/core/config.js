// The last three are filled in at runtime — `auto` from the cover art, `image`
// from the background photo (see palette.js), `custom` from the user's pickers —
// but they live here so the
// theme row and every THEMES[state.theme] lookup treat them like any other.
export const THEMES = {
  studio: {label:'Studio', bg:'#0F1012', accents:['#F1EEE6','#D9A44A','#6B7078']},
  neon  : {label:'Neon',   bg:'#060713', accents:['#00E7FF','#FF2ED2','#8A5CFF']},
  ember : {label:'Ember',  bg:'#130609', accents:['#FF6A3D','#FF2E63','#FFC15E']},
  soda  : {label:'Soda',   bg:'#0A0E15', accents:['#8BE8FF','#FFB3D9','#C9B8FF']},
  auto  : {label:'Auto',   bg:'#0F1012', accents:['#F1EEE6','#D9A44A','#6B7078'],
           dynamic:'auto', ready:false},
  image : {label:'Image',  bg:'#0F1012', accents:['#F1EEE6','#D9A44A','#6B7078'],
           dynamic:'image', ready:false},
  custom: {label:'Custom', bg:'#101018', accents:['#7FE3FF','#FF7AC8','#FFD166'],
           dynamic:'custom'},
};

export const DEPTH_MODES = ['galaxy','tunnel','shatter'];
export const ART_MODES=['horizon','press','mercury','helix'];
export const MODES = ['bars','orbit','ring','wave','type','silk','knot','alloy','eclipse','crystal',...DEPTH_MODES,...ART_MODES];

// Active-line animations. `word:true` means it needs per-word timings and
// quietly falls back to a plain line on a line that doesn't have them.
// `block:true` can be set as a block anywhere in the frame; the others are laid
// out around the middle and keep to it.
export const LYRIC_ANIMS = {
  none     : {label:'Simple lines',   word:false, block:true},
  phrase   : {label:'Phrase focus',   word:false, block:true},
  depth    : {label:'Depth type',     word:false},
  stills   : {label:'Film titles',    word:false},
  stamp    : {label:'Ink stamp',      word:false},
  mirror   : {label:'Mirror type',    word:false},
  offset   : {label:'Offset type',    word:false},
  poster   : {label:'Kinetic poster', word:false},
  roll     : {label:'Word roll',      word:false},
  satellite: {label:'Satellite',      word:false},
  editorial: {label:'Cover story',    word:false},
  sweep    : {label:'Karaoke sweep',  word:false, block:true},
  pop      : {label:'Word pop',       word:true, block:true},
  reveal   : {label:'Word reveal',    word:true, block:true},
  spotlight: {label:'Spotlight word', word:true, block:true},
  oneword  : {label:'One word only',  word:true, block:true},
};

// Lyric faces. `scale` normalises apparent size — condensed display faces read
// much smaller than a grotesk at the same px — and `active`/`ghost` name the
// weights each family actually ships, so nothing gets synthetically bolded.
export const LYRIC_FONTS = {
  grotesk : {label:'Grotesk', stack:'"Space Grotesk", system-ui, sans-serif', active:700, ghost:500, scale:1},
  anton   : {label:'Anton',   stack:'"Anton", Impact, sans-serif',            active:400, ghost:400, scale:1.08},
  bebas   : {label:'Bebas',   stack:'"Bebas Neue", Impact, sans-serif',       active:400, ghost:400, scale:1.22},
  serif   : {label:'Serif',   stack:'"Playfair Display", Georgia, serif',     active:700, ghost:500, scale:1.02},
  system  : {label:'System',  stack:'system-ui, -apple-system, sans-serif',   active:700, ghost:500, scale:1},
};

export const reduceMotion = matchMedia('(prefers-reduced-motion: reduce)').matches;
