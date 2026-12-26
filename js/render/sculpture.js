import {hexToRgb,withAlpha} from '../core/utils.js';
import {redraw} from '../core/pace.js';

// All surfaces use the same UV grid. Recompute normals after displacement
// so the moving studio reflections follow the beat as well as the silhouette.
const vertex=`
attribute vec2 uv;
uniform float t, bass, air, knot;
uniform float ribbon, phase, copies;
varying vec2 tex;
varying vec3 normal, position;
vec3 path(float u){
  float r=.49+.19*cos(3.*u);
  return vec3(r*cos(2.*u),r*sin(2.*u),.24*sin(3.*u));
}
vec3 surface(vec2 st){
  float u=st.x, v=st.y;
  if(knot>1.5){
    float wave=sin(3.*u+t*1.35);
    float r=.197+.042*bass+.066*wave+.024*sin(5.*u+2.*v-t);
    float d=.53+.075*cos(2.*u-t)+r*cos(v);
    return vec3(d*cos(u),d*sin(u),.20*sin(2.*u+t*.8)+r*sin(v));
  }
  if(knot>.5){
    vec3 tangent=normalize(path(u+.002)-path(u-.002));
    vec3 side=normalize(cross(tangent,vec3(0.,0.,1.)));
    float r=.145+.035*bass+.021*sin(6.*u-t*2.)+.008*air*cos(48.*u);
    return path(u)+r*(side*cos(v)+cross(tangent,side)*sin(v));
  }
  v=v*.5-1.5707963;
  vec3 p=vec3(cos(u)*cos(v),sin(v),sin(u)*cos(v));
  float h=sin(4.*p.x+t)*sin(3.2*p.y-t*.7)*cos(3.8*p.z+t*.6);
  h+=.33*sin(dot(p,vec3(4.,5.,3.))+t*1.6);
  return p*(.59+.06*bass+(.13+.055*bass)*h+.016*air*sin(19.*p.y+t*2.));
}
mat2 turn(float a){return mat2(cos(a),sin(a),-sin(a),cos(a));}
vec3 rotate(vec3 p){
  p.yz=turn(.46*sin(t*.71)+.24)*p.yz;
  p.xz=turn(knot>.5?.54*cos(t*.57):t*.4)*p.xz;
  p.xy=turn(t*.31)*p.xy;
  return p;
}
void main(){
  if(ribbon>.5){
    float u=uv.x;
    vec3 p=vec3(.895*sin(u),.21*(uv.y/6.2831853-.5),.895*cos(u));
    p.yz=turn(.39+.1*sin(t*.71))*p.yz;
    p.xy=turn(-.23+.065*cos(t*.43))*p.xy;
    position=p;
    tex=vec2((u/6.2831853+phase)*copies,1.-uv.y/6.2831853);
    gl_Position=vec4(p.xy,-p.z*.5,1.-p.z*.2);
    return;
  }
  vec2 e=vec2(.002,0.);
  vec3 du=surface(uv+e)-surface(uv-e);
  vec3 dv=surface(uv+e.yx)-surface(uv-e.yx);
  position=rotate(surface(uv));
  normal=rotate(normalize(cross(du,dv)));
  gl_Position=vec4(position.xy,-position.z*.5,1.-position.z*.2);
}`;

const fragment=`
precision highp float;
varying vec3 normal, position;
uniform vec3 a,b,c;
uniform float ribbon;
uniform sampler2D lettering;
varying vec2 tex;
void main(){
  if(ribbon>.5){
    vec4 ink=texture2D(lettering,tex);
    if(ink.a<.1) discard;
    float depth=smoothstep(-.8,.7,position.z);
    gl_FragColor=vec4(ink.rgb*mix(.28,1.,depth),ink.a);
    return;
  }
  vec3 eye=normalize(vec3(0.,0.,5.)-position);
  vec3 n=normalize(normal);
  vec3 r=reflect(-eye,n);
  float rim=pow(1.-clamp(abs(dot(n,eye)),0.,1.),2.);
  float y=r.y+.22*r.x+.1*sin(4.*r.z);
  vec3 tint=mix(a,b,smoothstep(-.8,.85,r.x+.35*r.z));
  vec3 light=mix(c*.18,tint,.5+.48*sin(6.*y+2.*r.z));
  light*=.25+.75*smoothstep(-.8,.55,r.z);
  light+=tint*.65*exp(-16.*abs(y+.54));
  light+=vec3(1.)*(.92*exp(-38.*abs(y-.32))+.72*smoothstep(.88,.98,-r.y));
  light+=c*.85*exp(-22.*abs(r.x+.79));
  light+=rim*(.45+tint*.8);
  gl_FragColor=vec4(light*(.8+.32*position.z),1.);
}`;

