import { reduceMotion } from './config.js';

// Single shared app state, mutated by UI bindings and audio/asset loaders.
export const state = {
  format:'vertical',   // key into FORMATS: vertical 9:16 | wide 16:9
  mode:'bars', theme:'studio',
  director:false,
  visualiser:true,     // false = no spectrum at all, just background + lyrics + overlays
  // Post effects, 0–100, all off by default. Trails and glitch are the two
  // that need a frame buffer; the rest are single draws.
  fxTrails:0, fxZoom:0, fxGlitch:0, fxVignette:0, fxGrain:0,
  typeSource:'title',  // what the Type mode spells out: title | artist | watermark
  flash:true, particles:!reduceMotion, shake:false, card:true,
  artBg:false, customBg:false, wm:true,
  lyrics:true,         // master "show lyrics" switch (only draws when lyrics are loaded)
  safe:false,
  // --- lyric typography ---
  lyrFont:'grotesk',   // key into LYRIC_FONTS
  lyrSize:100,         // 70–140 %, scales the whole stack
  lyrPos:50,           // 0–100, 50 = default height; ±350 px of travel
  lyrOutline:60,       // 0–100 dark outline behind the glyphs (legibility)
  lyrColor:'#FFFFFF',  // active line + sung portion of the karaoke sweep
  lyrThemeColor:false, // true = ignore lyrColor, follow the theme accent
  lyrCaps:false,
  // How the active line animates. Everything past 'sweep' needs word timings
  // and falls back to a plain line without them. See LYRIC_ANIMS.
  lyrAnim:'none',
  // 'syllables' = word lengths only, 'audio' = that, then snapped to onsets
  estimateMode:'audio',
  // Backing values for the Custom theme; mirrored into THEMES.custom on change.
  customAccents:['#7FE3FF','#FF7AC8','#FFD166'],
  customBgColor:'#101018',
  wmText:'VB', title:'', artist:'',
  fileName:'',         // audio file name — keys the hand-sync autosave
  audioFile:null,      // the File itself, for offline onset analysis
  panelW:300,          // console width in px (240–640), dragged by the handle
  studio:false,
  // Which console sections are expanded. Track/Playback/Lyrics are the ones
  // you touch every session; the rest stay folded until wanted.
  openSections:['sec-track','sec-playback','sec-lyrics'],
  recFps:30,           // 30 | 60, capture rate for the video export
  multiExport:false,   // one click makes an MP4 per format, each over its own stretch
  exportVertical:'range', exportWide:'full',   // range | full | skip
  recRange:false,      // true = export only recFrom..recTo instead of the whole track
  recFrom:0, recTo:0,  // seconds
  safeZone:'off',      // off | tiktok | reels | shorts, an overlay on the preview only, 9:16
  sensV:60,            // 0–100, higher = more beats
  bgDarkness:50,       // 0–120, how much the bg image is dimmed (beat flash brightens it)
  shakeIntensity:50,   // 0–100, scales screen-shake displacement (50 = original baseline)
  hasTrack:false,
  art:null,            // effective cover art shown (custom cover, else ID3 tag art, else null)
  tagArt:null,         // Image from ID3 tag, or null
  customArt:null,      // Image uploaded by the user, or null
  useCustomArt:false,  // prefer customArt over tagArt when true
  artBgCanvas:null,    // prerendered blurred album-art background
  customBgCanvas:null, // prerendered custom background
  customBgImage:null,  // source of the above, kept so framing can re-render it
  // Framing for the two uploaded images. fit 'cover' fills and crops,
  // 'contain' fits the whole thing in. zoom is a %, x/y are -100..100 pans.
  // Reset whenever a new image is picked — carrying one image's crop onto
  // the next one is never what was meant.
  bgFit:'cover',    bgZoom:100,    bgX:0,    bgY:0,
  coverFit:'cover', coverZoom:100, coverX:0, coverY:0,
  // How the video is composed around the background photo. All of it belongs to
  // the project, not to a style. Arrays are replaced, never changed in place.
  focus:[],            // point of interest, [x,y] in 0..1 of the upright photo; [] = none
  focusSize:20,        // 5-50, radius of the area kept clear, % of the photo's shorter side
  textVertical:'default', textWide:'default',   // where the lyrics sit, one of PLACES (format.js)
  shadeVertical:false, shadeWide:false,         // a soft shade behind them there
  imagePalette:[],     // the Image theme: [bg, accent, accent, accent] of the photo; [] = none yet
  // The camera over that photo, see render/camera.js. The path belongs to the
  // song; it is replaced, never changed in place.
  photoMove:false, photoAmount:50, photoPath:null,
  photoMode:'off',     // off | image (no visualiser, whatever a style says) | both, see photo-cuts.js
  // Video background. Its own framing rather than sharing the image one —
  // switching between a portrait still and a landscape clip should not carry
  // the crop across. vidRate drives the slow-motion look.
  videoBg:false,
  videoShown:false,    // the loaded clip has a frame to show; with videoBg it covers the photo
  vidFit:'cover',   vidZoom:100,   vidX:0,   vidY:0,
  vidRate:1
};
