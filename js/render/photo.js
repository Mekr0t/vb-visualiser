/*
  The background photo as a composition: where it is cropped around the point of
  interest and where the lyrics have room beside it.

  Only analyse() touches the DOM, and the layout tables arrive as arguments, so
  node can test the rest. A `size` is the upright photo's {width,height},
  `settings` are {fit,zoom,x,y,focus,focusSize} in the units of state, and a
  `format` is one of FORMATS.
*/
import {RESERVE,GUESS} from './camera.js';

const clamp=(v,lo,hi)=>Math.min(hi,Math.max(lo,v));

const GRID=32, SAMPLE=256;     // cells each way, and the longest side they are read from

/* ---------------- what is in the picture ---------------- */

// Mean luminance and edge density per cell, all 0..1.
export function analysePixels(data,width,height){
  const luma=new Float32Array(width*height);
  for(let i=0;i<luma.length;i++)
    luma[i]=(data[i*4]*.299+data[i*4+1]*.587+data[i*4+2]*.114)/255;
  const lum=new Float32Array(GRID*GRID), edge=new Float32Array(GRID*GRID);
  // A side shorter than the grid gives neighbouring cells the same pixel.
  const span=(i,length)=>{
    const from=Math.floor(i*length/GRID);
    return [from,Math.max(from+1,Math.floor((i+1)*length/GRID))];
  };
  let sum=0, squares=0;
  for(let row=0;row<GRID;row++) for(let col=0;col<GRID;col++){
    const [x0,x1]=span(col,width), [y0,y1]=span(row,height);
    let l=0, e=0;
    for(let y=y0;y<y1;y++) for(let x=x0;x<x1;x++){
      const i=y*width+x, at=luma[i];
      l+=at;
      e+=(x+1<width?Math.abs(luma[i+1]-at):0)+(y+1<height?Math.abs(luma[i+width]-at):0);
    }
    const n=(x1-x0)*(y1-y0), cell=row*GRID+col;
    lum[cell]=l/n; edge[cell]=e/n;
    sum+=l/n; squares+=(l/n)**2;
  }
  const brightness=sum/lum.length;
  return {lum,edge,brightness,contrast:Math.sqrt(Math.max(0,squares/lum.length-brightness**2))};
}

// Kept by image, so a result can never belong to another picture.
const analysed=new WeakMap();
// Null when the pixels can't be read.
export function analyse(img){
  if(!analysed.has(img)){
    let found=null;
    try{
      const width=img.naturalWidth||img.width, height=img.naturalHeight||img.height;
      const k=Math.min(1,SAMPLE/Math.max(width,height));
      const c=document.createElement('canvas');
      c.width=Math.max(1,Math.round(width*k)); c.height=Math.max(1,Math.round(height*k));
      const x=c.getContext('2d',{willReadFrequently:true});
      x.imageSmoothingQuality='high';
      x.drawImage(img,0,0,c.width,c.height);
      found=analysePixels(x.getImageData(0,0,c.width,c.height).data,c.width,c.height);
    }catch{}
    analysed.set(img,found);
  }
  return analysed.get(img);
}

/* ---------------- the crop ---------------- */

// The lyric stack of a place; the format's own for 'default'.
const blockFor=(format,place)=>format.blocks[place]??
  {cx:format.W/2,w:format.text.maxW,y:format.text.base,subject:[.5,.5]};

// Where drawImageFramed() puts the photo in a W x H frame.
export function placed(size,frame,{W,H}){
  const s=(frame.fit==='contain'?Math.min:Math.max)(W/size.width,H/size.height)*frame.zoom;
  const dw=size.width*s, dh=size.height*s;
  const at=(length,drawn,pan)=>(length-drawn)/2-pan*Math.max(0,(drawn-length)/2);
  return {dw,dh,dx:at(W,dw,frame.ox),dy:at(H,dh,frame.oy)};
}

/* What drawImageFramed() takes for this format's frame. With a point of interest
   the view moves so that it lands where the place wants the subject, further in
   where its protected circle would be cut, as far as the picture reaches. The
   position sliders then correct that. */
