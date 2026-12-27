// The photo's own transitions (js/render/photo-cuts.js), the room for a pulse
// (camera.js) and Smart Create around a photo (js/edit/arrange.js).
import assert from 'node:assert/strict';
globalThis.matchMedia=()=>({matches:false});
const {buildPath,validPath,levelsAt,poseAt,cameraRoom,cameraRect,pulseAt,pulseRect,STILL,MOST}=await import('../js/render/camera.js');
const {swell,defocus,resolvePhoto,photoCut,photoCueAt,blurPixels,LEAST}=await import('../js/render/photo-cuts.js');
const {cutWindow,transitionAt}=await import('../js/render/transitions.js');
const {photoFrame,placed,visualCover,subjectIn}=await import('../js/render/photo.js');
const {FORMATS}=await import('../js/core/format.js');
const {LYRIC_ANIMS,MODES}=await import('../js/core/config.js');
const {validCuts,readCuts,validStyle,withLettering,photoMoves,presets}=await import('../js/edit/looks.js');
const {propose}=await import('../js/edit/arrange.js');

/* ---------------- windows and ends ---------------- */

const look=visualiser=>({...presets.get('Studio'),visualiser});
const cut=(time,photo,transition='cut',visualiser=true)=>({time,name:'Own',transition,...(photo && {photo}),style:look(visualiser)});
const song=buildPath({duration:120,sections:[['intro',0,.1],['verse',20,.4],['chorus',50,.9],['break',80,.1],['chorus',90,1]]
  .map(([kind,start,power],i,all)=>({kind,start,end:all[i+1]?.[1]??120,power}))});
const options={mode:'image',path:song};
{
  const cuts=[cut(20),cut(50),cut(50.6),cut(50.7),cut(80,'none')];
  for(const [i,half] of [[0,.52],[1,.3],[2,null],[3,null],[4,.52]]){
    const t=cuts[i].time, at=cutWindow(cuts,t);
    assert.equal(at && Math.round(at.half*1e6)/1e6,half);
    if(!at) continue;
    // The same window as the visualiser's transition.
    const moving=cuts.map(c=>({...c,transition:'roll'}));
    for(const d of [-half-.001,-half+.001,0,half-.001,half+.001])
      assert.equal(!!photoCueAt(cuts,t+d,look(true),options),!!transitionAt(moving,t+d,look(true)));
    // Nothing added and no speed at either end.
    const k=d=>photoCueAt(cuts,t+d,look(true),options)?.k??0, h=1e-4;
    for(const end of [-half,half]){
      const inside=end-Math.sign(end)*h;
      assert(k(inside)<1e-5,'value '+k(inside));
      assert(k(inside)/h<.01,'slope');
    }
    assert(Math.abs(k(0)-Math.min(1,half/.4))<1e-9,'strongest at the cut, less in a short window');
  }
  assert.equal(photoCueAt([],5,look(true),options),null);
}
for(const f of [swell,u=>defocus(swell(u))[0],u=>defocus(swell(u))[1]])
  for(const end of [0,1]){
    const near=Math.abs(end-1e-4);
    assert(f(end)===0 || f(end)<1e-12);
    assert(f(near)/1e-4<.01);
  }

/* ---------------- the pulse's room ---------------- */

