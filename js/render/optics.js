import {hexToRgb,withAlpha} from '../core/utils.js';
import {redraw} from '../core/pace.js';

const vertex=`
attribute vec2 point;
varying vec2 screen;
void main(){ screen=point; gl_Position=vec4(point,0.,1.); }
`;

const common=`
precision highp float;
varying vec2 screen;
uniform float time,low,high;
uniform vec3 a,b,c;
mat2 turn(float t){return mat2(cos(t),sin(t),-sin(t),cos(t));}
float hash(vec2 p){
  vec3 q=fract(vec3(p.xyx)*vec3(.1031,.1030,.0973));
  q+=dot(q,q.yzx+33.33);
  return fract((q.x+q.y)*q.z);
}
float stars(vec2 p,float density){
  vec2 cell=floor(p*density);
  float seed=hash(cell);
  vec2 d=fract(p*density)-.2-.6*vec2(hash(cell+17.),hash(cell+39.));
  return smoothstep(.91,1.,seed)*exp(-185.*dot(d,d))*(.7+.3*sin(47.*seed+time));
}
void composite(vec3 light,float solid){
  float opacity=max(solid,min(1.,max(light.r,max(light.g,light.b))));
  gl_FragColor=vec4(min(light,vec3(1.)),opacity);
}
`;

// Project a tilted accretion disk and a second curved image of its far
// side. This is a stylised lens model, not a numerical relativity solver.
const eclipse=`
float noise(vec2 p){
  vec2 i=floor(p), f=fract(p);
  f=f*f*(3.-2.*f);
  return mix(mix(hash(i),hash(i+vec2(1,0)),f.x),
             mix(hash(i+vec2(0,1)),hash(i+1.),f.x),f.y);
}
vec3 disk(float r,float angle,float speed){
  float flow=angle-time*speed/(r+.32);
  vec2 q=vec2(19.*r,flow*2.+4.*r);
  float dust=noise(q)+.5*noise(q*3.1)+.26*noise(q*8.);
  float filaments=.5+.5*sin(235.*r+6.*dust+3.*sin(flow*3.));
  float luminous=(.34+.67*dust)*(.72+.42*filaments);
  float edge=smoothstep(.30,.39,r)*(1.-smoothstep(.42,.99,r));
  float hot=exp(-9.*abs(r-.414));
  vec3 ember=mix(b,a,.52+.38*sin(8.*r+flow));
  return mix(ember,c+.32,hot)*edge*luminous*(.74+.4*low+.13*high);
}
void main(){
  vec2 p=turn(-.21+.075*sin(time*.36))*screen/(.95+.045*low);
  float r=max(length(p),.001), horizon=.295+.015*low;
  float d=r-horizon;
  vec2 sky=p*(1.-.088/(r*r))+.006*time;
  float field=stars(sky,22.)+.44*stars(sky,48.);
  vec3 col=vec3(.84,.9,1.)*field*(1.-smoothstep(.79,1.,r));
  col+=a*.14*exp(-5.*abs(d));
  float tilt=.195+.054*sin(.47*time);
  vec2 plane=vec2(p.x,p.y/tilt);
  float radius=length(plane);
  float phi=atan(plane.y,plane.x+.00001);
  // The near half passes in front of the silhouette.
  float front=1.-smoothstep(-.018,.012,p.y);
  float shift=.93-.38*p.x;
  vec3 direct=disk(radius,phi,1.35)*shift;
  col+=direct*(1.-front);
  float lensed=.31+(d-.006)*(p.y>0.?3.45:7.8);
  float arc=smoothstep(.0,.11,abs(p.y))*(p.y>0.?1.:.44);
  if(d>0. && d<.24) col+=arc*disk(lensed,atan(p.y,p.x),1.1)*shift;
  col+=c*.26*exp(-16.*abs(d))+a*.54*exp(-52.*abs(d));
  col*=smoothstep(-.007,.004,d);
  col+=(c+.6)*exp(-290.*abs(d))*(1.1+high);
  col+=front*direct;
  col+=front*a*.26*exp(-24.*abs(radius-.43));
  col+=a*(.09+.13*high)*exp(-9.*abs(p.y+.06)-4.*abs(p.x+.32));
  composite(col,1.-smoothstep(-.004,.003,d));
}
`;

