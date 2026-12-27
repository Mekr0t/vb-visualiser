/*
  The camera over the background photo: one path for the whole song, and what it
  means in the frame of a format.

  The path holds intent only: z 0..1 of the push there is room for, x and y -1..1
  of drift, and the hits it accents. It knows nothing of the photo, the format or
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
  return {version:1,duration,points,hits:kept};
}
// The same without the music, for when it can't be analysed. It is stored saying so.
export const evenPath=duration=>({...buildPath({duration}),even:true});

export function validPath(path){
  const finite=Number.isFinite;
  if(path?.version!==1 || !finite(path.duration) || !(path.duration>0) ||
    ![undefined,true].includes(path.even)) return false;
  const {duration,points,hits}=path;
  const within=t=>finite(t) && t>=0 && t<=duration;
  return Array.isArray(points) && points.length>=2 && points.length<=5000 &&
    points.every((p,i)=>p && within(p.t) && (!i || p.t>points[i-1].t) &&
      finite(p.x) && Math.abs(p.x)<=1 && finite(p.y) && Math.abs(p.y)<=1 &&
      finite(p.z) && p.z>=0 && p.z<=1) &&
    Array.isArray(hits) && hits.length<=5000 &&
    hits.every((t,i)=>within(t) && (!i || t-hits[i-1]>=RISE+FALL));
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
  return {most,at,sway:sway.map(v=>v*k),contain};
}

/* Where `rect`, the photo as framed or a part of it, lands at a pose. `punch`
   0..1 is how much of the accent the whole frame's Beat zoom already does. */
export function cameraRect(rect,{most,at,sway,contain},pose,punch=0){
  const push=1+most*(pose.z*.85+.15*pose.beat*(1-punch));
  const s=contain?push/(1+most):push;
  const share=most?Math.abs(s-1)/most:0;
  return {x:at[0]+(rect.x-at[0])*s+pose.x*share*sway[0],
    y:at[1]+(rect.y-at[1])*s+pose.y*share*sway[1], w:rect.w*s, h:rect.h*s};
}