const sizes=[{width:1200,height:1600},{width:900,height:3000},{width:4000,height:1000},{width:300,height:400},{width:6000,height:4000}];
const e=1e-6;
let seen=0;
for(const size of sizes) for(const format of Object.values(FORMATS)) for(const fit of ['cover','contain'])
  for(const focus of [null,[.5,.5],[.1,.3],[.9,.85]]) for(const place of ['default','left']) for(const amount of [0,50,100]){
    const {W,H}=format, what=[size.width,format.name,fit,focus,place,amount].join(' ');
    const settings={fit,zoom:100,x:0,y:0,focus:focus??[],focusSize:20};
    const {dw,dh,dx,dy}=placed(size,photoFrame(size,settings,format,place),format), scale=dw/size.width;
    const point=focus && [dx+focus[0]*dw,dy+focus[1]*dh], rect={x:dx,y:dy,w:dw,h:dh};
    const radius=focus ? .2*Math.min(dw,dh) : .12*Math.min(W,H);
    const frame={W,H,rect,scale,fit,focus:point,radius,block:place!=='default'};
    const whole=point && point.every((v,i)=>v>=radius-e && v<=[W,H][i]-radius+e);
    for(const time of [20,50,65,90]){
      const pose=t=>amount?poseAt(song,t):STILL, {size:room,out}=pulseAt(frame,amount,pose(time));
      const room0=cameraRoom(frame,amount);
      for(let d=-.52;d<=.52001;d+=.04){
        const k=swell(.5+d/1.04), now=pose(time+d), at=pulseRect(rect,frame,amount,now,0,k,out), s=at.w/dw;
        const calm=cameraRect(rect,room0,now,0);
        if(Math.abs(d)>.5199) for(const key of ['x','y','w','h']) assert(Math.abs(at[key]-calm[key])<1e-6,what+': returns to the path');
        assert(Math.abs(s-calm.w/dw)<=.12+e,what);
        if(fit==='cover'){
          assert(at.x<=e && at.y<=e && at.x+at.w>=W-e && at.y+at.h>=H-e,what+': covered');
          assert(s<=MOST+e && (s<=1+e || s*scale<=2.5+e),what+': resolution');
        }else for(const u of [Math.max(0,dx),Math.min(W,dx+dw)]) for(const v of [Math.max(0,dy),Math.min(H,dy+dh)]){
          const a=at.x+(u-dx)*s, b=at.y+(v-dy)*s;
          assert(a>=-e && a<=W+e && b>=-e && b<=H+e,what+': whole');
        }
        if(whole){
          const a=at.x+(point[0]-dx)*s, b=at.y+(point[1]-dy)*s, r=radius*s;
          assert(a-r>=-e && a+r<=W+e && b-r>=-e && b+r<=H+e,what+': the circle stays in');
        }
        seen++;
      }
      // Plain to see on an ordinary photo, a chorus with its close camera included.
      if(size.width===1200 && place==='default' && focus?.[0]!==.1 && focus?.[0]!==.9) assert(room>.07,what+' '+room);
      if(size.width===300 && fit==='cover') assert(room<LEAST,'a small photo is not blown up');
    }
  }
assert(seen>1e4);

/* ---------------- what Auto picks ---------------- */

assert.deepEqual(levelsAt(null,5),[.5,.5]);
{
  const at=(time,kind,more={},size=.12)=>resolvePhoto({...photoCut([cut(time,kind)],0,look(true),options),space:20,...more},size);
  assert.equal(at(20),'sweep','a rise');
  assert.equal(at(50),'pulse','into the chorus');
  assert.equal(at(80),'none','a calm part');
  assert.equal(at(35),'focus','within the verse');
  assert.equal(at(50,'auto'),at(50));
  assert.equal(at(50,undefined,{},0),'sweep','no room');
  assert.equal(at(50,undefined,{space:3}),'sweep','a short scene');
  assert.equal(at(50,undefined,{space:1}),'none','a very short one');
  // Paths of v1.1C have no parts: the same tendency from how close the camera is.
  const {parts,...old}=song, was=(time,more)=>resolvePhoto({...photoCut([cut(time)],0,look(true),{...options,path:old}),space:20,...more},.12);
  assert(validPath(old));
  assert.deepEqual([was(50),was(82)],['pulse','none']);
  for(const bad of [[],null,[{t:0,level:2}],[{t:0}],[{t:5,level:0},{t:5,level:1}],[{t:999,level:0}],Array(5001).fill({t:0,level:0})])
    assert(!validPath({...old,parts:bad}),JSON.stringify(bad)?.slice(0,60));

  // Two strong movements never meet.
  for(const transition of ['auto','dive','split','roll','cut']) for(const visualiser of [true,false]) for(const mode of ['both','image'])
    for(const kind of photoMoves.keys()) for(const time of [20,50,95]){
      const found=photoCut([cut(time,kind,transition,visualiser)],0,look(visualiser),{mode,path:song});
      const strong=mode==='both' && transition!=='cut' && (visualiser || transition==='dive');
      assert.equal(found.strong,strong,[transition,visualiser,mode].join());
      const to=resolvePhoto(found,.12);
      if(strong) assert.notEqual(to,'pulse');
      if(kind!=='auto') assert.equal(to,kind==='pulse' && strong?'sweep':kind);
    }
}

/* ---------------- the blurred copy ---------------- */
{
  const w=40,h=30, data=new Uint8ClampedArray(w*h*4).fill(255);
  blurPixels(data,w,h,5);
  assert(data.every(v=>v>=254),'no dark or see-through rim');
  for(let y=0;y<h;y++) for(let x=0;x<w;x++) data.set(x<20?[255,0,0,255]:[0,0,0,0],(y*w+x)*4);
  blurPixels(data,w,h,3);
  assert(data[(5*w+20)*4]>250 && data[(5*w+20)*4+3]>60,'see-through pixels lend no black');
}

/* ---------------- stored cuts ---------------- */

const kept=validCuts([{time:5,name:'Silk',transition:'roll',photo:'pulse'},{time:9,name:'Silk',transition:'cut'},
  {time:12,name:'Silk',transition:'cut',photo:'wipe'}],60);
