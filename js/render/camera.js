/*
  The camera over the background photo: one path for the whole song, and what it
  means in the frame of a format.

  The path holds intent only: z 0..1 of the push there is room for, x and y -1..1
  of drift, the hits it accents, and how strong each part of the song is. It knows nothing of the photo, the format or
  the timeline's cuts, so none of them can reset it. A pose depends on the time
  alone. No imports: node tests all of it.
*/
const clamp=(v,lo,hi)=>Math.min(hi,Math.max(lo,v));
const smooth=x=>x*x*(3-2*x);
const AXES=['x','y','z'];

/* ---------------- the path ---------------- */

const ROLE={intro:'calm',outro:'calm',break:'calm',verse:'verse',prechorus:'lift',bridge:'lift',
  chorus:'peak',drop:'peak'};
// A peak drifts up and down more than sideways, to move unlike what led to it.
// `back`: how far every other aim pulls out again, or a long part would only drift.
const LOOK={calm:{z:.4,back:.25,x:.6,y:.3},verse:{z:.6,back:.35,x:.9,y:.4},
  lift:{z:.8,back:.3,x:.9,y:.5},peak:{z:1,back:.3,x:.6,y:.95}};
const role=s=>ROLE[s.kind]??(s.power>.66?'lift':s.power<.3?'calm':'verse');
const STEP=9;                    // s, the longest a section goes without a new aim
const RATE={x:.2,y:.2,z:.12};    // per second, from one point to the next
const APART=3, RISE=.12, FALL=.8;  // s: between accents, and the bump of one
// How strong a part is, 0..1: what it is first, how loud it is second.
const LEVEL={calm:[0,.29],verse:[.3,.35],lift:[.35,.33],peak:[.7,.3]};

export function buildPath({duration,sections=[],hits=[]}){
  const parts=sections.length?sections:[{start:0,end:duration,kind:'verse'}];
  // What the camera aims at, inside each section.
  let turn=0;
  const aims=parts.map(s=>{
    const start=clamp(s.start,0,duration), end=clamp(s.end,start,duration), look=LOOK[role(s)];
    const n=Math.max(1,Math.ceil((end-start)/STEP));
    return Array.from({length:n},(_,k)=>{
      const i=turn++;
      return {t:start+(end-start)*(k+.5)/n,x:(i%2?-1:1)*look.x,y:(i&2?-1:1)*look.y,z:look.z-(k%2)*look.back};
    });
  });
  const mix=(a,b,t)=>({t,x:(a.x+b.x)/2,y:(a.y+b.y)/2,z:(a.z+b.z)/2});
  const off=(a,t)=>({t,x:-a.x/2,y:-a.y/2,z:a.z*.6});
  const wanted=[off(aims[0][0],0),
    ...aims.flatMap((list,i)=>i?[mix(aims[i-1].at(-1),list[0],clamp(parts[i].start,0,duration)),...list]:list),
    off(aims.at(-1).at(-1),duration)];
  const points=[];
  for(const point of wanted){
    const last=points.at(-1);
    if(last && point.t-last.t<1){
      if(point.t<duration) continue;
      if(points.length>1) points.pop();         // the end wins over its neighbour
    }
    points.push(point);
  }
  // Never a lurch: where there is little time, less of the way is gone.
  for(let i=1;i<points.length;i++){
    const last=points[i-1], point=points[i];
    for(const k of AXES){
      const most=RATE[k]*(point.t-last.t);
      point[k]=Math.round(clamp(point[k],last[k]-most,last[k]+most)*1e4)/1e4;
    }
  }
  const calm=t=>parts.some(s=>t>=s.start && t<s.end && role(s)==='calm');
  const kept=[];
  for(const t of [...hits].sort((a,b)=>a-b))
    if(t>=0 && t<=duration-1 && !calm(t) && !(t-kept.at(-1)<APART)) kept.push(t);
  const strength=[];
  for(const s of parts){
    const [least,more]=LEVEL[role(s)], t=clamp(s.start,0,duration);
    if(strength.length && !(t>strength.at(-1).t)) continue;
    strength.push({t,level:Math.round((least+more*clamp(s.power??.5,0,1))*100)/100});
  }
  return {version:1,duration,points,hits:kept,parts:strength};
}
// The same without the music, for when it can't be analysed. It is stored saying so.
export const evenPath=duration=>({...buildPath({duration}),even:true});

export function validPath(path){
  const finite=Number.isFinite;
  if(path?.version!==1 || !finite(path.duration) || !(path.duration>0) ||
    ![undefined,true].includes(path.even)) return false;
  const {duration,points,hits,parts}=path;
  const within=t=>finite(t) && t>=0 && t<=duration;
  return Array.isArray(points) && points.length>=2 && points.length<=5000 &&
    points.every((p,i)=>p && within(p.t) && (!i || p.t>points[i-1].t) &&
      finite(p.x) && Math.abs(p.x)<=1 && finite(p.y) && Math.abs(p.y)<=1 &&
      finite(p.z) && p.z>=0 && p.z<=1) &&
    Array.isArray(hits) && hits.length<=5000 &&
    hits.every((t,i)=>within(t) && (!i || t-hits[i-1]>=RISE+FALL)) &&
    // Paths made before there were photo transitions have no parts.
    (parts===undefined || Array.isArray(parts) && parts.length>=1 && parts.length<=5000 &&
      parts.every((p,i)=>p && within(p.t) && (!i || p.t>parts[i-1].t) &&
        finite(p.level) && p.level>=0 && p.level<=1));
}

