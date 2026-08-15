import { W, H } from './config.js';
import { state } from './state.js';
import { applyAutoPalette } from './palette.js';

// Picks the cover art to display (custom upload wins if enabled), rebuilds the
// blurred album-art background, and re-derives the Auto theme from it.
export function refreshArt(){
  const img = (state.useCustomArt && state.customArt) ? state.customArt : state.tagArt;
  state.art = img || null;
  if(img) buildArtBg(img); else state.artBgCanvas = null;
  applyAutoPalette(img || null);
}

// Prerender a blurred cover-fit background from album art.
// Dimming is NOT baked in — it's applied live in the render loop so the
// "Background darkness" slider and beat-flash brightening work in real time.
export function buildArtBg(img){
  const bg = document.createElement('canvas');
  bg.width = W; bg.height = H;
  const b = bg.getContext('2d');

  // Downscale-upscale for a cheap universal blur
  const tiny = document.createElement('canvas');
  tiny.width = 27; tiny.height = 48;
  const t = tiny.getContext('2d');
  const s = Math.max(tiny.width/img.width, tiny.height/img.height);
  const dw = img.width*s, dh = img.height*s;
  t.drawImage(img,(tiny.width-dw)/2,(tiny.height-dh)/2,dw,dh);

  b.imageSmoothingEnabled = true;
  b.imageSmoothingQuality = 'high';
  if('filter' in b) b.filter = 'blur(18px)';
  b.drawImage(tiny,0,0,W,H);
  b.filter = 'none';
  const g = b.createLinearGradient(0,H*0.6,0,H);
  g.addColorStop(0,'rgba(0,0,0,0)');
  g.addColorStop(1,'rgba(0,0,0,0.55)');
  b.fillStyle = g;
  b.fillRect(0,H*0.6,W,H*0.4);

  state.artBgCanvas = bg;
}

// Prerender custom background: cover-fit, extra dark near the card.
// Same live-dimming rule as buildArtBg.
export function buildCustomBg(img){
  const c = document.createElement('canvas');
  c.width = W; c.height = H;
  const b = c.getContext('2d');
  const s = Math.max(W/img.width, H/img.height);
  const dw = img.width*s, dh = img.height*s;
  b.drawImage(img,(W-dw)/2,(H-dh)/2,dw,dh);
  const g = b.createLinearGradient(0,H*0.6,0,H);
  g.addColorStop(0,'rgba(0,0,0,0)');
  g.addColorStop(1,'rgba(0,0,0,0.5)');
  b.fillStyle = g;
  b.fillRect(0,H*0.6,W,H*0.4);
  state.customBgCanvas = c;
}