// Intersect a convex gemstone by clipping the viewing ray against planes.
// The nearest and second nearest facets give a fine highlight at each seam.
const crystal=`
void clipPlane(vec3 o,vec3 dir,vec3 n,float h,inout vec2 span,
               inout vec3 entry,inout vec3 exitN,inout float second){
  float den=dot(dir,n);
  float k=(h-dot(n,o))/(den<0.?min(den,-.00001):max(den,.00001));
  if(den<0.){
    if(k>span.x){second=span.x;span.x=k;entry=n;}
    else second=max(second,k);
  }else if(k<span.y){span.y=k;exitN=n;}
}
vec2 trace(vec3 o,vec3 dir,out vec3 entry,out vec3 exitN,out float seam){
  vec2 span=vec2(-100.,100.);
  float second=-100.;
  entry=exitN=vec3(0.);
  for(int i=0;i<8;i++){
    float angle=float(i)*.78539816;
    vec2 side=vec2(cos(angle),sin(angle));
    vec2 bevel=turn(.392699)*side;
    clipPlane(o,dir,vec3(side.x,.13,side.y),.455,span,entry,exitN,second);
    clipPlane(o,dir,vec3(bevel.x,-.22,bevel.y),.465,span,entry,exitN,second);
    clipPlane(o,dir,vec3(bevel.x,.88,bevel.y),.756,span,entry,exitN,second);
    clipPlane(o,dir,vec3(side.x,-.82,side.y),.71,span,entry,exitN,second);
  }
  seam=span.x-second;
  return span;
}
vec3 environment(vec3 v){
  float stripe=sin(7.*v.x+4.*v.z+.9*time);
  vec3 tint=mix(a,b,.5+.5*stripe);
  vec3 sky=mix(c*.045,tint,pow(.5+.5*sin(8.*v.y+3.*v.x),2.));
  sky+=vec3(1.45)*smoothstep(.88,.995,abs(stripe))*smoothstep(-.6,.6,v.y);
  sky+=a*exp(-28.*abs(v.y+.4*v.z+.22));
  sky+=vec3(.9,.95,1.)*exp(-52.*abs(v.x-.65*v.z+.3));
  return sky;
}
vec3 rotate(vec3 p){
  p.xy=turn(.26+.21*sin(time*.76))*p.xy;
  p.yz=turn(.32*cos(time*.51))*p.yz;
  p.xz=turn(time*.64)*p.xz;
  return p;
}
void main(){
  vec2 p=screen/(.95+.09*low);
  float r=length(p);
  vec3 sky=(a*.24+c*.12)*exp(-4.2*r*r);
  sky+=stars(p+vec2(.0,-.055*time),16.)*a*(.65+high)*(1.-smoothstep(.72,1.,r));
  vec3 o=rotate(vec3(0.,0.,4.)), dir=normalize(rotate(vec3(p,-4.)));
  vec3 n,back; float seam;
  vec2 span=trace(o,dir,n,back,seam);
  if(span.y<span.x){composite(sky,0.);return;}
  n=normalize(n);
  vec3 hit=o+dir*span.x;
  vec3 inner=refract(dir,n,.67);
  vec3 unused,facet;float gap;
  vec2 path=trace(hit,inner,unused,facet,gap);
  facet=normalize(facet);
  vec3 bounce=reflect(inner,facet);
  vec3 through=refract(inner,-facet,1.49);
  vec3 ray=reflect(dir,n);
  float fresnel=pow(1.-clamp(-dot(dir,n),0.,1.),3.);
  vec3 rear=hit+path.y*inner;
  vec3 next;float split;
  trace(rear,bounce,unused,next,split);
  vec3 secondary=reflect(bounce,normalize(next));
  vec3 light=mix(environment(bounce+hit*.34),environment(secondary),.5)*(.72+.24*low);
  if(dot(through,through)>.1) light=mix(light,environment(through),.48);
  light*=exp(-path.y*vec3(.62,.42,.15));
  light+=b*.52*exp(-42.*abs(secondary.y-.18+.32*hit.x));
  light+=c*.35*exp(-75.*abs(dot(rear,vec3(.7,.3,.4))));
  light+=environment(ray)*(.27+.6*fresnel);
  light+=mix(c,a,.5+.5*hit.y)*(.045+.26*fresnel);
  light+=vec3(.9,1.,1.)*(.54+high)*exp(-115.*seam);
  light+=vec3(1.)*.65*exp(-160.*(span.y-span.x));
  composite(light,1.);
}
`;