function createSurface(){
  const canvas=document.createElement('canvas');
  canvas.width=canvas.height=840;
  const gl=canvas.getContext('webgl',{alpha:true,antialias:true});
  if(!gl) return null;
  const program=gl.createProgram();
  for(const [kind,source] of [[gl.VERTEX_SHADER,vertex],[gl.FRAGMENT_SHADER,fragment]]){
    const shader=gl.createShader(kind);
    gl.shaderSource(shader,source);
    gl.compileShader(shader);
    if(!gl.getShaderParameter(shader,gl.COMPILE_STATUS)) throw Error(gl.getShaderInfoLog(shader));
    gl.attachShader(program,shader);
    gl.deleteShader(shader);
  }
  gl.linkProgram(program);
  if(!gl.getProgramParameter(program,gl.LINK_STATUS)) throw Error(gl.getProgramInfoLog(program));
  gl.useProgram(program);
  const cols=192, rows=80, points=[], indices=[];
  for(let i=0;i<=cols;i++) for(let j=0;j<=rows;j++){
    points.push(i*2*Math.PI/cols,j*2*Math.PI/rows);
    if(i===cols||j===rows) continue;
    const k=i*(rows+1)+j, m=k+rows+1;
    indices.push(k,m,k+1,k+1,m,m+1);
  }
  gl.bindBuffer(gl.ARRAY_BUFFER,gl.createBuffer());
  gl.bufferData(gl.ARRAY_BUFFER,new Float32Array(points),gl.STATIC_DRAW);
  const uv=gl.getAttribLocation(program,'uv');
  gl.enableVertexAttribArray(uv);
  gl.vertexAttribPointer(uv,2,gl.FLOAT,false,0,0);
  gl.bindBuffer(gl.ELEMENT_ARRAY_BUFFER,gl.createBuffer());
  gl.bufferData(gl.ELEMENT_ARRAY_BUFFER,new Uint16Array(indices),gl.STATIC_DRAW);
  gl.enable(gl.DEPTH_TEST);
  const loc={};
  for(const key of ['t','bass','air','knot','a','b','c','ribbon','phase','copies'])
    loc[key]=gl.getUniformLocation(program,key);
  // The text cylinder shares the object's depth buffer. Transparent gaps
  // between letters leave the metal visible, including through the knot.
  const strip=document.createElement('canvas');
  strip.width=2048; strip.height=256;
  const ink=strip.getContext('2d');
  gl.bindTexture(gl.TEXTURE_2D,gl.createTexture());
  gl.texImage2D(gl.TEXTURE_2D,0,gl.RGBA,1,1,0,gl.RGBA,gl.UNSIGNED_BYTE,new Uint8Array(4));
  gl.texParameteri(gl.TEXTURE_2D,gl.TEXTURE_WRAP_T,gl.CLAMP_TO_EDGE);
  gl.texParameteri(gl.TEXTURE_2D,gl.TEXTURE_MIN_FILTER,gl.LINEAR_MIPMAP_LINEAR);
  let lastKey, copies;
  function drawRibbon({text,phase,color}){
    ink.font='700 166px "Space Grotesk",sans-serif';
    const width=ink.measureText(text).width;
    const key=[text,width,color].join('|');
    if(key!==lastKey){
      lastKey=key;
      copies=Math.max(1,Math.min(8,Math.round(6700/(width+240))));
      ink.save();
      ink.clearRect(0,0,strip.width,strip.height);
      ink.scale(strip.width/(width+240),1);
      ink.textBaseline='middle';
      ink.lineJoin='round';
      ink.strokeStyle='#090911';
      ink.lineWidth=13;
      ink.strokeText(text,0,128);
      ink.fillStyle='#fff9f0';
      ink.fillText(text,0,128);
      ink.fillStyle=color;
      ink.beginPath();
      ink.arc(width+120,128,38,0,2*Math.PI);
      ink.fill();
      ink.restore();
      gl.texImage2D(gl.TEXTURE_2D,0,gl.RGBA,gl.RGBA,gl.UNSIGNED_BYTE,strip);
      gl.generateMipmap(gl.TEXTURE_2D);
    }
    gl.uniform1f(loc.ribbon,1);
    gl.uniform1f(loc.phase,phase);
    gl.uniform1f(loc.copies,copies);
    gl.enable(gl.BLEND);
    gl.blendFuncSeparate(gl.SRC_ALPHA,gl.ONE_MINUS_SRC_ALPHA,gl.ONE,gl.ONE_MINUS_SRC_ALPHA);
    gl.drawElements(gl.TRIANGLES,indices.length,gl.UNSIGNED_SHORT,0);
    gl.disable(gl.BLEND);
  }
  canvas.addEventListener('webglcontextlost',event=>event.preventDefault());
  canvas.addEventListener('webglcontextrestored',()=>{surface=undefined; redraw();});
  return (time,low,high,knot,colors,ribbon)=>{
    if(gl.isContextLost()) return null;
    gl.uniform1f(loc.t,time);
    gl.uniform1f(loc.bass,low);
    gl.uniform1f(loc.air,high);
    gl.uniform1f(loc.knot,knot);
    ['a','b','c'].forEach((key,i)=>gl.uniform3fv(loc[key],hexToRgb(colors[i]).map(x=>x/255)));
    gl.clear(gl.COLOR_BUFFER_BIT|gl.DEPTH_BUFFER_BIT);
    gl.uniform1f(loc.ribbon,0);
    gl.drawElements(gl.TRIANGLES,indices.length,gl.UNSIGNED_SHORT,0);
    if(ribbon) drawRibbon(ribbon);
    return canvas;
  };
}