assert.deepEqual(kept.map(c=>c.photo),['pulse',undefined,undefined]);
assert(!('photo' in kept[1]));
assert.equal(withLettering(kept[0],{lyrSize:90}).photo,'pulse');
assert(readCuts([kept[0],kept[1]],60).complete);
for(const photo of ['wipe',null,1]) assert(!readCuts([{...kept[1],photo}],60).complete);

/* ---------------- Smart Create ---------------- */

const DURATION=120, kinds=[['intro',0,.2],['verse',14,.45],['chorus',40,.85],['verse',62,.5],['chorus',84,.95],['outro',108,.2]];
const whole=kinds.map(([kind,start,power],i)=>({kind,label:kind,start,end:kinds[i+1]?.[1]??DURATION,power,
  group:kind==='verse'?1:kind==='chorus'?2:0,vocal:null}));
const lone=[{start:0,end:DURATION,kind:'instrumental',label:'',power:.5,group:0,vocal:null}];
const plan={duration:DURATION,energy:new Float32Array(DURATION*8).fill(.5),cuts:[],hits:Array.from({length:30},(_,i)=>i*4+1)};
const words=Array.from({length:18},(_,i)=>({time:15+i*5,end:19+i*5,text:'lorem dolor amet',
  words:['lorem','dolor','amet'].map((text,k)=>({text,time:15+i*5+k*.6}))}));
const frames=(point,place)=>Object.fromEntries(Object.values(FORMATS).map(f=>[f.name,{place,
  ...subjectIn({width:1200,height:1600},{fit:'cover',zoom:100,x:0,y:0,focus:point,focusSize:12},f,place)}]));
const COMMON={plan,structure:{duration:DURATION,bpm:120,sections:whole}};
for(const mode of ['image','both']) for(const format of ['vertical','wide']) for(const lines of [words,[]])
  for(const sections of [whole,lone]) for(const point of [[],[.5,.9]]) for(const round of [0,1,2,3]) for(const palette of [true,false]){
    const what=[mode,format,lines.length,sections.length,point,round,palette].join(' ');
    const photo={mode,palette,format,lyrics:!!lines.length,frames:frames(point,round%2?'top':'default')};
    const input={plan,structure:{duration:DURATION,bpm:120,sections},lines,round,photo}, before=JSON.stringify(input);
    const list=propose(input);
    assert.equal(JSON.stringify(input),before,'the input is left alone');
    assert.deepEqual(propose(input),list,'the same again');
    assert.deepEqual(list.map(p=>p.id),['cinematic','dynamic','minimal']);
    assert.equal(new Set(list.map(p=>[p.base.style.lyrFont,p.base.style.lyrAnim,p.base.style.fxVignette].join())).size,3,what);
    assert(list[2].amount<=20 && list[0].amount>list[2].amount+30 && list[1].amount>list[2].amount+20);
    for(const p of list){
      const scenes=[p.base,...p.cuts];
      assert.deepEqual(validCuts(p.cuts,DURATION),p.cuts,what);
      for(const {style} of scenes){
        assert.deepEqual(validStyle(style),style,what);
        assert.equal(style.theme,palette?'image':'studio');
        const anim=LYRIC_ANIMS[style.lyrAnim];
        assert(anim.block && (lines.length || !anim.word),what+' '+style.lyrAnim);
        if(mode==='image') assert.equal(style.visualiser,false);
      }
      for(const c of p.cuts) assert(photoMoves.has(c.photo) && c.photo!=='auto' && c.transition==='cut');
      if(mode==='both'){
        const guests=scenes.filter(s=>s.style.visualiser);
        assert(guests.length,what+': a visualiser somewhere');
        for(const {style} of guests){
          const cover=m=>visualCover(FORMATS[format],m,photo.lyrics,photo.frames[format]).subject;
          assert(cover(style.mode)<=Math.max(.03,Math.min(...MODES.map(cover))),what+' '+style.mode);
        }
      }
    }
    if(sections===whole){
      const chorus=p=>p.cuts.find(c=>c.time===40);
      assert.deepEqual([chorus(list[0]).photo,chorus(list[1]).photo],['sweep','pulse'],what);
      const [calm,peak]=[list[2].base.style,chorus(list[2]).style];
      assert(peak.fxVignette>calm.fxVignette+8,what+': Minimal deepens at a peak');
    }
    const other=propose({...input,round:round+1});
    list.forEach((p,i)=>assert.notDeepEqual(other[i],p,what+': another round differs'));
  }
// Without a photo there is no trace of one.
for(const p of propose({...COMMON,lines:words})){
  assert(!('amount' in p) && p.cuts.every(c=>!('photo' in c)));
  assert.deepEqual(propose({...COMMON,lines:words,photo:null}).find(q=>q.id===p.id),p);
}
console.log('Photo transitions passed:',seen,'poses');
