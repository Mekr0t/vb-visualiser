import {mixHex,withAlpha,clamp,wrapReadable,squeeze,inkReach} from '../core/utils.js';
import {sculpture} from './sculpture.js';
import {LYRIC_FONTS} from '../core/config.js';
import {G} from '../core/format.js';
import {timedWords} from './depth-type.js';
import {state} from '../core/state.js';

const tau=2*Math.PI;
const noise=i=>Math.abs(Math.sin(i*31.71+7)*4751.97)%1;
function disc(c,x,y,r,color){
  c.fillStyle=color;
  c.beginPath(); c.arc(x,y,r,0,tau); c.fill();
}

function horizon(c,t,bass,air,ink){
  const {half,sky:reach,top,bottom}=G.horizon;
  const sunX=115*Math.sin(t*.12), sunY=-102+16*Math.sin(.28*t);
  const sky=c.createRadialGradient(sunX,sunY,22,sunX,sunY,reach);
  sky.addColorStop(0,withAlpha(ink,.85));
  sky.addColorStop(.38,withAlpha(ink,.26));
  sky.addColorStop(1,withAlpha(ink,0));
  // Past where the glow has faded, also with the sun at its furthest.
  c.fillStyle=sky; c.fillRect(-reach-120,top,2*reach+240,bottom-top);
  disc(c,sunX,sunY,136+12*bass,'#fff5dc');
  for(let ridge=0;ridge<5;ridge++){
    c.beginPath(); c.moveTo(-half,106);
    for(let x=-half;x<=half;x+=5){
      const u=x+t*(4+ridge*3)+ridge*255;
      const h=35*Math.sin(u*.012)+12*Math.cos(u*.035)+5*Math.sin(u*.1)+3*Math.sin(u*.37);
      c.lineTo(x,-42+ridge*31+h-Math.abs(x)*(.33-.038*ridge));
    }
    c.lineTo(half,106); c.closePath();
    c.fillStyle=mixHex('#101318',ink,.39*(1-ridge/4));
    c.fill();
  }
  const water=c.createLinearGradient(0,105,0,500);
  water.addColorStop(0,'#1b1b20');water.addColorStop(1,'rgba(12,13,16,0)');
  c.fillStyle=water;c.fillRect(-half,105,2*half,395);
  for(let i=0;i<320;i++){
    const u=(noise(i)+.053*t)%1;
    const x=sunX+Math.sin(7*i+t)*u*126+Math.sin(13*i)*36;
    const w=4+noise(i+9)*(1+air)*56;
    c.fillStyle=withAlpha(i%5?ink:'#fff5dc',(1-u)*(.22+.58*noise(i+4)));
    c.fillRect(x-w/2,106+u*u*370,w,1+2*u);
  }
}

function press(c,t,bass,air,ink){
  const paper='#e5ddc8';
  const step=Math.floor(t*5);
  c.save();
  c.rotate(-.086);
  c.beginPath();
  for(let i=0;i<=80;i++) c.lineTo(-442+i*11,-369+noise(i)*27);
  for(let i=80;i>=0;i--) c.lineTo(-442+i*11,345+noise(i+60)*42);
  c.closePath(); c.fillStyle=paper; c.fill(); c.clip();
  c.fillStyle='#252224';
  for(let i=0;i<39;i++) c.fillRect(-448,i*18-350,880,1);
  for(let j=0;j<20;j++) for(let i=0;i<24;i++){
    const x=125+i*14,y=-357+j*14;
    disc(c,x,y,1+4.5*Math.abs(Math.cos(i*.11+j*.15)),ink);
  }
  disc(c,-146,-68,242+bass*32,ink);
  c.translate(51,26); c.rotate(.14*t);
  for(let i=0;i<132;i++){
    const a=tau*i/132;
    const r=304+48*Math.cos(a*7-t)+noise(i+step)*air*66;
    c.rotate(tau/132);
    c.fillStyle=i%6?'#151416':ink;
    c.fillRect(66,-4,r-66,3+6*noise(i));
  }
  disc(c,0,0,147,'#151416');
  for(let j=0;j<8;j++){
    c.beginPath(); c.arc(0,0,57+j*9,.11*j,5.4+.11*j);
    c.strokeStyle=paper; c.lineWidth=1.6; c.stroke();
  }
  disc(c,0,0,37+16*bass,ink);
  for(let i=0;i<680;i++){
    c.fillStyle=i%2?'#151416':'#eee5d1';
    c.fillRect(noise(i)*1100-550,noise(i+803)*1100-550,1+noise(i+step)*6,2);
  }
  c.restore();
}

