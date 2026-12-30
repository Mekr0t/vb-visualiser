/*
  The two shapes a video can have, and where everything sits in each.

  A project's choice is state.format. `W`, `H` and `G` describe the frame being
  drawn right now: the stage's, or for the length of one inFrame() call that of
  a preview. They are live bindings, so read them where you draw and keep
  nothing derived from them without keying it by G.name.

  All composition lives in the two tables below. The scenes themselves (art.js,
  depth.js, sculpture.js, optics.js) and the display lettering are laid out in
  the vertical frame's coordinates and scaled into the wide one as a whole, so
  they keep their proportions.
*/

// How far everything behind the visual reaches past the frame on each side, so
// screen shake can never expose an edge.
export const OVERSCAN=80;

/* `visual(lyricsOn)`  centre height of each mode, with its sizes. `k` scales a
                       scene drawn for the vertical frame.
   `bars`              columns of the Bars mode; the names below likewise.
   `silk`, `horizon`   how far these two reach past the frame or their drawing,
                       enough for the camera to pull back without showing their
                       ends.
   `edge`              lyric ink stays this far inside the sides of the frame: a
                       word too wide for that shrinks, see render.js.
   `flash`, `zoom`, `shake`  radius of the beat flash, strength of the two punches.
   `text`              the lyric stack: baseline at lyrPos 50, pixels per step of
                       lyrPos, widest line, and the lowest its ink may reach. A
                       long line takes more rows rather than shrink below
                       `readable`, in pixels of the frame.
   `display`           the lettering of the big animations, drawn around
                       (540,1370) of the vertical frame and mapped by lettering()
                       in render.js. All its numbers are in those coordinates.
   `blocks`            the lyric stack composed around a photo, see PLACES: middle
                       and widest line, baseline at lyrPos 50, and where in the
                       frame (0..1) the photo's point of interest goes.
   `depth`             Depth type: the word orbiting the visual and its line. */
// The places of the lyrics over a photo. `default` is the format's own `text`.
export const PLACES=['default','bottom','center','top','left','right'];

const vertical={
  name:'vertical', label:'9:16', W:1080, H:1920,
  visual:lyricsOn=>lyricsOn ? {
    horizon:{cy:705},press:{cy:690},mercury:{cy:672},helix:{cy:645},
    knot:{cy:650}, alloy:{cy:650},
    eclipse:{cy:700}, crystal:{cy:688},
    galaxy:{cy:660}, tunnel:{cy:655}, shatter:{cy:650},
    silk :{cy:720},
    bars :{cy:640, amp:420},
    orbit:{cy:680, r0:225, disc:172, len:235},
    ring :{cy:680, base:265, amp:118},
    wave :{cy:660, amp:300},
    type :{cy:600, size:150, band:280},
  } : {
    horizon:{cy:932},press:{cy:885},mercury:{cy:865},helix:{cy:860},
    knot:{cy:855}, alloy:{cy:855},
    eclipse:{cy:890}, crystal:{cy:850},
    galaxy:{cy:860}, tunnel:{cy:840}, shatter:{cy:850},
    silk :{cy:900},
    bars :{cy:810, amp:620},
    orbit:{cy:830, r0:280, disc:218, len:300},
    ring :{cy:830, base:330, amp:150},
    wave :{cy:820, amp:430},
    type :{cy:790, size:215, band:430},
  },
  bars:56,
  silk:{beyond:48, glow:740}, horizon:{half:1280, sky:670, top:-800, bottom:700},
  flash:1200, zoom:.14, shake:1, edge:32,
  text:{base:1370, step:7, maxW:880, readable:40, floor:()=>Infinity, slide:46, lift:1, word:150,
    phrase:{size:108, max:154, rows:3, floor:card=>card?1570:1840}},
  blocks:{
    bottom:{cx:540, w:880, y:1370, subject:[.5,.38]},
    center:{cx:540, w:880, y:960,  subject:[.5,.5]},
    top   :{cx:540, w:880, y:430,  subject:[.5,.62]},
    left  :{cx:324, w:520, y:960,  subject:[.72,.5]},
    right :{cx:756, w:520, y:960,  subject:[.28,.5]}},
  display:{k:1, maxW:880, solo:834, pair:772,
    kinetic:card=>card?1310:1580, spatial:card=>card?1390:1630,
    artMin:1060, artMax:()=>1530,
    titleW:948, title:(cy,wm)=>Math.max(wm?354:298,cy-342)},
  depth:{k:1, maxW:820, rise:cy=>Math.min(345,cy-300), drop:(cy,dy)=>380+dy*.6,
    line:(dy,card)=>Math.min(card?1410:1590,Math.max(1200,1370+dy*.68))},
  card:{x:80, y:1600, w:920, h:230, r:32, pad:32, art:166, artR:22, hole:[26,7], text:230,
    title:[46,88], artist:[32,136], bar:[172,10,9], time:[26,214]},
  mark:{dot:[92,106], text:[116,120]}
};

