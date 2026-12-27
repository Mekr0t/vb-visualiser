// The camera over the background photo, see js/render/camera.js.
import assert from 'node:assert/strict';
import {buildPath,evenPath,validPath,poseAt,cameraRoom,cameraRect,RESERVE,MOST} from '../js/render/camera.js';
import {photoFrame,placed} from '../js/render/photo.js';
import {FORMATS,PLACES} from '../js/core/format.js';

let seed=1;
const random=()=>(seed=(seed*48271)%2147483647)/2147483647;
const pick=list=>list[Math.floor(random()*list.length)];
const KINDS=['intro','verse','prechorus','chorus','drop','bridge','break','instrumental','outro'];
const AXES=['x','y','z','beat'];

function song(){
  const sections=[], count=1+Math.floor(random()*14);
  let start=0;
  for(let i=0;i<count;i++){
    const end=start+(random()<.2 ? .5+random()*3 : 5+random()*50);
    sections.push({start,end,kind:pick(KINDS),power:random()});
    start=end;
  }
  const hits=Array.from({length:Math.floor(random()*80)},()=>random()*start);
  return {duration:start,sections,hits};
}

/* Position and speed run through every point and hit. A step of position fails
   the first test, a corner (two tangents at a point) the second. */
const h=1e-5;
function smoothAt(path,t,what){
  const [a,b,c]=[t-h,t,t+h].map(u=>poseAt(path,u));
  for(const k of AXES){
    assert(Math.abs(c[k]-a[k])<2*h*15,`${what}: ${k} jumps at ${t}`);
    assert(Math.abs((c[k]-b[k])-(b[k]-a[k]))/h<.02,`${what}: ${k} turns a corner at ${t}`);
  }
}

function check(input,what){
  const path=buildPath(input), {duration,points,hits}=path;
  assert(validPath(path),what);
  assert(validPath(JSON.parse(JSON.stringify(path))),what);
  assert.deepEqual(buildPath(structuredClone(input)),path,what+': the same input, the same path');
  assert.equal(points[0].t,0);
  assert.equal(points.at(-1).t,duration);
  for(const t of [...points.map(p=>p.t),...hits.flatMap(t=>[t,t+.12,t+.92])])
    if(t>h && t<duration-h) smoothAt(path,t,what);
  for(const t of [0,duration]) smoothAt(path,t,what+' end');
  hits.forEach((t,i)=>{
    if(i) assert(t-hits[i-1]>=3,what+': accents apart');
    const part=input.sections?.find(s=>t>=s.start && t<s.end);
    assert(!['intro','outro','break'].includes(part?.kind),what+': none in calm parts');
    assert(poseAt(path,t+.12).beat>.99 && poseAt(path,t).beat===0);
  });
  // Never a lurch, never out of range, never standing still for long.
  let last=poseAt(path,0), still=0;
  for(let t=.05;t<=duration;t+=.05){
    const pose=poseAt(path,t);
    assert(Math.abs(pose.x)<=1 && Math.abs(pose.y)<=1 && pose.z>=0 && pose.z<=1,what+': range');
    assert(pose.beat>=0 && pose.beat<=1);
    for(const [k,most] of [['x',.31],['y',.31],['z',.19]])
      assert(Math.abs(pose[k]-last[k])/.05<=most,`${what}: ${k} too fast at ${t}`);
    still=Math.abs(pose.x-last.x)+Math.abs(pose.y-last.y)+Math.abs(pose.z-last.z)<1e-5 ? still+.05 : 0;
    assert(still<6,`${what}: stands still at ${t}`);
    last=pose;
  }
  return path;
}

