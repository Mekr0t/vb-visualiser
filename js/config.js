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

export const reduceMotion = matchMedia('(prefers-reduced-motion: reduce)').matches;
