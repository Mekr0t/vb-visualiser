// The pure half of composing around a photo, see js/render/photo.js.
import assert from 'node:assert/strict';
import {analysePixels,photoFrame,visibleArea,suggest,problem} from '../js/render/photo.js';
import {FORMATS,PLACES} from '../js/core/format.js';
// TikTok's clear area, as js/ui/safezones.js gives it.
const TIKTOK=[[120,240],[960,240],[960,840],[900,840],[900,1260],[120,1260]];

const plain=(more)=>({fit:'cover',zoom:100,x:0,y:0,focus:[],focusSize:20,...more});
const formats=Object.values(FORMATS);
const sizes={tall:{width:600,height:3000},wide:{width:1600,height:900},
  portrait:{width:900,height:1600},panorama:{width:6000,height:1000},square:{width:1000,height:1000}};

// Without a point it is the framing there was: centred, the sliders pan.
assert.deepEqual(photoFrame(sizes.wide,plain({zoom:180,x:40,y:-30,fit:'contain'}),FORMATS.vertical,'left'),
  {fit:'contain',zoom:1.8,ox:.4,oy:-.3});
assert.deepEqual(visibleArea({width:1080,height:1920},photoFrame(sizes.portrait,plain(),FORMATS.vertical,'default'),
  FORMATS.vertical),{x:0,y:0,w:1,h:1});

/* The protected circle stays whole wherever the picture and the frame allow. */
const where=(size,frame,{W,H})=>{
  const s=(frame.fit==='contain'?Math.min:Math.max)(W/size.width,H/size.height)*frame.zoom;
  const dw=size.width*s, dh=size.height*s;
  return {dw,dh,dx:(W-dw)/2-frame.ox*Math.max(0,(dw-W)/2),dy:(H-dh)/2-frame.oy*Math.max(0,(dh-H)/2)};
};
let checked=0;
for(const [name,size] of Object.entries(sizes)) for(const format of formats)
  for(const focus of [[.05,.5],[.95,.5],[.5,.05],[.5,.95],[.5,.5],[.2,.8]])
    for(const [fit,zoom] of [['cover',100],['cover',180],['contain',100],['contain',150]])
      for(const place of PLACES) for(const focusSize of [5,20]){
        const settings=plain({fit,zoom,focus,focusSize});
        const {dw,dh,dx,dy}=where(size,photoFrame(size,settings,format,place),format);
        const r=focusSize/100*Math.min(dw,dh);
        for(const [drawn,length,from,at] of [[dw,format.W,dx,focus[0]],[dh,format.H,dy,focus[1]]]){
          const point=from+at*drawn, label=[name,format.name,focus,fit,zoom,place,focusSize].join();
          // Never a gap that panning would open.
          if(drawn>=length) assert.ok(from<=1e-6 && from+drawn>=length-1e-6,label);
          // Inside the photo and small enough for the frame: inside the frame.
          if(2*r<=length && at*drawn>=r && (1-at)*drawn>=r){
            assert.ok(point-r>=-1e-6 && point+r<=length+1e-6,label);
            checked++;
          }
        }
      }
assert.ok(checked>1000);

// The point lands where the place wants it, and the sliders add on.
{
  const size=sizes.panorama, format=FORMATS.vertical;
  for(const place of ['left','right','center']){
    const frame=photoFrame(size,plain({focus:[.5,.5],focusSize:5}),format,place);
    const {dw,dx}=where(size,frame,format);
    assert.ok(Math.abs(dx+.5*dw-format.blocks[place].subject[0]*format.W)<1e-6,place);
    const moved=photoFrame(size,plain({focus:[.5,.5],focusSize:5,x:30}),format,place);
    assert.ok(Math.abs(moved.ox-Math.min(1,frame.ox+.3))<1e-9);
  }
  assert.equal(photoFrame(size,plain({focus:[1,.5],x:100}),format,'default').ox,1);
}

/* ---------------- what is read from the picture ---------------- */

const pixels=(width,height,value)=>{
  const data=new Uint8ClampedArray(width*height*4);
  for(let y=0;y<height;y++) for(let x=0;x<width;x++){
    const v=value(x,y), i=(y*width+x)*4;
    data.set([v,v,v,255],i);
  }
  return analysePixels(data,width,height);
};
const grey=pixels(160,90,()=>128);
assert.ok(Math.abs(grey.brightness-128/255)<1e-3 && grey.contrast<1e-3 && Math.max(...grey.edge)<1e-6);
const checks=pixels(160,90,(x,y)=>(x+y)%2*255);
assert.ok(checks.edge[500]>1.5 && Math.abs(checks.brightness-.5)<.01);
assert.ok(pixels(20,4,x=>x*12).lum.every(Number.isFinite),'smaller than the grid');

/* ---------------- suggestions ---------------- */

const layout=(cells,size,format,more={})=>({cells,size,format,settings:plain(),chars:30,
  lyrSize:100,lyrPos:50,darkness:50,visual:'bars',card:true,mark:true,zone:null,...more});
const bright=pixels(160,90,()=>255);
const busy=pixels(90,160,(x,y)=>y>100?(x+y)%2*255:90);
for(const format of formats){
  const size=format.name==='wide'?sizes.wide:sizes.portrait;
  const flat=layout(grey,size,format);
  assert.deepEqual(suggest(flat),{place:'bottom',shade:false},format.name+' flat grey');
  assert.deepEqual(suggest(flat),suggest(flat),'the same every time');
  assert.equal(suggest(layout(bright,size,format)).shade,true,'white needs a shade');
  assert.notEqual(suggest(layout(busy,size,format)).place,'bottom','busy at the bottom');
}
const subjectLeft=layout(grey,sizes.wide,FORMATS.wide,
  {settings:plain({focus:[.15,.5]}),visual:null});
assert.equal(suggest(subjectLeft).place,'right');
assert.equal(problem(subjectLeft,'left',false),'covers the subject');
assert.equal(problem(subjectLeft,'right',false),'');
assert.equal(problem(layout(bright,sizes.wide,FORMATS.wide),'top',false),'sits over a bright or busy area');
assert.equal(problem(layout(bright,sizes.wide,FORMATS.wide),'top',true),'');
// TikTok's lower area covers where the lines usually are.
assert.notEqual(suggest(layout(grey,sizes.portrait,FORMATS.vertical,{zone:TIKTOK})).place,'bottom');

console.log('photo composition: ok');