for(let i=0;i<60;i++) check(song(),'song '+i);
check({duration:5,sections:[{start:0,end:5,kind:'chorus',power:1}],hits:[0,1,4.9]},'5 s');
check({duration:200},'nothing known');
check({duration:200,sections:[],hits:[10,11,20]},'no sections');
check({duration:200,sections:[{start:0,end:200,kind:'verse',power:.5}],hits:[]},'one section, no hits');
for(const duration of [.4,5,61,3600]) assert(validPath(evenPath(duration)),'even '+duration);
assert.deepEqual(evenPath(90),{...buildPath({duration:90}),even:true});
assert.equal(evenPath(90).hits.length,0);
// The chorus is the closest, with a run-up, and moves another way than the verse.
const parts=[['verse',0,20],['chorus',20,40],['break',40,60]].map(([kind,start,end])=>({kind,start,end}));
const path=buildPath({duration:60,sections:parts,hits:[]});
const most=(from,to,f)=>Math.max(...Array.from({length:200},(_,i)=>f(poseAt(path,from+(to-from)*i/199))));
assert(most(20,40,p=>p.z)>most(0,17,p=>p.z)+.2 && most(44,60,p=>p.z)<most(20,40,p=>p.z)-.3);
assert(most(22,38,p=>Math.abs(p.y))>most(2,18,p=>Math.abs(p.y))+.2);
assert.equal(poseAt(path,-5).x,poseAt(path,0).x);
assert.equal(poseAt(path,99).z,poseAt(path,60).z);

const good=evenPath(30);
for(const bad of [null,{},{...good,version:2},{...good,duration:0},{...good,duration:NaN},{...good,points:[]},
  {...good,points:[good.points[0]]},{...good,points:[...good.points].reverse()},
  {...good,points:good.points.map(p=>({...p,x:1.5}))},{...good,points:good.points.map(p=>({...p,z:-.1}))},
  {...good,points:good.points.map(({y,...p})=>p)},{...good,points:Array(6000).fill(good.points[0])},
  {...good,even:false},{...good,even:1},{...good,hits:null},{...good,hits:[5,5.5]},{...good,hits:[31]},{...good,hits:['1']}])
  assert(!validPath(bad),JSON.stringify(bad)?.slice(0,80));

/* ---------------- one format ---------------- */

const busy=buildPath({duration:120,sections:[{start:0,end:30,kind:'verse'},{start:30,end:120,kind:'chorus'}],
  hits:Array.from({length:30},(_,i)=>i*4)});
// Dense in time, and the extremes no path need reach.
const poses=Array.from({length:90},(_,i)=>poseAt(busy,i*1.37));
for(const x of [-1,0,1]) for(const y of [-1,1]) for(const z of [0,1]) for(const beat of [0,1])
  poses.push({x,y,z,beat});

const sizes={tall:{width:900,height:3000},wide:{width:1920,height:1080},panorama:{width:6000,height:1000},
  tiny:{width:200,height:150},huge:{width:8000,height:6000},portrait:{width:1080,height:1920}};
const framings=[['cover',100,0,0],['cover',100,100,-100],['cover',220,-60,40],['contain',100,0,0],
  ['contain',170,30,0],['contain',100,0,100]];