// The helix's letters as small pictures: rasterised anew under a changing skew,
// 108 of them took most of a frame. `s` is picture pixels per unit of the font.
const sprites=new Map(); let spritePixels=0;
function dropSprites(){ sprites.clear(); spritePixels=0; }
document.fonts.addEventListener('loadingdone',dropSprites);
// Null while the glyph's web font is still on its way: nothing drawn then is kept.
function sprite(font,glyph,color,s){
  const key=s+'|'+color+'|'+glyph;
  let made=sprites.get(key);
  if(made) return made;
  if(!document.fonts.check(font,glyph)){ document.fonts.load(font,glyph).catch(()=>{}); return null; }
  const canvas=document.createElement('canvas'), x=canvas.getContext('2d',{willReadFrequently:true});
  const style=()=>{ x.font=font; x.textAlign='center'; x.textBaseline='middle'; x.fillStyle=color; };
  style();
  const m=x.measureText(glyph), narrow=Math.min(1,62/m.width||1);      // as fillText's max width does
  const reach=v=>Math.ceil(Math.max(0,v)*s)+2;
  const left=reach(m.actualBoundingBoxLeft*narrow), top=reach(m.actualBoundingBoxAscent);
  canvas.width=left+reach(m.actualBoundingBoxRight*narrow);
  canvas.height=top+reach(m.actualBoundingBoxDescent);
  style(); x.setTransform(s,0,0,s,left,top);                            // resizing reset it
  x.fillText(glyph,0,0,62);
  if((spritePixels+=canvas.width*canvas.height)>12e6){ dropSprites(); spritePixels=canvas.width*canvas.height; }
  sprites.set(key,made={canvas,x:-left/s,y:-top/s,w:canvas.width/s,h:canvas.height/s});
  return made;
}

// Project a cylindrical ribbon in depth order. The back faces show through
// the gaps in the helix, with the lettering reversed on their inside.
function helix(c,t,bass,air,colors,text){
  const glyphs=Array.from(text.toUpperCase()).slice(0,32);
  if(glyphs.length) glyphs.push(' ','✳',' ');
  const items=[];
  for(let i=0;i<108;i++){
    const u=i/107-.5, a=u*tau*3.25-t*.88;
    const r=322+40*bass+35*Math.cos(u*8+t);
    const z=r*Math.cos(a);
    const k=1280/(1430-z);
    items.push({i,u,a,z,k,x:r*Math.sin(a)*k,y:(u*925+z*.18)*k});
  }
  const font='700 91px '+LYRIC_FONTS.grotesk.stack;
  // Enough for the nearest letters at this canvas's scale, in steps, so that a
  // slight zoom reuses what there is.
  const m=c.getTransform(), s=2**(Math.ceil(4*Math.log2(1.35*Math.hypot(m.a,m.b)))/4);
  c.rotate(-.23+.065*Math.sin(t*.62));
  c.font=font;
  c.textAlign='center'; c.textBaseline='middle';
  for(const {i,a,z,k,x,y} of items.sort((a,b)=>a.z-b.z)){
    c.save(); c.translate(x,y);
    c.transform(k*Math.cos(a),k*(.21-.18*Math.sin(a)),0,k,0,0);
    // Whiter the nearer, in steps too small to see, so that pictures can be shared.
    c.fillStyle=z>0?mixHex(colors[0],'#ffffff',Math.round(.65*k*32)/32):withAlpha(colors[1],.46);
    if(glyphs.length){
      const glyph=glyphs[i%glyphs.length], p=sprite(font,glyph,c.fillStyle,s);
      // A letter seen nearly edge-on is squeezed into slivers, which need the
      // smaller copies of the picture; those would soften the ones seen from the front.
      c.imageSmoothingEnabled=true;
      c.imageSmoothingQuality=Math.abs(Math.cos(a))<.4?'medium':'low';
      if(p) c.drawImage(p.canvas,p.x,p.y,p.w,p.h);
      else c.fillText(glyph,0,0,62);
    }else c.fillRect(-19,-38,38,76+air*26*Math.sin(i+t));
    c.restore();
  }
}

export function artScene(c,mode,colors,cy,t,bass,air,text){
  if(mode==='mercury'){
    const silver=['#d9edff','#f5f8ff',colors[2]];
    sculpture(c,mode,silver,cy,t,bass,air);
    return;
  }
  c.save();c.translate(540,cy);
  if(mode==='horizon') horizon(c,t,bass,air,colors[1]);
  if(mode==='press') press(c,t,bass,air,colors[0]);
  if(mode==='helix') helix(c,t,bass,air,colors,text);
  c.restore();
}

