import { G, W, H, OW as BW, OH as BH, OVERSCAN, placeKey } from '../core/format.js';
import { state } from '../core/state.js';
import { drawImageFramed, idle } from '../core/utils.js';
import { applyAutoPalette } from './palette.js';
import { photoFrame, cameraFrame } from './photo.js';
import { MOST } from './camera.js';
import { blurring } from './photo-cuts.js';

// The cover and the video as the renderer wants them: slider units turned
// into the -1..1 / multiplier form drawImageFramed takes.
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
   at the overscan size instead, so the blit is 1:1.

   That size is the format's. Each is built for the frame of the moment, and a
   frame in the other format gets a copy of its own from the same source and
   framing, made when first drawn and kept as long as the original: switching
   back and forth costs nothing, and neither format shows the other's crop. */
const remake = new WeakMap(), copies = new WeakMap();
function prerender(draw){
  const bg = draw();
  remake.set(bg,draw);
  return bg;
}
export function fitted(bg){
  if(bg.width===BW && bg.height===BH) return bg;
  if(!copies.has(bg)) copies.set(bg,remake.get(bg)());
  return copies.get(bg);
}
/* For a stage about to show the format `name` for the length of an export: call
   the result afterwards, and what was made for that format alone is let go of. */
export function lendLayers(name){
  const undo = [state.customBgCanvas,state.artBgCanvas].filter(Boolean).map(bg=>{
    const copy = copies.has(bg), made = movers.get(bg)?.made, had = made && name in made;
    return ()=>{
      if(!copy) copies.delete(bg);
      if(made && !had){ made[name]?.close(); delete made[name]; }
    };
  });
  return ()=>undo.forEach(run=>run());
}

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
  const frame = coverFrame();
  state.artBgCanvas = prerender(()=>artBackground(img,frame));
}
function artBackground(img, frame){
  const bg = document.createElement('canvas');
  bg.width = BW; bg.height = BH;
  const b = bg.getContext('2d');

  // Downscale-upscale for a cheap universal blur
  const tiny = document.createElement('canvas');
  [tiny.width,tiny.height] = W<H ? [27,48] : [48,27];
  const t = tiny.getContext('2d');
  // Same framing as the cover itself, so reframing the art doesn't leave the
  // blurred backdrop showing a part of the picture you cropped away.
  drawImageFramed(t,img,0,0,tiny.width,tiny.height,frame);

  b.imageSmoothingEnabled = true;
  b.imageSmoothingQuality = 'high';
  if('filter' in b) b.filter = 'blur(18px)';
  b.drawImage(tiny,0,0,BW,BH);
  b.filter = 'none';
  footerFade(b,0.55);

  return bg;
}

/* A blurred copy of the picture across the whole canvas, drawn before the
   framed one so there is always something behind it.

   Without this the framed draw covered only the visible W x H rect and left
   the overscan margin transparent, so screen shake slid the bare theme colour
   into the frame — precisely what the overscan exists to prevent. A cover-fit
   image hid it only on the axis where it happened to overflow its box, which
   meant the worst case was a 9:16 background: the one aspect ratio this app is
   built around, leaking on all four sides.

   Always cover-fit, whatever the user picked. Honouring a 'contain' choice
   here would letterbox the underlay too and leave the margin transparent all
   over again — the underlay's whole job is to have no edges. Zoom and pan do
   carry over, so the colours meeting the frame edge are the ones actually next
   to it; cover at zoom >= 1 (the slider's floor) always fills.

   Same downscale-then-upscale blur as buildArtBg, sized to the overscan canvas
   rather than the visible frame so the thumbnail isn't stretched on the way
   back up.

   Drawn past every edge by BLUR_BLEED. A blur softens the edges of the region
   it is applied to, not just its contents, so drawing it flush left the outer
   44 px of the margin partly transparent — alpha 66/255 in the corners — and
   the theme colour still showed through, faintly, exactly where this is meant
   to stop it. Pushing the soft edge outside the canvas is what makes the
   margin genuinely opaque. The bleed is comfortably over 3 standard deviations
   of the 18 px blur, which is where a Gaussian has nothing left to give. */
const BLUR_PX = 18;
const BLUR_BLEED = BLUR_PX * 4;
function blurredUnderlay(b, img, frame){
  const th = 48, tw = Math.round(th * BW / BH);
  const tiny = document.createElement('canvas');
  tiny.width = tw; tiny.height = th;
  drawImageFramed(tiny.getContext('2d'), img, 0, 0, tw, th, {
    fit  :'cover',
    zoom :Math.max(1, frame.zoom || 1),
    ox   :frame.ox,
    oy   :frame.oy
  });
  b.save();
  b.imageSmoothingEnabled = true;
  b.imageSmoothingQuality = 'high';
  if('filter' in b) b.filter = `blur(${BLUR_PX}px)`;
  b.drawImage(tiny, -BLUR_BLEED, -BLUR_BLEED,
                    BW + BLUR_BLEED*2, BH + BLUR_BLEED*2);
  b.restore();
}

// Prerender the uploaded background under its framing, extra dark near the
// card. Same live-dimming rule as buildArtBg.
export function buildCustomBg(img){
  state.customBgImage = img;      // kept so the framing sliders can re-render
  state.customBgCanvas = composeBg(img);
}
/* The photo composed as it is now, but for what `over` says of the places of the
   lyrics. For a preview of a suggestion the project's own stays as it is. */