/* Monotone cubic Hermite (Fritsch-Carlson). Both sides of a point share its
   tangent, so position and speed run through it, and no value leaves the range
   of its neighbours. The ends stand still. */
const slopes=new WeakMap();
function tangents(path){
  if(!slopes.has(path)){
    const {points}=path, last=points.length-1;
    slopes.set(path,Object.fromEntries(AXES.map(k=>{
      const d=points.slice(1).map((p,i)=>(p[k]-points[i][k])/(p.t-points[i].t));
      const m=points.map((_,i)=>i && i<last && d[i-1]*d[i]>0 ? (d[i-1]+d[i])/2 : 0);
      d.forEach((slope,i)=>{
        if(!slope){ m[i]=m[i+1]=0; return; }
        const long=Math.hypot(m[i],m[i+1])/Math.abs(slope);
        if(long>3){ m[i]*=3/long; m[i+1]*=3/long; }
      });
      return [k,m];
    })));
  }
  return slopes.get(path);
}

// The index of the last item at or before t, or -1.
function before(list,t,time=v=>v){
  let lo=-1, hi=list.length-1;
  while(lo<hi){
    const mid=(lo+hi+1)>>1;
    if(time(list[mid])<=t) lo=mid;
    else hi=mid-1;
  }
  return lo;
}

export function poseAt(path,time){
  const {points,hits}=path, t=clamp(time,0,path.duration), m=tangents(path);
  const i=clamp(before(points,t,p=>p.t),0,points.length-2);
  const a=points[i], b=points[i+1], h=b.t-a.t, s=clamp((t-a.t)/h,0,1);
  const s2=s*s, s3=s2*s, pose={};
  for(const k of AXES)
    pose[k]=(2*s3-3*s2+1)*a[k]+(s3-2*s2+s)*h*m[k][i]+(3*s2-2*s3)*b[k]+(s3-s2)*h*m[k][i+1];
  const age=t-hits[before(hits,t)];              // NaN before the first
  pose.beat=age<RISE?smooth(age/RISE):age<RISE+FALL?1-smooth((age-RISE)/FALL):0;
  return pose;
}

/* How strong the song is just before and just after a moment, 0..1. Without a path
   it is in between. An older path only says how close its camera is about to be. */
export function levelsAt(path,time){
  if(!path) return [.5,.5];
  if(path.parts){
    const at=t=>path.parts[Math.max(0,before(path.parts,t,p=>p.t))].level;
    return [at(time-.75),at(time+.75)];
  }
  const near=from=>{
    let z=0;
    for(let i=0;i<=7;i++) z=Math.max(z,poseAt(path,from+i).z);
    return clamp((z-.2)*.9,0,1);
  };
  return [near(time-8),near(time+1)];
}

/* ---------------- one format ---------------- */

export const RESERVE=.08;   // of the frame's short side: how far the subject may travel beside lyrics
export const GUESS=.12;     // of the same: the circle assumed around the middle without a point
export const MOST=1.3;      // the closest the camera ever gets, at amount 100
// Of what pushing in gains, how much the drift may use. The rest keeps the photo's
// edge outside the frame when the screen shakes.
const DRIFT=.65;
const ENLARGE=2.5;          // frame px per photo px, beyond which a photo isn't pushed into

/* How far the camera may go in one format's frame.
     rect    the photo as framed, {x,y,w,h} in frame px
     scale   frame px per photo px there
     focus   the point of interest in frame px, or null
     radius  of the circle kept clear around it, or around the middle
     block   the lyrics are a block beside the photo
   'cover' pushes in about the focus, so that what is seen stays within the crop
   there was. 'contain' must show the whole photo: it starts smaller and comes up
   to full size. Too little room means less motion, never a bare edge.
   `most` is the push at the pose z=1, `sway` the drift at x=y=1 with it. */
