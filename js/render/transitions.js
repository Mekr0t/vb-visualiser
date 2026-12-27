import {W,H,G} from '../core/format.js';
import {cutStyle} from '../edit/looks.js';
import {clamp,withAlpha} from '../core/utils.js';

export const smooth=x=>x*x*(3-2*x);

// The one rule for what 'auto' means between two styles.
export function resolveTransition(kind,from,to){
  if(kind!=='auto') return kind;
  if([from.mode,to.mode].includes('shatter') || from.mode==='crystal') return 'split';
  return ['tunnel','galaxy','eclipse'].includes(to.mode) ? 'dive' : 'roll';
}

// The edit point is the centre of the move. Neighbouring moves never overlap.
// `i` is the cut, `half` half the length of its window, `dt` how far from the cut.
export function cutWindow(cuts,t){
  const prev=cuts.findLastIndex(c=>c.time<=t);
  const i=prev<0 || (cuts[prev+1] && cuts[prev+1].time-t<t-cuts[prev].time) ? prev+1 : prev;
  const cut=cuts[i];
  if(!cut) return null;
  const half=Math.min(.52,(cut.time-(cuts[i-1]?.time??0))*.5,((cuts[i+1]?.time??Infinity)-cut.time)*.5);
  const dt=t-cut.time;
  return half<.1 || Math.abs(dt)>=half ? null : {i,half,dt};
}
// All poses come from track time, including on a seek or a partial export.
export function transitionAt(cuts,t,base){
  const at=cutWindow(cuts,t);
  if(!at) return null;
  const {i,half,dt}=at, cut=cuts[i];
  if(!cut.transition || cut.transition==='cut') return null;
  const from=i?cutStyle(cuts[i-1]):base, to=cutStyle(cut);
  const kind=resolveTransition(cut.transition,from,to);
  return {from,to,kind,p:smooth(.5+.5*dt/half),sign:i%2?-1:1};
}

const buffers={};
// The same as lendLayers() in assets.js.
export function lendBuffer(name){
  const had=buffers[name];
  return ()=>{ if(!had) delete buffers[name]; };
}
function texture(draw,style,travel){
  let buffer=buffers[G.name];
  if(!buffer){
    const cv=document.createElement('canvas');
    cv.width=W; cv.height=H;
    buffer=buffers[G.name]=cv.getContext('2d');
  }
  buffer.clearRect(0,0,W,H);
  buffer.save();
  const {canvas}=buffer;
  try{ draw(buffer,style,travel); buffer.restore(); }
  // An interrupted drawing leaves its own saves behind: start over next time.
  catch(error){ buffers[G.name]=null; throw error; }
  return canvas;
}

// Shared irregular mesh. Each triangle retains its own piece of the live
// outgoing scene and spins around a tilted axis at a different depth.
const noise=i=>Math.abs(Math.sin(i*81.71+3.1)*4358.18)%1;
const meshes={};
function shards(){
  if(meshes[G.name]) return meshes[G.name];
  // Five pieces along the short side, eight along the long one.
  const [m,n]=W<H?[5,8]:[8,5], mesh=[];
  const grid=Array.from({length:n+1},(_,j)=>Array.from({length:m+1},(_,i)=>[
    W/m*(i+(i && i<m ? .68*(noise(i+j*(m+1))-.5) : 0)),
    H/n*(j+(j && j<n ? .68*(noise(i+j*(m+1)+90)-.5) : 0))
  ]));
  for(let j=0;j<n;j++) for(let i=0;i<m;i++){
    const [a,b]=grid[j].slice(i,i+2), [d,c]=grid[j+1].slice(i,i+2);
    mesh.push(...((i+j)%2?[[a,b,c],[c,d,a]]:[[a,b,d],[d,b,c]]));
  }
  return meshes[G.name]=mesh;
}

function fracture(c,img,p,cy,tint){
  c.save();
  c.globalAlpha=1-smooth(clamp((p-.42)/.58,0,1));
  shards().forEach((tri,i)=>{
    const x=(tri[0][0]+tri[1][0]+tri[2][0])/3, y=(tri[0][1]+tri[1][1]+tri[2][1])/3;
    const r=noise(i), k=p*p, depth=1/(1-k*(.3+.64*r));
    const dx=x-W/2, dy=y-cy, a=(noise(i+55)-.5)*6*p;
    c.save();
    c.translate(W/2+(dx*(1+k)+k*440*Math.sin(i))*depth,
      cy+(dy*(1+k)+k*340*Math.cos(i))*depth+240*k);
    c.rotate(a);
    c.scale(depth*Math.cos(p*(1.4+4*r)),depth);
    c.rotate(-a*.4);
    c.translate(-x,-y);
    c.beginPath();
    for(const [u,v] of tri) c.lineTo(u,v);
    c.closePath();
    c.clip();
    const xs=tri.map(v=>v[0]), ys=tri.map(v=>v[1]);
    const l=Math.min(...xs), top=Math.min(...ys), w=Math.max(...xs)-l,h=Math.max(...ys)-top;
    c.drawImage(img,l,top,w,h,l,top,w,h);
    c.strokeStyle=withAlpha(tint,Math.sin(p*Math.PI)*(.25+.7*r));
    c.lineWidth=3;
    c.stroke();
    c.restore();
  });
  c.restore();
}

export function composite(c,move,cy,tint,draw){
  const {kind,p,from,to,sign}=move;
  const peak=Math.sin(Math.PI*p);
  function paint(style,alpha,z,angle,travel){
    const img=texture(draw,style,travel);
    c.save();
    c.translate(W/2,cy);
    c.rotate(angle);
    c.scale(z,z);
    c.globalAlpha*=alpha;
    c.drawImage(img,-W/2,-cy);
    c.restore();
  }
  if(kind==='split'){
    paint(to,smooth(clamp(p*2,0,1)),.6+.4*p,sign*.18*(p-1),0);
    fracture(c,texture(draw,from,0),p,cy,tint);
  }else if(kind==='roll'){
    paint(from,1-p,1+1.4*p,sign*p*1.65,0);
    paint(to,p,1+1.4*(1-p),sign*(p-1)*1.65,0);
  }else{
    paint(from,1-p,1+4*p*p,sign*.32*p,3*p);
    paint(to,p,.48+.52*p,sign*.32*(p-1),3*(p-1));
    c.save();
    c.translate(W/2,cy);
    c.globalCompositeOperation='lighter';
    for(let i=0;i<104;i++){
      const a=i*2.39996, r=75+1080*((noise(i)+p*.8)%1);
      const u=Math.cos(a),v=Math.sin(a);
      c.strokeStyle=withAlpha(tint,peak*peak*(.08+.5*noise(i+4)));
      c.lineWidth=1+3*noise(i+9);
      c.beginPath();
      c.moveTo(u*r,v*r);
      c.lineTo(u*r*(1+peak*.55),v*r*(1+peak*.55));
      c.stroke();
    }
    const glow=c.createRadialGradient(0,0,0,0,0,520);
    glow.addColorStop(0,withAlpha(tint,.8*peak**5));
    glow.addColorStop(.24,withAlpha(tint,.22*peak**5));
    glow.addColorStop(1,withAlpha(tint,0));
    c.fillStyle=glow;
    c.fillRect(-520,-520,1040,1040);
    c.restore();
  }
}