function createRenderer(){
  const canvas=document.createElement('canvas');
  canvas.width=canvas.height=800;
  const gl=canvas.getContext('webgl',{antialias:false,depth:false});
  if(!gl) return null;
  const programs=new Map();
  gl.bindBuffer(gl.ARRAY_BUFFER,gl.createBuffer());
  gl.bufferData(gl.ARRAY_BUFFER,new Float32Array([-1,-1,3,-1,-1,3]),gl.STATIC_DRAW);
  function compile(mode){
    const program=gl.createProgram();
    for(const [type,src] of [[gl.VERTEX_SHADER,vertex],[gl.FRAGMENT_SHADER,common+(mode==='crystal'?crystal:eclipse)]]){
      const shader=gl.createShader(type);
      gl.shaderSource(shader,src);
      gl.compileShader(shader);
      if(!gl.getShaderParameter(shader,gl.COMPILE_STATUS)) throw Error(gl.getShaderInfoLog(shader));
      gl.attachShader(program,shader);
      gl.deleteShader(shader);
    }
    gl.bindAttribLocation(program,0,'point');
    gl.linkProgram(program);
    if(!gl.getProgramParameter(program,gl.LINK_STATUS)) throw Error(gl.getProgramInfoLog(program));
    const loc={};
    for(const key of ['time','low','high','a','b','c']) loc[key]=gl.getUniformLocation(program,key);
    return {program,loc};
  }
  gl.enableVertexAttribArray(0);
  gl.vertexAttribPointer(0,2,gl.FLOAT,false,0,0);
  canvas.addEventListener('webglcontextlost',e=>e.preventDefault());
  canvas.addEventListener('webglcontextrestored',()=>{renderer=undefined; redraw();});
  return (mode,colors,time,low,high)=>{
    if(gl.isContextLost()) return null;
    if(!programs.has(mode)){
      try{programs.set(mode,compile(mode));}
      catch(error){console.warn('Optics shader unavailable',error);programs.set(mode,null);}
    }
    const pass=programs.get(mode);
    if(!pass) return null;
    const {program,loc}=pass;
    gl.useProgram(program);
    gl.uniform1f(loc.time,time);
    gl.uniform1f(loc.low,low);
    gl.uniform1f(loc.high,high);
    ['a','b','c'].forEach((key,i)=>gl.uniform3fv(loc[key],hexToRgb(colors[i]).map(x=>x/255)));
    gl.drawArrays(gl.TRIANGLES,0,3);
    return canvas;
  };
}

let renderer;
export function optics(ctx,mode,colors,cy,time,low,high){
  if(renderer===undefined) renderer=createRenderer();
  const image=renderer?.(mode,colors,time,low,high);
  ctx.save();
  ctx.translate(540,cy);
  const glow=ctx.createRadialGradient(0,0,80,0,0,620);
  glow.addColorStop(0,withAlpha(colors[0],.22+.12*low));
  glow.addColorStop(1,withAlpha(colors[0],0));
  ctx.fillStyle=glow;
  ctx.fillRect(-620,-620,1240,1240);
  if(image) ctx.drawImage(image,-540,-540,1080,1080);
  else if(mode==='crystal'){
    ctx.rotate(.26);
    for(let i=0;i<8;i++){
      const u=i*Math.PI/4+time*.64, v=u+Math.PI/4;
      if(Math.sin(u+.393)<0) continue;
      for(const sign of [-1,1]){
        ctx.beginPath();
        ctx.moveTo(0,sign*(420+35*low));
        ctx.lineTo(265*Math.cos(u),60*Math.sin(u));
        ctx.lineTo(265*Math.cos(v),60*Math.sin(v));
        ctx.closePath();
        ctx.fillStyle=withAlpha(colors[i%3],.38+.5*Math.sin(u+.393));
        ctx.fill(); ctx.strokeStyle='#ffffffaa'; ctx.stroke();
      }
    }
  }else{
    ctx.rotate(-.21);
    ctx.shadowColor=colors[0]; ctx.shadowBlur=42;
    ctx.beginPath(); ctx.arc(0,0,155+10*low,0,Math.PI*2);
    ctx.fillStyle='#000'; ctx.fill();
    ctx.strokeStyle=colors[2]; ctx.lineWidth=7; ctx.stroke();
    for(let i=0;i<24;i++){
      ctx.beginPath();
      ctx.ellipse(0,0,215+i*11,45+i*2,0,0,Math.PI);
      ctx.strokeStyle=withAlpha(colors[i%3],.5+.4*Math.sin(i+time*3)); ctx.stroke();
    }
  }
  ctx.restore();
}