export function photoFrame(size,{fit,zoom,x,y,focus,focusSize},format,place){
  const frame={fit,zoom:zoom/100,ox:x/100,oy:y/100};
  if(!focus?.length) return frame;
  const {dw,dh}=placed(size,frame,format), r=focusSize/100*Math.min(dw,dh);
  const {subject}=blockFor(format,place);
  const pan=(i,length,drawn,user)=>{
    const slack=(drawn-length)/2;
    if(slack<=0) return user;
    const target=2*r<length?clamp(subject[i]*length,r,length-r):length/2;
    const aimed=clamp(((length-drawn)/2+focus[i]*drawn-target)/slack,-1,1);
    return clamp(aimed+user,-1,1);
  };
  return {...frame,ox:pan(0,format.W,dw,x/100),oy:pan(1,format.H,dh,y/100)};
}

// The part of the photo inside the frame, in 0..1 of the photo.
export function visibleArea(size,frame,format){
  const {dw,dh,dx,dy}=placed(size,frame,format);
  const x=clamp(-dx/dw,0,1), y=clamp(-dy/dh,0,1);
  return {x,y,w:clamp((format.W-dx)/dw,0,1)-x,h:clamp((format.H-dy)/dh,0,1)-y};
}

// What is to stay clear in this format's frame: {point,radius} in frame px. Without
// a point of interest that is a guess, a smaller circle in the middle.
export function subjectIn(size,settings,format,place){
  const {W,H}=format, {focus,focusSize}=settings;
  if(!focus?.length) return {point:[W/2,H/2],radius:GUESS*Math.min(W,H)};
  const {dw,dh,dx,dy}=placed(size,photoFrame(size,settings,format,place),format);
  return {point:[dx+focus[0]*dw,dy+focus[1]*dh],radius:focusSize/100*Math.min(dw,dh)};
}

/* ---------------- room for the visualiser ---------------- */

/* How far the modes reach from their middle at full strength, measured from what
   they draw: [to the side, up, down] in px of the vertical frame, scaled by `k`
   like the scenes themselves. The five drawn at the frame's own size follow its
   numbers instead, see reachOf(). */
const REACH={horizon:[640,505,520],press:[420,350,350],mercury:[330,325,325],helix:[345,405,455],
  knot:[375,365,300],alloy:[335,325,325],eclipse:[385,375,370],crystal:[375,380,380],
  galaxy:[335,175,310],tunnel:[540,410,945],shatter:[330,325,305]};
function reachOf(mode,v,{W}){
  if(REACH[mode]) return REACH[mode].map(d=>d*(v.k??1));
  const half={bars:.55*v.amp,wave:.5*v.amp,type:.5*v.band,silk:340*(v.k??1),
    orbit:v.r0+.4*v.len,ring:v.base+.3*v.amp}[mode];
  return [{orbit:half,ring:half,type:W*.4}[mode]??W*.42,half,half];
}
/* How much of a circle a mode covers in this format, 0..1, and how much of the
   lyrics' block at `place`, which is 0 for the standard one: that and the modes
   are laid out for each other. */
export function visualCover(format,mode,lyrics,{point,radius,place='default'}){
  const v=format.visual(lyrics)[mode], [side,up,down]=reachOf(mode,v,format);
  const {W}=format, box=[W/2-side,v.cy-up,W/2+side,v.cy+down];
  // The ring is hollow, and what lies in its middle is framed by it.
  const on=(x,y)=>mode==='ring'
    ? Math.abs(Math.hypot(x-W/2,y-v.cy)-v.base*.88)<v.base*.24
    : mode==='orbit' ? Math.hypot(x-W/2,y-v.cy)<side : inside(x,y,box);
  const subject=DISC.filter(([i,j])=>on(point[0]+i*radius,point[1]+j*radius)).length/DISC.length;
  const block=lyrics && format.blocks[place];
  let text=0;
  if(block) for(let i=0;i<9;i++) for(let j=0;j<5;j++)
    if(on(block.cx+block.w*(i/8-.5),block.y+(j-3)*32)) text+=1/45;
  return {subject,text};
}

/* ---------------- room for the lyrics ---------------- */

const PLACES=['bottom','center','top','left','right'];     // ties go to the first

// Points spread over the unit circle.
const DISC=[];
for(let i=-10;i<=10;i++) for(let j=-10;j<=10;j++)
  if(i*i+j*j<=100) DISC.push([i/10,j/10]);

const inside=(x,y,[x0,y0,x1,y1])=>x>=x0 && x<=x1 && y>=y0 && y<=y1;
function inPolygon(x,y,points){
  let found=false;
  for(let i=0,j=points.length-1;i<points.length;j=i++){
    const [ax,ay]=points[i], [bx,by]=points[j];
    if((ay>y)!==(by>y) && x<(bx-ax)*(y-ay)/(by-ay)+ax) found=!found;
  }
  return found;
}