const focuses=[null,[.5,.5],[.02,.5],[.98,.5],[.5,.02],[.5,.98],[.25,.7]];
const e=1e-6;
let checked=0, moved=0;
for(const [name,size] of Object.entries(sizes)) for(const format of Object.values(FORMATS))
  for(const [fit,zoom,x,y] of framings) for(const focus of focuses){
    const {W,H}=format, focusSize=pick([5,20,50]), place=pick(PLACES);
    const frame=photoFrame(size,{fit,zoom,x,y,focus:focus??[],focusSize},format,place);
    const {dw,dh,dx,dy}=placed(size,frame,format);
    const rect={x:dx,y:dy,w:dw,h:dh}, scale=dw/size.width, block=place!=='default';
    const point=focus && [dx+focus[0]*dw,dy+focus[1]*dh];
    const radius=focus ? focusSize/100*Math.min(dw,dh) : .12*Math.min(W,H);
    for(const amount of [0,50,100]){
      const what=`${name} ${format.name} ${fit} ${zoom} ${x},${y} focus ${focus} ${amount} ${place}`;
      const room=cameraRoom({W,H,rect,scale,fit,focus:point,radius,block},amount);
      assert(room.most>=0 && room.most<=MOST-1+e,what);
      if(!amount) assert.equal(room.most,0,what);
      const whole=point && point.every((v,i)=>v>=radius-e && v<=[W,H][i]-radius+e);
      for(const pose of poses){
        const punch=pick([0,.4,1]);
        const at=cameraRect(rect,room,pose,punch), s=at.w/dw;
        assert(Math.abs(at.h/dh-s)<e,what+': same scale both ways');
        // Where a point of the frame's base picture ends up.
        const to=(u,v)=>[at.x+(u-dx)*s,at.y+(v-dy)*s];
        if(!room.most) assert(Math.abs(at.x-dx)<e && Math.abs(at.y-dy)<e && Math.abs(s-1)<e,what);
        if(fit==='cover'){
          assert(s>=1-e,what);
          assert(at.x<=e && at.y<=e && at.x+at.w>=W-e && at.y+at.h>=H-e,what+': the frame stays covered');
          // Also the margin shake brings in, as far as the framed photo covered it.
          assert(at.x<=Math.max(dx,-80)+e && at.x+at.w>=Math.min(dx+dw,W+80)-e &&
                 at.y<=Math.max(dy,-80)+e && at.y+at.h>=Math.min(dy+dh,H+80)-e,what+': margin');
          for(const [u,v] of [[0,0],[W,H]]){
            const seen=[dx+(u-at.x)/s,dy+(v-at.y)/s];
            assert(seen[0]>=-e && seen[0]<=W+e && seen[1]>=-e && seen[1]<=H+e,what+': within the crop');
          }
          assert(s<=1+e || s*scale<=2.5+e,what+': resolution');
          // A third of what pushing in gains on a side stays unused, for screen shake.
          const spare=(s-1)/3, [px,py]=room.at, [left,top]=to(0,0), [right,bottom]=to(W,H);
          assert(left<=-spare*px+e && right>=W+spare*(W-px)-e &&
                 top<=-spare*py+e && bottom>=H+spare*(H-py)-e,what+': room for shake');
        }else{
          assert(s<=1+e && s>=1/MOST-e,what);
          // All of the photo that showed still shows.
          for(const u of [Math.max(0,dx),Math.min(W,dx+dw)]) for(const v of [Math.max(0,dy),Math.min(H,dy+dh)]){
            const [a,b]=to(u,v);
            assert(a>=-e && a<=W+e && b>=-e && b<=H+e,what+': whole');
          }
        }
        if(whole){
          const [a,b]=to(...point), r=radius*s;
          assert(a-r>=-e && a+r<=W+e && b-r>=-e && b+r<=H+e,what+': the subject stays in');
        }
        if(block){
          const centre=point??[W/2,H/2], [a,b]=to(...centre);
          const travel=Math.hypot(a-centre[0],b-centre[1])+radius*Math.abs(s-1);
          assert(travel<=RESERVE*Math.min(W,H)+e,what+`: beside the lyrics ${travel}`);
        }
        if(Math.abs(s-1)>.01) moved++;
        checked++;
      }
    }
  }
assert(moved>checked/5,'the camera does move: '+moved+' of '+checked);
// At the default amount a verse is seen to move, in either format.
const verse=buildPath({duration:90,sections:[{start:0,end:30,kind:'chorus'},{start:30,end:60,kind:'verse'},
  {start:60,end:90,kind:'chorus'}]});
for(const {W,H} of Object.values(FORMATS)){
  const rect={x:0,y:0,w:W,h:H}, room=cameraRoom({W,H,rect,scale:.5,fit:'cover',focus:null,radius:100},50);
  const at=Array.from({length:301},(_,i)=>cameraRect(rect,room,poseAt(verse,30+i/10)));
  const spread=list=>Math.max(...list)-Math.min(...list);
  const swing=spread(at.map(r=>r.w/W)), drift=spread(at.map(r=>r.x+r.w/2));
  assert(swing>.04 && swing<.08,`a verse swings ${swing}`);
  assert(drift>30 && drift<100,`a verse drifts ${drift}`);
}
// The accent stays inside the room, and gives way to the Beat zoom.
const open=cameraRoom({W:1080,H:1920,rect:{x:0,y:0,w:1080,h:1920},scale:1,fit:'cover',focus:null,radius:100},100);
const grown=(pose,punch)=>cameraRect({x:0,y:0,w:1,h:1},open,pose,punch).w;
assert(Math.abs(grown({x:0,y:0,z:1,beat:1},0)-MOST)<e);
assert(grown({x:0,y:0,z:1,beat:1},1)===grown({x:0,y:0,z:1,beat:0},0));
console.log('Camera passed:',checked,'framings');
