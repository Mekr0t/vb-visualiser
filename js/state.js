import { reduceMotion } from './config.js';

// Single shared app state, mutated by UI bindings and audio/asset loaders.
export const state = {
  mode:'bars', theme:'studio',
  flash:true, particles:!reduceMotion, shake:false, card:true,
  artBg:false, customBg:false, wm:true,
  lyrics:true,         // master "show lyrics" switch (only draws when lyrics are loaded)
  safe:false,
  wmText:'VB', title:'', artist:'',
  fileName:'',         // audio file name — keys the hand-sync autosave
  sensV:60,            // 0–100, higher = more beats
  bgDarkness:50,       // 0–120, how much the bg image is dimmed (beat flash brightens it)
  shakeIntensity:50,   // 0–100, scales screen-shake displacement (50 = original baseline)
  hasTrack:false,
  art:null,            // effective cover art shown (custom cover, else ID3 tag art, else null)
  tagArt:null,         // Image from ID3 tag, or null
  customArt:null,      // Image uploaded by the user, or null
  useCustomArt:false,  // prefer customArt over tagArt when true
  artBgCanvas:null,    // prerendered blurred album-art background
  customBgCanvas:null  // prerendered custom background
};