let surface;
export function sculpture(ctx,mode,colors,cy,t,bass,air,ribbon=null){
  if(surface===undefined){
    try{ surface=createSurface(); }
    catch(error){ console.warn('Using wireframe rendering',error); surface=null; }
  }
  const knot=mode==='knot';
  const image=surface?.(t,bass,air,mode==='mercury'?2:Number(knot),colors,ribbon);
  ctx.save();
  ctx.translate(540,cy);
  const glow=ctx.createRadialGradient(0,0,40,0,0,690);
  glow.addColorStop(0,withAlpha(colors[1],.25+.1*bass));
  glow.addColorStop(1,withAlpha(colors[2],0));
  ctx.fillStyle=glow;
  ctx.fillRect(-690,-690,1380,1380);
  if(image) ctx.drawImage(image,-520,-520,1040,1040);
  else {
    // Software fallback for browsers without a WebGL context.
    ctx.save();
    ctx.rotate(t*.31);
    for(let i=0;i<36;i++){
      const v=i*Math.PI/18;
      ctx.strokeStyle=withAlpha(colors[i%3],.65);
      ctx.lineWidth=2;
      ctx.beginPath();
      for(let j=0;j<=180;j++){
        const u=j*Math.PI/90;
        const r=knot?250+96*Math.cos(3*u)+80*Math.cos(v):320*Math.cos(v)+40*Math.sin(4*u+t);
        const a=knot?2*u:u;
        if(mode==='mercury'){
          const d=268+38*Math.cos(2*u-t)+(100+22*bass+34*Math.sin(3*u+t*1.35))*Math.cos(v);
          const z=100*Math.sin(2*u+t*.8)+100*Math.sin(v);
          ctx.lineTo(d*Math.cos(u),d*Math.sin(u)*.86+z*.5);
          continue;
        }
        const z=knot?124*Math.sin(3*u)+80*Math.sin(v):320*Math.sin(v);
        const s=(1+bass*.09)/(1-z*.0005);
        ctx.lineTo(s*r*Math.cos(a),s*(r*Math.sin(a)*.85+z*.5));
      }
      ctx.stroke();
    }
    ctx.restore();
    if(ribbon){
      ctx.rotate(-.23);
      ctx.font='700 54px "Space Grotesk",sans-serif';
      ctx.textAlign='center';
      ctx.strokeStyle='#111';
      ctx.lineWidth=8;
      ctx.strokeText(ribbon.text,0,164,848);
      ctx.fillStyle='#fff';
      ctx.fillText(ribbon.text,0,164,848);
    }
  }
  ctx.restore();
}
