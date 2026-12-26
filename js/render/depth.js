import {mulberry32} from '../core/clock.js';
import {mixHex,withAlpha} from '../core/utils.js';

const tau=2*Math.PI;
const random=mulberry32(7031);
const clamp=x=>Math.max(0,Math.min(1,x));

function glow(c,x,y,r,color,strength){
  const g=c.createRadialGradient(x,y,0,x,y,r);
  g.addColorStop(0,withAlpha(color,strength));
  g.addColorStop(.38,withAlpha(color,strength*.34));
  g.addColorStop(1,withAlpha(color,0));
  c.fillStyle=g;
  c.fillRect(x-r,y-r,2*r,2*r);
}

// Each star has a fixed orbit, height above the disk and twinkle phase.
// The seed is independent of the frame loop and of the export warm-up.
const stars=Array.from({length:6500},(_,i)=>{
  const r=Math.sqrt(random());
  const scatter=(random()+random()+random()-1.5);
  return {
    radius:r*456,
    angle:i%3*tau/3+6.6*Math.sqrt(r)+scatter*(i%5===0?4:.34),
    height:(random()+random()+random()-1.5)*(25+45*(1-r)**4),
    size:1+3.9*random()**4,
    phase:tau*random(), channel:i%7===0?2:i%3
  };
});

let haloKey, halos;
function galaxy(c,colors,t,bass,air){
  const key=colors.join();
  if(haloKey!==key){
    halos=colors.map(color=>{
      const sprite=document.createElement('canvas');
      sprite.width=sprite.height=64;
      glow(sprite.getContext('2d'),32,32,32,color,.48);
      return sprite;
    });
    haloKey=key;
  }
  const tilt=.79+.22*Math.sin(t*.44), cs=Math.cos(tilt), sn=Math.sin(tilt);
  c.rotate(-.43+.23*Math.sin(t*.23));
  c.globalCompositeOperation='lighter';
  c.save();
  c.scale(1.14,cs);
  glow(c,0,0,485,colors[2],.56);
  glow(c,0,0,320,colors[1],.38);
  c.restore();
  const opacity=c.globalAlpha;
  for(const s of stars){
    const u=s.angle+t*(.24+.17/(1+s.radius/95));
    const r=s.radius*(1+.075*bass);
    const x=r*Math.cos(u), z=r*Math.sin(u), y=s.height*(1+.36*air);
    const k=1460/(1460-z*sn-y*cs);
    const px=x*k, py=(z*cs-y*sn)*k;
    const flicker=.76+.24*Math.cos(s.phase+t*2.7);
    const size=s.size*k*(.75+.48*air)*flicker;
    c.globalAlpha=opacity*clamp((1-s.radius/830)*flicker*k);
    const color=colors[s.channel];
    if(s.size>4.1){
      const h=size*4.8;
      c.drawImage(halos[s.channel],px-h,py-h,h*2,h*2);
    }
    c.fillStyle=color;
    c.fillRect(px-size/2,py-size/2,size,size);
    if(s.size>4.8){
      c.fillStyle='#ffffff';
      c.fillRect(px-.7,py-size*1.7,1.4,size*3.4);
      c.fillRect(px-size*1.7,py-.7,size*3.4,1.4);
    }
  }
  c.globalAlpha=opacity;
  glow(c,0,0,125+38*bass,colors[0],.85);
  glow(c,0,0,50+28*bass,'#fff8ed',1);
}

// Project successive cross sections of a twisting tube. The camera travels
// along its axis, while the bend ahead moves the vanishing point.
function tunnel(c,colors,t,bass,air,travel){
  const distance=2.7*t+travel;
  const offset=distance-Math.floor(distance);
  const sides=8;
  c.rotate(.23*t+.31*Math.sin(t*.48));
  const vx=102*Math.sin(t*.67), vy=85*Math.cos(t*.56);
  glow(c,vx,vy,490,colors[2],.42);
  c.globalCompositeOperation='lighter';
  const opacity=c.globalAlpha;
  let prev;
  for(let i=37;i>=1;i--){
    const depth=i-offset+.84;
    const r=1600/(depth+.28)*(1+.055*bass);
    const angle=(Math.floor(distance)+i)*.112+.08*Math.sin(depth*.46+t);
    const cx=vx*(1-1/depth)+32*Math.sin(depth*.24+t*.8);
    const cy=vy*(1-1/depth)+25*Math.cos(depth*.26+t*.42);
    const vertices=Array.from({length:sides},(_,j)=>{
      const a=angle+j*tau/sides;
      return [cx+r*Math.cos(a),cy+r*Math.sin(a)];
    });
    const color=colors[((Math.floor(distance)+i)%3+3)%3];
    const fade=clamp((depth-1)/2.75)*clamp((37-depth)/18);
    c.globalAlpha=opacity*fade;
    if(prev){
      c.lineWidth=.004*r+1;
      c.strokeStyle=withAlpha(color,.42);
      c.beginPath();
      for(let j=0;j<sides;j++){
        c.moveTo(...prev[j]); c.lineTo(...vertices[j]);
      }
      c.stroke();
    }
    c.beginPath();
    vertices.forEach(([x,y])=>c.lineTo(x,y));
    c.closePath();
    c.lineJoin='round';
    const w=1.1+r*.013*(1+air);
    for(const [width,alpha] of [[6,.06],[2.5,.18],[1,.85]]){
      c.lineWidth=w*width;
      c.strokeStyle=withAlpha(color,alpha);
      c.stroke();
    }
    if((i+Math.floor(distance))%4===0){
      c.lineWidth=w*.33;
      c.strokeStyle='#ffffff';
      c.stroke();
    }
    prev=vertices;
  }
}