// Roughly what the visualiser covers while there are lyrics.
function visualBox(format,mode){
  const v=format.visual(true)[mode], cx=format.W/2;
  const radius=v.len?v.r0+v.len:v.base?v.base+v.amp:0;
  const half=radius||(v.amp?v.amp/2:v.band?v.band/2:300*(v.k??1));
  const wide=radius||format.W*.4;
  return [cx-wide,v.cy-half,cx+wide,v.cy+half];
}

/* How one place would do. `layout` is what the text has to live with:
   {cells, size, settings, format, chars (longest line), lyrSize, lyrPos,
   darkness, visual (mode, or null), card, mark, zone (clear polygon, or null)} */
function judge(layout,place){
  const {cells,size,settings,format,chars=30,lyrSize=100,lyrPos=50,darkness=50}=layout;
  const {W,H}=format, block=blockFor(format,place);
  const {dw,dh,dx,dy}=placed(size,photoFrame(size,settings,format,place),format);

  // The active line's rows. The lines around it are faint and left out.
  const px=60*lyrSize/100, rows=Math.max(1,Math.ceil(chars*px*.55/block.w));
  const base=block.y+(lyrPos-50)*format.text.step, more=(rows-1)*px*.63;
  const text=[block.cx-block.w/2,base-px-more,block.cx+block.w/2,base+px*.5+more];

  const focus=settings.focus?.length?settings.focus:null;
  const short=Math.min(W,H), reserve=RESERVE*short;      // room for the camera to move
  const cx=focus?dx+focus[0]*dw:W/2, cy=focus?dy+focus[1]*dh:H/2;
  const r=(focus?settings.focusSize/100*Math.min(dw,dh):GUESS*short)+reserve;
  let covered=0, out=0;
  for(const [i,j] of DISC){
    const x=cx+i*r, y=cy+j*r;
    if(inside(x,y,text)) covered++;
    if(!inside(x,y,[0,0,W,H])) out++;
  }
  covered/=DISC.length; out/=DISC.length;
  // Without a point the middle is only a guess: brushing it costs nothing.
  if(!focus){ covered=Math.max(0,covered-.08); out=0; }

  const dim=Math.min(1,darkness/100*.85);
  const mark=format.mark;
  const boxes=[
    [3,layout.card && [format.card.x,format.card.y,format.card.x+format.card.w,format.card.y+format.card.h]],
    [1,layout.mark && [mark.dot[0]-10,mark.dot[1]-30,mark.dot[0]+400,mark.dot[1]+20]],
    [.6,layout.visual && visualBox(format,layout.visual)],
  ].filter(([,box])=>box);
  let lum=0, edge=0, clash=0, unsafe=0, n=0;
  for(let j=0;j<8;j++) for(let i=0;i<16;i++){
    const x=text[0]+(text[2]-text[0])*(i+.5)/16, y=text[1]+(text[3]-text[1])*(j+.5)/8;
    const u=(x-dx)/dw, v=(y-dy)/dh;
    // Beside the photo is its blurred copy: its brightness, without detail.
    const on=u>=0 && u<1 && v>=0 && v<1;
    const cell=on?Math.floor(v*GRID)*GRID+Math.floor(u*GRID):0;
    const shown=(1-dim)*(1-.5*clamp((y/H-.6)/.4,0,1));       // darkness and footer fade
    lum+=(on?cells.lum[cell]:cells.brightness)*shown;
    edge+=on?cells.edge[cell]*shown:0;
    for(const [weight,box] of boxes) if(inside(x,y,box)) clash+=weight;
    if(layout.zone && !inPolygon(x,y,layout.zone)) unsafe++;
    n++;
  }
  lum/=n; edge/=n;
  return {place,covered,shade:lum>.42 || edge>.05,
    score:covered*4+out*2+edge*6+Math.max(0,lum-.25)+clash/n+unsafe/n*3};
}

// The place and shade that suit this format best.
export function suggest(layout){
  let best=null;
  for(const place of PLACES){
    const found=judge(layout,place);
    if(!best || found.score<best.score-1e-6) best=found;
  }
  return {place:best.place,shade:best.shade};
}

// Why a chosen place doesn't work, or '' if it does.
export function problem(layout,place,shaded){
  const found=judge(layout,place);
  return found.covered>.15?'covers the subject'
    :found.shade && !shaded?'sits over a bright or busy area':'';
}