export function composeBg(img, over={}){
  // As composed now. The crop itself waits for the format it is drawn in.
  const settings = {fit:state.bgFit, zoom:state.bgZoom, x:state.bgX, y:state.bgY,
    focus:state.focus, focusSize:state.focusSize};
  const at = name=>over[placeKey(name)] ?? state[placeKey(name)];
  const places = {vertical:at('vertical'), wide:at('wide')};
  const size = {width:img.naturalWidth||img.width, height:img.naturalHeight||img.height};
  const compose = ()=>photoFrame(size,settings,G,places[G.name]);
  const bg = prerender(()=>customBackground(img, compose()));
  movers.set(bg, {made:{}, make:()=>
    movingLayers(img, size, compose(), cameraFrame(size,settings,G,places[G.name]))});
  return bg;
}
// Lets go of what a composed photo holds besides itself, when it is not to be drawn again.
export function closeBg(bg){
  for(const layers of Object.values(movers.get(bg)?.made ?? {})) layers.close();
  movers.delete(bg);
}

/* What a moving camera draws instead of the finished canvas, for the format of
   the moment: the blurred fill, a copy of as much of the photo as the camera can
   ever bring into view, taken from the original so that nothing is enlarged
   twice, and what cameraRoom() takes. Made when first drawn and gone with the
   background it belongs to. So are the blurred copies a focus pull needs. */
const movers = new WeakMap();
export function cameraLayers(bg){
  const mover = movers.get(bg);
  return mover.made[G.name] ??= mover.make();
}
function canvas(width, height){
  const c = document.createElement('canvas');
  c.width = width; c.height = height;
  return c;
}
// Out of focus, in frame px. Small, as there is no detail in them.
const SOFT = [{sigma:6, short:360}, {sigma:20, short:180}];
// In steps of a few ms each, as together they would hold up a frame or more.
function* softCopy(copy, w, h, {sigma, short}){
  const k = short/Math.min(W,H);
  const soft = canvas(Math.max(1,Math.round(w*k)), Math.max(1,Math.round(h*k)));
  const c = soft.getContext('2d',{willReadFrequently:true});
  c.imageSmoothingQuality = 'high';
  c.drawImage(copy, 0, 0, soft.width, soft.height);
  const pixels = c.getImageData(0, 0, soft.width, soft.height);
  yield* blurring(pixels.data, soft.width, soft.height, sigma*k);
  c.putImageData(pixels, 0, 0);
  return soft;
}
/* The blurred copies of `copy`. warm() makes them when the page has time to spare,
   for a focus pull still to come; soft() finishes whatever is left of that. */
function softCopies(copy, w, h){
  let soft, warming;
  const work = (function*(){
    const all = [];
    for(const kind of SOFT) all.push(yield* softCopy(copy, w, h, kind));
    return all;
  })();
  const step = ()=>{ const {done,value} = work.next(); if(done) soft = value; };
  const slice = ()=>{ if(!soft) step(); if(!soft) idle(slice); };
  return {
    soft(){ while(!soft) step(); return soft; },
    warm(){ if(!warming){ warming = true; idle(slice); } }
  };
}
/* A finished layer for a take, and whether no pixel of it lets anything through. A
   take reads every frame of the stage back, which makes browsers draw that in memory.
   There a canvas is copied, or fetched from the graphics card, each time it is drawn,
   as it might have changed. A bitmap can't. */
function inMemory(layer){
  const {width,height} = layer, off = globalThis.OffscreenCanvas && new OffscreenCanvas(width,height);
  const copy = off || canvas(width,height), c = copy.getContext('2d',{willReadFrequently:true});
  c.drawImage(layer,0,0);
  const {data} = c.getImageData(0,0,width,height);
  let opaque = true;
  for(let i=3;i<data.length && opaque;i+=4) opaque = data[i]===255;
  return {copy:off?off.transferToImageBitmap():copy, opaque};
}
function movingLayers(img, size, frame, room){
  const fill = canvas(BW, BH);
  blurredUnderlay(fill.getContext('2d'), img, frame);

  const {rect:{x:dx,y:dy,w:dw,h:dh}, scale} = room, contain = frame.fit==='contain';
  // Pushing in only narrows what is seen; a photo shrunk to fit shows more.
  const reach = contain ? MOST : 1;
  const span = (from, length, side)=>{
    const half = (side/2+OVERSCAN)*reach, lo = Math.max(from, side/2-half);
    return [lo, Math.min(from+length, side/2+half)-lo];
  };
  const [x,w] = span(dx,dw,W), [y,h] = span(dy,dh,H);
  const k = Math.min(1, scale*(contain ? 1 : MOST));     // copy px per photo px
  const copy = canvas(Math.ceil(w/scale*k), Math.ceil(h/scale*k));
  const c = copy.getContext('2d');
  c.imageSmoothingQuality = 'high';
  c.drawImage(img, (x-dx)/scale, (y-dy)/scale, w/scale, h/scale, 0, 0, copy.width, copy.height);

  return {fill, copy, part:{x,y,w,h}, ...softCopies(copy,w,h),
    // For a take, on its first frame. `solid` then says that nothing shows through the photo.
    readied:false, solid:false, ready(){
      if(this.readied) return;
      this.readied = true;
      this.fill = inMemory(this.fill).copy;
      ({copy:this.copy,opaque:this.solid} = inMemory(this.copy));
    },
    // The bitmaps would otherwise wait for the garbage collector. Not to be drawn again.
    close(){ for(const layer of [this.fill,this.copy]) layer.close?.(); }, room};
}
function customBackground(img, frame){
  const c = document.createElement('canvas');
  c.width = BW; c.height = BH;
  const b = c.getContext('2d');
  // Fills the overscan margin, and — since 'contain' deliberately doesn't fill
  // the frame either — the letterbox bars, which used to show the theme colour.
  blurredUnderlay(b, img, frame);
  drawImageFramed(b,img,OVERSCAN,OVERSCAN,W,H,frame);
  footerFade(b,0.5);
  return c;
}
