import { W, H } from './config.js';
import { state } from './state.js';
import { drawImageFramed } from './utils.js';
import { applyAutoPalette } from './palette.js';

// The two uploaded layers as the renderer wants them: slider units turned
// into the -1..1 / multiplier form drawImageFramed takes.
export const bgFrame    = ()=>({fit:state.bgFit,    zoom:state.bgZoom/100,
                                ox:state.bgX/100,   oy:state.bgY/100});
export const coverFrame = ()=>({fit:state.coverFit, zoom:state.coverZoom/100,
                                ox:state.coverX/100,oy:state.coverY/100});
export const vidFrame    = ()=>({fit:state.vidFit,   zoom:state.vidZoom/100,
                                ox:state.vidX/100,  oy:state.vidY/100});

// Picks the cover art to display (custom upload wins if enabled), rebuilds the
// blurred album-art background, and re-derives the Auto theme from it.
export function refreshArt(){
  const img = (state.useCustomArt && state.customArt) ? state.customArt : state.tagArt;
  state.art = img || null;
  if(img) buildArtBg(img); else state.artBgCanvas = null;
  applyAutoPalette(img || null);
}

// Both backgrounds are prerendered, so a framing change has to redraw them
// from the sources rather than just being picked up on the next frame.
export function reframeBackgrounds(){
  if(state.customBgImage) buildCustomBg(state.customBgImage);
  if(state.art) buildArtBg(state.art);
}

/* The render loop paints these at (-80,-80) across W+160 x H+160 so screen
   shake can never expose an edge. Building them at exactly W x H therefore
   meant they were drawn 15% wider and 8% taller than they were made — a real,
   if subtle, stretch on every custom and album-art background. They're built
   at the overscan size instead, so the blit is 1:1. */
export const OVERSCAN = 80;
const BW = W + OVERSCAN*2, BH = H + OVERSCAN*2;

// Fades the lower part of a prerendered background so the song card has
// something to sit on. Positioned against the visible frame, not the overscan.
function footerFade(b, alpha){
  const from = OVERSCAN + H*0.6;
  const g = b.createLinearGradient(0,from,0,OVERSCAN+H);
  g.addColorStop(0,'rgba(0,0,0,0)');
  g.addColorStop(1,`rgba(0,0,0,${alpha})`);
  b.fillStyle = g;
  b.fillRect(0,from,BW,BH-from);
}

// Prerender a blurred background from album art.
// Dimming is NOT baked in — it's applied live in the render loop so the
// "Background darkness" slider and beat-flash brightening work in real time.
export function buildArtBg(img){
  const bg = document.createElement('canvas');
  bg.width = BW; bg.height = BH;
  const b = bg.getContext('2d');

  // Downscale-upscale for a cheap universal blur
  const tiny = document.createElement('canvas');
  tiny.width = 27; tiny.height = 48;
  const t = tiny.getContext('2d');
  // Same framing as the cover itself, so reframing the art doesn't leave the
  // blurred backdrop showing a part of the picture you cropped away.
  drawImageFramed(t,img,0,0,tiny.width,tiny.height,coverFrame());

  b.imageSmoothingEnabled = true;
  b.imageSmoothingQuality = 'high';
  if('filter' in b) b.filter = 'blur(18px)';
  b.drawImage(tiny,0,0,BW,BH);
  b.filter = 'none';
  footerFade(b,0.55);

  state.artBgCanvas = bg;
}

// Prerender the uploaded background under its framing, extra dark near the
// card. Same live-dimming rule as buildArtBg.
export function buildCustomBg(img){
  state.customBgImage = img;      // kept so the framing sliders can re-render
  const c = document.createElement('canvas');
  c.width = BW; c.height = BH;
  const b = c.getContext('2d');
  // 'contain' can leave the frame bare; the theme colour behind it shows through
  drawImageFramed(b,img,OVERSCAN,OVERSCAN,W,H,bgFrame());
  footerFade(b,0.5);
  state.customBgCanvas = c;
}