// The lowest a lyric's ink may reach: above the song card, or the bottom margin.
const FLOOR=card=>card?900:1030;
const K=.72;
const floor=card=>1370+(FLOOR(card)-770)/K;      // the same in lettering coordinates
const wide={
  // A single word longer than the line shrinks to it. The vertical frame lets it
  // run past the line, as far as `edge`.
  name:'wide', squeeze:true, label:'16:9', W:1920, H:1080,
  visual:lyricsOn=>lyricsOn ? {
    horizon:{cy:455, k:1},press:{cy:330, k:.68},mercury:{cy:330, k:.63},helix:{cy:315, k:.50},
    knot:{cy:330, k:.63}, alloy:{cy:330, k:.63},
    eclipse:{cy:350, k:.95}, crystal:{cy:335, k:.62},
    galaxy:{cy:345, k:.85}, tunnel:{cy:310, k:1.2}, shatter:{cy:335, k:.8},
    silk :{cy:370, k:.65},
    bars :{cy:350, amp:275},
    orbit:{cy:345, r0:165, disc:127, len:180},
    ring :{cy:345, base:200, amp:92},
    wave :{cy:350, amp:250},
    type :{cy:345, size:215, band:380},
  } : {
    horizon:{cy:560, k:1.1},press:{cy:510, k:.88},mercury:{cy:530, k:.98},helix:{cy:530, k:.84},
    knot:{cy:530, k:.98}, alloy:{cy:530, k:.98},
    eclipse:{cy:530, k:1.25}, crystal:{cy:530, k:.95},
    galaxy:{cy:530, k:1.2}, tunnel:{cy:540, k:1.35}, shatter:{cy:530, k:1.1},
    silk :{cy:540, k:.9},
    bars :{cy:500, amp:420},
    orbit:{cy:530, r0:240, disc:186, len:250},
    ring :{cy:530, base:290, amp:130},
    wave :{cy:500, amp:380},
    type :{cy:500, size:330, band:560},
  },
  bars:96,
  silk:{beyond:44, glow:1100}, horizon:{half:1900, sky:1000, top:-1150, bottom:950},
  // The same shove towards the sides as in the vertical frame, and no more, or
  // the card and the watermark would leave the picture.
  flash:1400, zoom:.075, shake:.6, edge:32,
  text:{base:770, step:5, maxW:1440, readable:30, floor:FLOOR, slide:24, lift:.5, word:118,
    phrase:{size:84, max:120, rows:2, floor:FLOOR}},
  blocks:{
    bottom:{cx:960,  w:1440, y:770, subject:[.5,.4]},
    center:{cx:960,  w:1200, y:540, subject:[.5,.5]},
    top   :{cx:960,  w:1440, y:270, subject:[.5,.62]},
    left  :{cx:456,  w:720,  y:520, subject:[.7,.5]},
    right :{cx:1464, w:720,  y:520, subject:[.3,.5]}},
  display:{k:K, maxW:1440/K, solo:1300/K, pair:1040/K,
    kinetic:card=>floor(card)-205, spatial:card=>floor(card)-185,
    artMin:1060, artMax:(card,half)=>floor(card)-half,
    titleW:1600, title:()=>265},
  depth:{k:.66, maxW:1300, rise:()=>330, drop:(cy,dy)=>(590-cy)/.66+dy*.4,
    line:(dy,card,rest)=>Math.min(FLOOR(card)-rest,Math.max(700,770+dy*.68))},
  card:{x:72, y:924, w:600, h:112, r:22, pad:14, art:84, artR:14, hole:[14,4], text:116,
    title:[32,44], artist:[22,73], bar:[88,7,6], time:[20,73]},
  mark:{dot:[82,76], text:[106,90]}
};

export const FORMATS={vertical,wide};
// The keys of state that hold a format's own composition.
export const placeKey=name=>name==='wide'?'textWide':'textVertical';
export const shadeKey=name=>name==='wide'?'shadeWide':'shadeVertical';

export let W, H, G;
// The rectangle the backgrounds are painted into, at (-OVERSCAN,-OVERSCAN).
export let OW, OH;
export function setFrame(name){
  G=FORMATS[name]??vertical;
  ({W,H}=G);
  OW=W+OVERSCAN*2; OH=H+OVERSCAN*2;
}
setFrame('vertical');

// Runs the synchronous `draw` with another frame, for a preview or a picture.
export function inFrame(name,draw){
  const was=G.name;
  if(name===was) return draw();
  setFrame(name);
  try{ return draw(); }
  finally{ setFrame(was); }
}

// Gives a preview canvas the shape of a format, `short` pixels on its short
// side. Resizing clears it, so only when that changes.
export function fitCanvas(canvas,name,short){
  const {W:w,H:h}=FORMATS[name]??vertical, k=short/Math.min(w,h);
  const width=Math.round(w*k), height=Math.round(h*k);
  if(canvas.width!==width || canvas.height!==height) Object.assign(canvas,{width,height});
}
