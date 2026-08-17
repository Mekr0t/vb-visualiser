import { W, H, THEMES } from './config.js';
import { state } from './state.js';
import { withAlpha } from './utils.js';
import { audio } from './audio.js';
import { dyn } from './beat.js';

const parts=[];

// geo comes from the render loop's current layout:
// { cy: baseline/center Y, r0: ring spawn radius (orbit/ring modes) }
export function spawnBurst(strength, geo){
  const acc=THEMES[state.theme].accents;
  const count=Math.floor(16+strength*26);
  if(state.mode==='bars' || state.mode==='wave'){
    // sparks fly up from the baseline
    for(let i=0;i<count && parts.length<320;i++){
      parts.push({
        x:90+Math.random()*(W-180),
        y:geo.cy+(Math.random()*40-20),
        vx:(Math.random()-0.5)*1.6,
        vy:-(2.5+Math.random()*5.5)*(0.6+strength*0.6),
        life:1, decay:0.012+Math.random()*0.012,
        size:2.5+Math.random()*4.5,
        color:acc[(Math.random()*3)|0],
        streak:Math.random()<0.45
      });
    }
  }else{
    // radial burst from the ring edge
    const cx=W/2;
    for(let i=0;i<count && parts.length<320;i++){
      const a=Math.random()*Math.PI*2;
      const sp=(3+Math.random()*6)*(0.6+strength*0.7);
      parts.push({
        x:cx+Math.cos(a)*geo.r0, y:geo.cy+Math.sin(a)*geo.r0,
        vx:Math.cos(a)*sp+(Math.random()-0.5)*1.2,
        vy:Math.sin(a)*sp+(Math.random()-0.5)*1.2,
        life:1, decay:0.014+Math.random()*0.014,
        size:2.5+Math.random()*4,
        color:acc[(Math.random()*3)|0],
        streak:Math.random()<0.55
      });
    }
  }
}

// Particles stop being stepped as soon as they stop being drawn, so without
// this they'd sit frozen mid-flight and pop back the moment the layer (or
// safe mode) is switched again.
export function clearParticles(){ parts.length=0; }

export function stepParticles(){
  // Velocities, drag and lifetimes are all per 60 fps frame, so they're scaled
  // by how much of one this frame is worth — otherwise the same burst travels
  // twice as far on a 120 Hz display as on a 60 Hz one. The spawn chance
  // scales too, or a faster display would emit twice the motes per second.
  const step=dyn.step;
  const drag=Math.pow(0.985,step);
  // gentle ambient motes while music plays, rate tied to loudness
  if(state.hasTrack && !audio.paused && parts.length<90 && Math.random()<dyn.loudness*0.5*step){
    const acc=THEMES[state.theme].accents;
    parts.push({
      x:Math.random()*W, y:H*0.25+Math.random()*H*0.55,
      vx:(Math.random()-0.5)*0.5, vy:-(0.4+Math.random()*0.8),
      life:0.6, decay:0.005+Math.random()*0.004,
      size:1.5+Math.random()*2,
      color:acc[(Math.random()*3)|0],
      streak:false
    });
  }
  for(let i=parts.length-1;i>=0;i--){
    const p=parts[i];
    p.x+=p.vx*step; p.y+=p.vy*step;
    p.vx*=drag; p.vy*=drag;
    p.life-=p.decay*step;
    if(p.life<=0) parts.splice(i,1);
  }
}

export function drawParticles(ctx){
  ctx.save();
  ctx.globalCompositeOperation='lighter'; // additive = light, not paint
  ctx.lineCap='round';
  for(const p of parts){
    const a=Math.max(0,Math.min(1,p.life));
    if(p.streak){
      ctx.strokeStyle=withAlpha(p.color,a*0.9);
      ctx.lineWidth=Math.max(0.5,p.size*a);
      ctx.beginPath();
      ctx.moveTo(p.x-p.vx*4, p.y-p.vy*4);
      ctx.lineTo(p.x,p.y);
      ctx.stroke();
    }else{
      ctx.fillStyle=withAlpha(p.color,a*0.9);
      ctx.beginPath();
      ctx.arc(p.x,p.y,Math.max(0.1,p.size*a),0,Math.PI*2);
      ctx.fill();
    }
  }
  ctx.restore();
}