export const artAnimations=['stills','stamp','mirror','offset'];
// `room` is how far from the middle the ink may reach, in the coordinates here.
export function artLyrics(c,anim,disp,font,s,ink,y,format,motion,room){
  if(!disp.active) return;
  const words=disp.plain?[]:timedWords(disp.words||[]);
  const i=words.findLastIndex(w=>w.time<=disp.t);
  if(words.length && i<0) return;
  const age=disp.t-(words[i]?.time??disp.lineStart);
  const impact=motion?(1-clamp(age/.25,0,1))**3:0;
  const still=anim==='stills', stamp=anim==='stamp', mirror=anim==='mirror';
  const pair=anim==='offset';
  const first=pair?Math.floor(i/2)*2:i;
  const text=still||!words.length?disp.active:words.slice(first,first+(pair?2:1)).map(w=>w.text).join(' ');
  const maxW=stamp||pair?G.display.pair:G.display.solo;
  const fit=wrapReadable(c,format(text),maxW,font.active,font.stack,
    Math.min(256,(still?84:pair?125:191)*s),30,3,
    G.text.readable*(font.scale||1)/G.display.k);      // a condensed face reads small
  if(G.squeeze) squeeze(c,fit,maxW,font.active,font.stack);
  let px=Math.min(fit.px,424/(fit.rows.length*1.28));
  c.font=font.active+' '+px+'px '+font.stack;
  c.textBaseline='middle'; c.textAlign='center';
  // The widest the drawing gets, at the height of its punch. `fixed` is the part
  // that doesn't shrink with the type.
  let reach, fixed=0;
  if(stamp){
    // The box behind the words, tilted and enlarged.
    const tilt=2*(i%2===0?.065:.042), m=fit.rows.map(row=>c.measureText(row));
    const tall=(fit.rows.length-1)*px*.64+px*.09+
      Math.max(...m.map(b=>b.actualBoundingBoxAscent+b.actualBoundingBoxDescent))/2;
    fixed=1.065*24*Math.cos(tilt);
    reach=1.065*(Math.cos(tilt)*(Math.max(...m.map(b=>b.width))/2+24)+Math.sin(tilt)*tall);
  }else{
    const ink=Math.max(...fit.rows.map(row=>inkReach(c,row)));
    if(pair) fixed=55;                                       // the shift and its outline
    // The mirrored type leans, the further the taller its letters.
    const lean=mirror ? 1+.12*Math.max(...fit.rows.map(row=>{ const b=c.measureText(row);
      return Math.max(b.actualBoundingBoxAscent,b.actualBoundingBoxDescent); })) : 0;
    reach=ink+fixed+lean;
  }
  if(reach>room){
    px*=(room-fixed)/(reach-fixed);
    c.font=font.active+' '+px+'px '+font.stack;
  }
  const lowest=G.display.artMax(state.card,fit.rows.length*px*.64+(stamp?px*.1:pair?px*.39:0));
  const mid=clamp(y-(stamp?68:mirror?42:still?65:0),G.display.artMin,lowest);
  c.translate(540,mid);
  if(still){
    const p=motion?clamp((disp.t-disp.lineStart)/.65,0,1):1;
    c.translate(0,20*(1-p));
    c.globalAlpha=.35+.65*p;
    c.fillStyle=ink;
    c.fillRect(-92-16*impact,-fit.rows.length*px*.57-32,184+32*impact,3);
  }
  if(stamp){
    c.rotate((i%2===0?-.065:.042)*(1+impact));
    c.scale(1+.065*impact,1+.065*impact);
  }
  fit.rows.forEach((row,n)=>{
    const y=(n-(fit.rows.length-1)/2)*px*1.28;
    if(stamp){
      const m=c.measureText(row), h=m.actualBoundingBoxAscent+m.actualBoundingBoxDescent;
      const pad=px*.09;
      c.fillStyle=ink; c.fillRect(-m.width/2-24,y-h/2-pad,m.width+48,h+2*pad);
      c.fillStyle='#151416'; c.fillText(row,0,y+m.actualBoundingBoxAscent-h/2);
    }else if(mirror){
      const chrome=c.createLinearGradient(0,y-px*.47,0,y+px*.47);
      ['#6884ac','#f9ffff','#b3dcff','#25334b',ink,'#ffffff','#8199c0'].forEach((v,j)=>
        chrome.addColorStop([0,.27,.46,.49,.59,.79,1][j],v));
      c.fillStyle=chrome; c.strokeStyle='#e3f5ff'; c.lineWidth=2;
      c.save(); c.translate(0,y); c.transform(1,0,-.12,1+impact*.12,0,0);
      c.strokeText(row,0,0);c.fillText(row,0,0);
      c.restore();
    }else if(pair){
      const dir=i%2===0?-1:1;
      const x=dir*(32+22*impact);
      c.strokeStyle=ink; c.lineWidth=2;
      c.strokeText(row,-x,y+px*.39);
      c.fillStyle='#ffffff';c.fillText(row,x,y);
    }else{
      c.fillStyle='#fff5df';c.fillText(row,0,y);
    }
  });
}
