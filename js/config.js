// Canvas dimensions (9:16, TikTok/Reels native)
export const W = 1080;
export const H = 1920;

export const THEMES = {
  studio: {label:'Studio', bg:'#0F1012', accents:['#F1EEE6','#D9A44A','#6B7078']},
  neon  : {label:'Neon',   bg:'#060713', accents:['#00E7FF','#FF2ED2','#8A5CFF']},
  ember : {label:'Ember',  bg:'#130609', accents:['#FF6A3D','#FF2E63','#FFC15E']},
  soda  : {label:'Soda',   bg:'#0A0E15', accents:['#8BE8FF','#FFB3D9','#C9B8FF']},
};

export const MODES = ['bars','orbit','ring'];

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