const unit=v=>{const length=Math.hypot(...v);return v.map(x=>x/length);};
const add=(a,b)=>a.map((x,i)=>x+b[i]);
const diff=(a,b)=>a.map((x,i)=>x-b[i]);
const cross=([x,y,z],[u,v,w])=>[y*w-z*v,z*u-x*w,x*v-y*u];
function rotate([x,y,z],yaw,pitch){
  const u=x*Math.cos(yaw)-z*Math.sin(yaw), v=x*Math.sin(yaw)+z*Math.cos(yaw);
  return [u,y*Math.cos(pitch)-v*Math.sin(pitch),y*Math.sin(pitch)+v*Math.cos(pitch)];
}

// Subdivide an octahedron on the unit sphere. Adjacent triangles share
// exact coordinates when the displacement and local spin return to zero.
const shards=[];
function divide(a,b,c,level){
  if(level){
    const ab=unit(add(a,b)),bc=unit(add(b,c)),ca=unit(add(c,a));
    divide(a,ab,ca,level-1); divide(ab,b,bc,level-1);
    divide(ca,bc,c,level-1); divide(ab,bc,ca,level-1);
    return;
  }
  const centre=add(add(a,b),c).map(v=>v/3);
  shards.push({centre, corners:[a,b,c].map(p=>diff(p,centre)),
    push:.27+.57*random(),spin:(random()-.5)*5,roll:(random()-.5)*6});
}
for(const x of [-1,1]) for(const y of [-1,1]) for(const z of [-1,1])
  divide([x,0,0],[0,y,0],[0,0,z],2);

function shatter(c,colors,t,bass,air,burst){
  const yaw=t*.46, pitch=.48*Math.sin(t*.72);
  const radius=251+18*bass;
  glow(c,0,0,410+burst*145,colors[0],.41+.36*burst);
  const faces=shards.map(s=>{
    const centre=s.centre.map(v=>v*(1+s.push*burst));
    const points=s.corners.map(p=>rotate(add(centre,rotate(p,s.spin*burst,s.roll*burst)),yaw,pitch));
    const normal=unit(cross(diff(points[1],points[0]),diff(points[2],points[0])));
    return {points,normal,z:rotate(centre,yaw,pitch)[2]};
  }).sort((a,b)=>a.z-b.z);
  let core=false;
  for(const face of faces){
    if(!core && face.z>=0){
      core=true;
      glow(c,0,0,255,colors[1],1);
      glow(c,0,0,165+air*66,colors[2],1);
      glow(c,0,0,92+50*bass,'#fffbea',1);
    }
    const [x,y,z]=face.normal;
    const light=Math.abs(.42*x-.68*y+.59*z);
    const edge=Math.abs(Math.sin(5*x+3*y+z+t*.32));
    const shine=clamp(light**5+.42*edge**10+.1*burst);
    const tint=colors[face.z<0?1:0];
    const coat=c.createLinearGradient(-x*300,-y*300,x*300,y*300);
    coat.addColorStop(0,mixHex('#100c19',tint,shine*.3));
    coat.addColorStop(.52,mixHex('#28101e',tint,shine));
    coat.addColorStop(.79,mixHex(tint,'#fff5df',shine));
    coat.addColorStop(1,mixHex('#160b12',tint,shine*.7));
    c.fillStyle=coat;
    c.beginPath();
    for(const [u,v,w] of face.points){
      const k=radius/(1-w*.18);
      c.lineTo(u*k,v*k);
    }
    c.closePath();
    c.fill();
    c.strokeStyle=withAlpha(colors[2],.52+.36*burst);
    c.lineWidth=1.35+burst*1.5;
    c.stroke();
  }
}

export function depthScene(c,mode,colors,cy,t,bass,air,burst=0,travel=0){
  c.save();
  c.translate(540,cy);
  if(mode==='galaxy') galaxy(c,colors,t+travel*.24,bass,air);
  else if(mode==='tunnel') tunnel(c,colors,t,bass,air,travel);
  else shatter(c,colors,t,bass,air,burst);
  c.restore();
}