export function cameraRoom({W,H,rect,scale,fit,focus,radius,block},amount){
  const contain=fit==='contain', size=[W,H];
  const point=focus??[W/2,H/2];
  const at=contain?[W/2,H/2]:point.map((v,i)=>clamp(v,0,size[i]));
  // From there to the nearer edge: of the frame, or of what shows of the photo.
  const gap=contain
    ? at.map((v,i)=>{
      const from=i?rect.y:rect.x, to=from+(i?rect.h:rect.w);
      return Math.max(0,Math.min(v-Math.max(0,from),Math.min(size[i],to)-v));
    })
    : at.map((v,i)=>Math.min(v,size[i]-v));
  let most=amount>0 ? .04+(MOST-1.04)*amount/100 : 0;
  // A subject that was whole stays whole, with some of its room left to drift in.
  const whole=!contain && focus && point.every((v,i)=>v>=radius && v<=size[i]-radius);
  if(!contain){
    most=Math.min(most,Math.max(0,ENLARGE/scale-1));
    if(whole) for(const v of gap) most=Math.min(most,(v-radius)/(.4*v+radius));
  }
  // Beside lyrics the push may take most of the reserve and the drift the rest.
  const reserve=RESERVE*Math.min(W,H), grows=radius+Math.hypot(point[0]-at[0],point[1]-at[1]);
  if(block) most=Math.min(most,.7*reserve/grows);
  const drift=contain ? most : DRIFT*most;
  const sway=gap.map(v=>whole ? Math.min(v*drift,v-radius*(1+most)) : v*drift);
  const k=block ? Math.min(1,(reserve-grows*most)/Math.max(1e-9,Math.hypot(...sway))) : 1;
  return {most,at,sway:sway.map(v=>v*k),contain,gap,whole:!!whole,reserve,grows};
}

/* Where `rect`, the photo as framed or a part of it, lands at a pose. `punch`
   0..1 is how much of the accent the whole frame's Beat zoom already does. */
export function cameraRect(rect,room,pose,punch=0){
  return land(rect,room,stand(room,pose,punch));
}
// The same as a scale and a shift about `at`.
function stand({most,sway,contain},pose,punch){
  const push=1+most*(pose.z*.85+.15*pose.beat*(1-punch));
  const s=contain?push/(1+most):push;
  const share=most?Math.abs(s-1)/most:0;
  return {s,dx:pose.x*share*sway[0],dy:pose.y*share*sway[1]};
}
const land=(rect,{at},{s,dx,dy})=>({x:at[0]+(rect.x-at[0])*s+dx,
  y:at[1]+(rect.y-at[1])*s+dy, w:rect.w*s, h:rect.h*s});

/* ---------------- the zoom pulse ---------------- */

export const STILL={x:0,y:0,z:0,beat:0};      // the pose without a camera
const PULSE=.12;                              // of the framed photo's size, at the height of one

/* How far a pulse may scale the photo from where the camera has it: in and out.
   It borrows from the room at the full amount, as the camera at a middling one
   leaves most of that, even in a chorus. Nothing here gives up what cameraRoom()
   promises: covered edges, a whole subject, the lyrics' reserve, the resolution. */
function pulseRoom(frame,room,{s,dx,dy}){
  const full=cameraRoom(frame,100), {gap,whole,reserve,grows,contain}=room;
  const off=[dx,dy].map(Math.abs), beside=(reserve-Math.hypot(dx,dy))/grows;
  let top=contain?1:1+full.most, floor=contain?1/(1+full.most):1;
  gap.forEach((v,i)=>{
    if(contain) top=Math.min(top,v>0?1-off[i]/v:1);
    else if(whole) top=Math.min(top,(v-off[i])/frame.radius);
  });
  if(frame.block){ top=Math.min(top,1+beside); if(contain) floor=Math.max(floor,1-beside); }
  return {into:Math.max(0,Math.min(PULSE,top-s)),out:Math.max(0,Math.min(PULSE,s-floor))};
}
/* Which way a pulse at `pose`, the camera's at the cut, goes: {size,out}. In as a
   rule. Where the camera is as close as it gets, or the whole photo must show, it
   pulls back instead. */
export function pulseAt(frame,amount,pose){
  const room=cameraRoom(frame,amount);
  const {into,out}=pulseRoom(frame,room,stand(room,{...pose,beat:0},0));
  return into>=PULSE*.6 || into>=out ? {size:into,out:false} : {size:out,out:true};
}
/* How far from the point of interest anything of its circle can get: with the camera
   as close as it comes, a pulse on top of that and all of the drift. */
export function cameraReach(frame,amount){
  const {most,at,sway,reserve}=cameraRoom(frame,amount), {size,out}=pulseAt(frame,amount,{...STILL,z:1});
  const point=frame.focus??[frame.W/2,frame.H/2], close=most+(out?0:size);
  const reach=frame.radius*(1+close)+Math.hypot(point[0]-at[0],point[1]-at[1])*close+Math.hypot(...sway);
  // Beside a block of lyrics it never leaves their reserve.
  return frame.block?Math.min(reach,frame.radius+reserve):reach;
}
// cameraRect() with `k` 0..1 of a pulse that goes in or `out`.
export function pulseRect(rect,frame,amount,pose,punch,k,out){
  const room=cameraRoom(frame,amount), now=stand(room,pose,punch);
  const left=pulseRoom(frame,room,now), s=now.s+k*(out?-left.out:left.into);
  // Closer to the frame's own size a filled photo has less to drift in.
  const keep=out && !room.contain && now.s>1?(s-1)/(now.s-1):1;
  return land(rect,room,{s,dx:now.dx*keep,dy:now.dy*keep});
}
