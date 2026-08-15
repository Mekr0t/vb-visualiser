import { W, H, THEMES, LYRIC_FONTS, LYRIC_ANIMS, reduceMotion } from './config.js';
import { state } from './state.js';
import { $, mixHex, withAlpha, rr, ellip, wrapFit, fmtTime, easeOut, clamp, drawImageFramed } from './utils.js';
import { coverFrame, vidFrame } from './assets.js';
import { video, videoReady } from './videobg.js';
import { audio, graph } from './audio.js';
import { dyn, detectBeat } from './beat.js';
import { spawnBurst, stepParticles, drawParticles, clearParticles } from './particles.js';
import { getDisplay, lyr } from './lyrics.js';

const cv = $('cv'), ctx = cv.getContext('2d');

/* ---------------- theme-derived caches ---------------- */

// Per-theme precomputed spoke colors (Orbit) — circular gradient a0→a1→a2→a0
let spokeColors=[];
export function buildSpokeColors(){
  const a=THEMES[state.theme].accents, n=110;
  spokeColors=[];
  for(let i=0;i<n;i++){
    const t=(i/n)*3, seg=Math.floor(t)%3, f=t-Math.floor(t);
    spokeColors.push(mixHex(a[seg], a[(seg+1)%3], f));
  }
}
buildSpokeColors();

/* ---------------- layout ----------------
   When a lyrics stack is on screen the visual shifts up and shrinks
   so the zone between visual and song card stays clear. */
function layout(lyricsOn){
  return lyricsOn ? {
    bars :{cy:640, amp:420},
    orbit:{cy:680, r0:225, disc:172, len:235},
    ring :{cy:680, base:265, amp:118},
  } : {
    bars :{cy:810, amp:620},
    orbit:{cy:830, r0:280, disc:218, len:300},
    ring :{cy:830, base:330, amp:150},
  };
}

/* ---------------- spectrum sampling ---------------- */

// Real data when playing, gentle synthetic motion otherwise
function getSpectrum(n){
  const out=new Float32Array(n);
  if(graph.analyser && state.hasTrack){
    graph.analyser.getByteFrequencyData(graph.freqData);
    const fd=graph.freqData;
    const usable=Math.floor(fd.length*0.62);
    for(let i=0;i<n;i++){
      const idx=Math.floor(Math.pow(i/(n-1),1.6)*(usable-1));
      let s=0,c=0;
      for(let j=idx;j<Math.min(idx+3,usable);j++){s+=fd[j];c++;}
      out[i]=Math.max(s/c/255, 0.02);
    }
  }else{
    const t=performance.now()/1000;
    for(let i=0;i<n;i++){
      const a=Math.sin(t*1.4+i*0.55)*0.5+0.5;
      const b=Math.sin(t*0.53+i*0.21+1.7)*0.5+0.5;
      out[i]=(a*0.6+b*0.4)*(1-(i/n)*0.55)*0.45+0.04;
    }
  }
  return out;
}
function getWave(n){
  const out=new Float32Array(n);
  if(graph.analyser && state.hasTrack && !audio.paused){
    graph.analyser.getByteTimeDomainData(graph.timeData);
    const td=graph.timeData;
    for(let i=0;i<n;i++){
      out[i]=(td[Math.floor(i/n*td.length)]-128)/128;
    }
  }else{
    const t=performance.now()/1000;
    for(let i=0;i<n;i++){
      out[i]=Math.sin(i/n*Math.PI*6+t*2)*0.18*Math.sin(t*0.8+i*0.02);
    }
  }
  return out;
}

/* ---------------- visual modes ---------------- */

function drawBars(g){
  const n=56, spec=getSpectrum(n);
  const x0=90, x1=W-90, span=x1-x0;
  const cy=g.cy;
  const bw=span/n*0.6, gap=span/n;
  const acc=THEMES[state.theme].accents;
  const grad=ctx.createLinearGradient(0,cy-g.amp-20,0,cy+g.amp+20);
  grad.addColorStop(0,acc[0]);
  grad.addColorStop(0.5,acc[1]);
  grad.addColorStop(1,acc[2]);
  ctx.fillStyle=grad;
  for(let i=0;i<n;i++){
    const h=spec[i]*g.amp*(1+dyn.pulse*0.15)+8;
    const x=x0+i*gap+(gap-bw)/2;
    rr(ctx,x,cy-h,bw,h*2,bw/2);
    ctx.fill();
  }
}

function drawArtDisc(cx,cy,r){
  ctx.save();
  ctx.translate(cx,cy);
  ctx.rotate(dyn.rotA);
  ctx.beginPath(); ctx.arc(0,0,r,0,Math.PI*2); ctx.clip();
  if(state.art){
    drawImageFramed(ctx,state.art,-r,-r,r*2,r*2,coverFrame());
  }else{
    // vinyl placeholder
    ctx.fillStyle='#15161C'; ctx.fillRect(-r,-r,r*2,r*2);
    ctx.strokeStyle='rgba(255,255,255,0.07)';
    ctx.lineWidth=2;
    for(let g=r*0.35;g<r;g+=14){
      ctx.beginPath(); ctx.arc(0,0,g,0,Math.PI*2); ctx.stroke();
    }
    ctx.fillStyle=THEMES[state.theme].accents[1];
    ctx.beginPath(); ctx.arc(0,0,r*0.24,0,Math.PI*2); ctx.fill();
    ctx.fillStyle='#0B0D12';
    ctx.beginPath(); ctx.arc(0,0,r*0.05,0,Math.PI*2); ctx.fill();
  }
  ctx.restore();
  ctx.strokeStyle='rgba(255,255,255,0.22)';
  ctx.lineWidth=4;
  ctx.beginPath(); ctx.arc(cx,cy,r,0,Math.PI*2); ctx.stroke();
}

function drawOrbit(g){
  const n=110, spec=getSpectrum(n);
  const cx=W/2, cy=g.cy;
  const r0=g.r0*(1+dyn.pulse*0.05);
  ctx.lineCap='round';
  ctx.lineWidth=6;
  for(let i=0;i<n;i++){
    const a=(i/n)*Math.PI*2 - Math.PI/2 + dyn.rotA*0.35;
    const len=spec[i]*g.len*(1+dyn.pulse*0.35)+6;
    ctx.strokeStyle=spokeColors[i];
    ctx.beginPath();
    ctx.moveTo(cx+Math.cos(a)*r0,        cy+Math.sin(a)*r0);
    ctx.lineTo(cx+Math.cos(a)*(r0+len),  cy+Math.sin(a)*(r0+len));
    ctx.stroke();
  }
  drawArtDisc(cx,cy,g.disc*(1+dyn.pulse*0.03));
}

function drawRing(g){
  const n=200, wave=getWave(n);
  const cx=W/2, cy=g.cy;
  const base=g.base;
  const acc=THEMES[state.theme].accents;

  const sm=new Float32Array(n);
  for(let i=0;i<n;i++){
    sm[i]=(wave[(i-1+n)%n]+wave[i]+wave[(i+1)%n])/3;
  }
  function ringPath(scale,amp){
    ctx.beginPath();
    for(let i=0;i<=n;i++){
      const k=i%n;
      const a=(k/n)*Math.PI*2 - Math.PI/2;
      const r=(base+sm[k]*amp)*scale*(1+dyn.pulse*0.12);
      const x=cx+Math.cos(a)*r, y=cy+Math.sin(a)*r;
      i===0?ctx.moveTo(x,y):ctx.lineTo(x,y);
    }
    ctx.closePath();
  }
  const rg=ctx.createRadialGradient(cx,cy,0,cx,cy,base+160);
  rg.addColorStop(0,withAlpha(acc[2],0.16));
  rg.addColorStop(1,'rgba(0,0,0,0)');
  ctx.fillStyle=rg;
  ringPath(1,g.amp); ctx.fill();

  ctx.strokeStyle=withAlpha(acc[2],0.35);
  ctx.lineWidth=3;
  ringPath(0.72,g.amp*0.73); ctx.stroke();

  ctx.save();
  if(!state.safe){
    ctx.shadowColor=acc[0];
    ctx.shadowBlur=24;
  }
  const lg=ctx.createLinearGradient(cx-base,cy,cx+base,cy);
  lg.addColorStop(0,acc[0]); lg.addColorStop(1,acc[1]);
  ctx.strokeStyle=lg;
  ctx.lineWidth=6;
  ringPath(1,g.amp); ctx.stroke();
  ctx.restore();
}

/* ---------------- lyrics layer ---------------- */
/* 3-line stack: previous and next ghosted, active line centered.
   Line changes slide the stack up with a fade. Optional karaoke
   sweep fills the active line over its duration (line-based). */
// Uppercasing can change a string's length (ß → SS), which would desync the
// sweep's character offsets from the text actually drawn. Leave those alone.
function lyricCase(t){
  if(!state.lyrCaps || !t) return t;
  const u=t.toUpperCase();
  return u.length===t.length ? u : t;
}

// Dark stroke behind the glyphs. Not decoration: the album-art background can
// be bright, and the beat flash deliberately punches through the dimming —
// which is exactly the moment plain white text would disappear.
function outlineText(text,x,y,px){
  const o=state.lyrOutline/100;
  if(o<=0.01) return;
  ctx.save();
  ctx.lineJoin='round';
  ctx.miterLimit=2;
  ctx.lineWidth=Math.max(1,px*0.16*o);
  ctx.strokeStyle=`rgba(0,0,0,${(0.55+0.35*o).toFixed(3)})`;
  if(!state.safe){
    ctx.shadowColor=`rgba(0,0,0,${(0.5*o).toFixed(3)})`;
    ctx.shadowBlur=px*0.35*o;
  }
  ctx.strokeText(text,x,y);
  ctx.restore();
}

/* ---- per-word rendering ----
   wrapFit hands back rows as plain strings, so to animate individual words we
   have to walk the line's word segments back onto them. Segments carry their
   trailing space and greedyWrap drops the space it broke on, which is the only
   fiddly part. Returns null if the two don't reconcile (an ellipsized line,
   say) so the caller can fall back to drawing whole rows. */
function rowsToWords(rows, words){
  const out=[];
  let wi=0, off=0;
  for(const row of rows){
    const items=[];
    let need=row.length;
    while(need>0){
      if(wi>=words.length) return null;
      const seg=words[wi].text;
      const take=Math.min(seg.length-off, need);
      if(take<=0) return null;
      items.push({time:words[wi].time, text:seg.substr(off,take)});
      off+=take; need-=take;
      if(off>=seg.length){ wi++; off=0; }
    }
    if(wi<words.length && words[wi].text[off]===' '){
      off++;
      if(off>=words[wi].text.length){ wi++; off=0; }
    }
    out.push(items);
  }
  return out;
}

// Draws one glyph run centred on cx, with its own scale/offset/alpha.
function paintWord(text,cx,y,px,scale,dyOff,a,color){
  if(a<=0.004 || !text) return;
  ctx.save();
  ctx.translate(cx,y+dyOff);
  if(scale!==1) ctx.scale(scale,scale);
  outlineText(text,0,0,px);
  ctx.fillStyle=withAlpha(color,a);
  ctx.fillText(text,0,0);
  ctx.restore();
}

// Lays a row of word segments out left to right and hands each to `fx`.
// Advances by the segment width (space included) but centres the glyphs on
// their visible part, so trailing spaces don't drag the row off-centre.
function layoutWordRow(items,y,px,fx){
  const m=items.map(it=>{
    const glyph=it.text.replace(/\s+$/,'');
    return {time:it.time, glyph,
            adv:ctx.measureText(it.text).width,
            gw:ctx.measureText(glyph).width};
  });
  const last=m[m.length-1];
  const visual=m.reduce((n,w)=>n+w.adv,0)-(last.adv-last.gw);
  let x=W/2-visual/2;
  for(const w of m){ fx(w, x+w.gw/2, y, px); x+=w.adv; }
}

/* Effects. Each gets the word, its centre, and decides scale/offset/alpha.
   `t` is the offset-adjusted playback clock, so onsets line up with the audio. */
const WORD_FX={
  // Each word punches up as it lands, then settles.
  pop(w,cx,y,px,t,hi,alpha){
    const age=t-w.time;
    if(age<0){ paintWord(w.glyph,cx,y,px,1,0,0.30*alpha,hi); return; }
    const p=clamp(age/0.26,0,1);
    paintWord(w.glyph,cx,y,px,1+0.20*Math.sin(p*Math.PI),0,alpha,hi);
  },
  // Words aren't there until sung — they fade up and settle into place.
  reveal(w,cx,y,px,t,hi,alpha){
    const age=t-w.time;
    if(age<0) return;
    const p=clamp(age/0.28,0,1);
    paintWord(w.glyph,cx,y,px,1,(1-easeOut(p))*px*0.34,easeOut(p)*alpha,hi);
  },
  // Only the word being sung is lit; the rest of the line stays readable.
  spotlight(w,cx,y,px,t,hi,alpha,cur){
    const on=w.time===cur;
    paintWord(w.glyph,cx,y,px,on?1.07:1,0,(on?1:0.30)*alpha,hi);
  },
};

function drawLyrics(disp){
  const acc=THEMES[state.theme].accents;
  const font=LYRIC_FONTS[state.lyrFont]||LYRIC_FONTS.grotesk;
  const hi=state.lyrThemeColor?acc[1]:state.lyrColor;
  const s=(state.lyrSize/100)*(font.scale||1);
  const dy=(state.lyrPos-50)*7;
  const maxW=W-200;
  const yActive=1370+dy;
  const slide=(1-easeOut(disp.animP))*46;
  const FAMILY=font.stack;
  const ghostPx=34*s;

  // Asking for bigger text has to buy more rows to put it on. Capped at two,
  // a long line just shrank back to whatever fitted and the size slider did
  // nothing at all above ~100%.
  const maxRows = state.lyrSize>=115 ? 3 : 2;

  // Approximated timings can't carry an effect honestly, so anything word-based
  // degrades to a plain line rather than animating to a beat that isn't real.
  const animKey = LYRIC_ANIMS[state.lyrAnim] ? state.lyrAnim : 'none';
  const wordFxOk = LYRIC_ANIMS[animKey].word && !!disp.words && !disp.plain;

  ctx.save();
  ctx.textAlign='center';
  ctx.textBaseline='alphabetic';
  ctx.translate(0,slide);

  // "One word only" replaces the whole stack rather than decorating it, so it
  // short-circuits before any of the three-line layout is worked out.
  if(animKey==='oneword' && wordFxOk){
    let cur=null;
    for(const w of disp.words){ if(w.time<=disp.t) cur=w; else break; }
    if(cur){
      const glyph=lyricCase(cur.text).trim();
      if(glyph){
        const fit=wrapFit(ctx,glyph,maxW,font.active,FAMILY,150*s,44*s,1);
        const p=clamp((disp.t-cur.time)/0.22,0,1);
        paintWord(fit.rows[0], W/2, yActive, fit.px, 1+0.16*Math.sin(p*Math.PI), 0, 1, hi);
      }
    }
    ctx.restore();
    return;
  }

  // Lay the active line out first: how tall it turns out to be decides where
  // the ghosts sit, so a three-row line pushes them out instead of colliding.
  const act = disp.active
    ? wrapFit(ctx,lyricCase(disp.active),maxW,font.active,FAMILY,54*s,30*s,maxRows)
    : null;
  const activeFont = act ? `${font.active} ${act.px}px ${FAMILY}` : null;
  const lineH = act ? act.px*1.26 : 0;
  const spread = act ? ((act.rows.length-1)/2)*lineH : 0;
  // Keep the original spacing for the common one- and two-row cases; only
  // push the ghosts further out when the active block actually needs it.
  const yPrev = yActive - Math.max(102*s, spread + (act?act.px*0.85:0) + ghostPx*0.5);
  const yNext = yActive + Math.max(108*s, spread + (act?act.px*0.35:0) + ghostPx*1.2);

  // previous line (ghosted) — shrinks to fit instead of cutting the line short
  if(disp.prev){
    const prev=wrapFit(ctx,lyricCase(disp.prev),maxW,font.ghost,FAMILY,ghostPx,20*s,1);
    outlineText(prev.rows[0], W/2, yPrev, prev.px);
    ctx.fillStyle='rgba(255,255,255,0.30)';
    ctx.fillText(prev.rows[0], W/2, yPrev);
  }

  if(act){
    const alpha=0.35+0.65*disp.animP;
    const {rows,px}=act;
    ctx.font=activeFont;            // the ghost above re-set it
    const rowY = ri => yActive + (ri-(rows.length-1)/2)*lineH;

    // Segments have to be cased the same way the rows were, or the character
    // walk won't line up. rowsToWords returns null if it still doesn't —
    // an ellipsized line, say — and we fall through to plain rows.
    const wordRows = (wordFxOk && WORD_FX[animKey])
      ? rowsToWords(rows, disp.words.map(w=>({time:w.time, text:lyricCase(w.text)})))
      : null;

    if(wordRows){
      let cur=-1;
      for(const w of disp.words){ if(w.time<=disp.t) cur=w.time; else break; }
      const fx=WORD_FX[animKey];
      wordRows.forEach((items,ri)=>{
        layoutWordRow(items, rowY(ri), px,
          (w,cx,y,p)=>fx(w,cx,y,p,disp.t,hi,alpha,cur));
      });
    }else if(animKey==='sweep'){
      // Word-timed lines (enhanced LRC) sweep by measured character position;
      // line-timed ones can only stretch the whole line over its duration.
      const total=rows.reduce((n,r)=>n+r.length,0)+(rows.length-1);
      // Characters still to reveal, spent row by row. greedyWrap drops the
      // space it broke on, so each row consumes its length plus that space.
      let left = disp.chars!=null ? disp.chars : disp.progress*total;
      rows.forEach((row,ri)=>{
        const y = rowY(ri);
        const tw=ctx.measureText(row).width;
        const x0=W/2-tw/2;
        // Outline once, under both passes — stroking inside the clip too
        // would double its weight across the sung part of the line.
        outlineText(row, W/2, y, px);
        ctx.fillStyle=withAlpha(hi, 0.42*alpha);   // unsung
        ctx.fillText(row, W/2, y);

        let fillW=0;
        if(left>=row.length) fillW=tw;
        else if(left>0){
          const whole=Math.floor(left);
          const nextCh=row.slice(whole,whole+1);
          fillW=Math.min(tw, ctx.measureText(row.slice(0,whole)).width
               +(nextCh?ctx.measureText(nextCh).width*(left-whole):0));
        }
        if(fillW>0){
          ctx.save();
          ctx.beginPath();
          ctx.rect(x0, y-px*1.1, fillW, px*1.5);
          ctx.clip();
          ctx.fillStyle=withAlpha(hi, alpha);      // sung
          ctx.fillText(row, W/2, y);
          ctx.restore();
        }
        left-=row.length+1;
      });
    }else{
      rows.forEach((row,ri)=>{
        const y=rowY(ri);
        outlineText(row, W/2, y, px);
        ctx.fillStyle=withAlpha(hi, alpha);
        ctx.fillText(row, W/2, y);
      });
    }
  }

  // next line (ghosted) — shrinks to fit instead of cutting the line short
  if(disp.next){
    const next=wrapFit(ctx,lyricCase(disp.next),maxW,font.ghost,FAMILY,ghostPx,20*s,1);
    outlineText(next.rows[0], W/2, yNext, next.px);
    ctx.fillStyle='rgba(255,255,255,0.30)';
    ctx.fillText(next.rows[0], W/2, yNext);
  }
  ctx.restore();
}

/* ---------------- overlays ---------------- */

function drawCard(){
  const x=80, w=W-160, y=1600, h=230, r=32;
  ctx.save();
  ctx.fillStyle='rgba(12,14,20,0.74)';
  rr(ctx,x,y,w,h,r); ctx.fill();
  ctx.strokeStyle='rgba(255,255,255,0.10)';
  ctx.lineWidth=2;
  rr(ctx,x,y,w,h,r); ctx.stroke();

  const as=166, ax=x+32, ay=y+32;
  ctx.save();
  rr(ctx,ax,ay,as,as,22); ctx.clip();
  if(state.art){
    drawImageFramed(ctx,state.art,ax,ay,as,as,coverFrame());
  }else{
    ctx.fillStyle='#181B24'; ctx.fillRect(ax,ay,as,as);
    ctx.fillStyle=THEMES[state.theme].accents[1];
    ctx.beginPath(); ctx.arc(ax+as/2,ay+as/2,26,0,Math.PI*2); ctx.fill();
    ctx.fillStyle='#0B0D12';
    ctx.beginPath(); ctx.arc(ax+as/2,ay+as/2,7,0,Math.PI*2); ctx.fill();
  }
  ctx.restore();

  const tx=x+230, maxW=x+w-32-tx;
  ctx.textAlign='left'; ctx.textBaseline='alphabetic';
  ctx.fillStyle='#FFFFFF';
  ctx.font='700 46px "Space Grotesk", system-ui, sans-serif';
  ctx.fillText(ellip(ctx, state.hasTrack?state.title:'No track yet', maxW), tx, y+88);
  ctx.fillStyle='rgba(255,255,255,0.6)';
  ctx.font='500 32px "Space Grotesk", system-ui, sans-serif';
  ctx.fillText(ellip(ctx, state.hasTrack?state.artist:'Drop an MP3 or WAV', maxW), tx, y+136);

  const px=tx, pw=maxW, py=y+172, ph=10;
  const acc=THEMES[state.theme].accents;
  ctx.fillStyle='rgba(255,255,255,0.14)';
  rr(ctx,px,py,pw,ph,ph/2); ctx.fill();
  const frac=(audio.duration>0)?(audio.currentTime/audio.duration):0;
  if(frac>0){
    const g=ctx.createLinearGradient(px,0,px+pw,0);
    g.addColorStop(0,acc[0]); g.addColorStop(1,acc[1]);
    ctx.fillStyle=g;
    rr(ctx,px,py,Math.max(ph,pw*frac),ph,ph/2); ctx.fill();
    ctx.fillStyle='#fff';
    ctx.beginPath(); ctx.arc(px+pw*frac,py+ph/2,9,0,Math.PI*2); ctx.fill();
  }
  ctx.fillStyle='rgba(255,255,255,0.55)';
  ctx.font='500 26px "Space Grotesk", system-ui, sans-serif';
  ctx.fillText(fmtTime(audio.currentTime), px, py+42);
  ctx.textAlign='right';
  ctx.fillText(fmtTime(audio.duration), px+pw, py+42);
  ctx.restore();
}

function drawWatermark(){
  if(!state.wmText) return;
  const acc=THEMES[state.theme].accents;
  ctx.save();
  ctx.textAlign='left'; ctx.textBaseline='alphabetic';
  ctx.fillStyle=acc[1];
  ctx.beginPath(); ctx.arc(92,106,10,0,Math.PI*2); ctx.fill();
  ctx.fillStyle='rgba(255,255,255,0.9)';
  ctx.font='700 40px "Space Grotesk", system-ui, sans-serif';
  ctx.fillText(state.wmText, 116, 120);
  ctx.restore();
}

/* ---------------- frame loop ---------------- */

let lastGlow=-1;

// The still backgrounds bake their bottom fade in at prerender time. Video
// needs it drawn live, so the gradient is built once and reused rather than
// re-created sixty times a second for a thing that never changes.
let footerGrad=null;
function footerFade(){
  if(!footerGrad){
    footerGrad=ctx.createLinearGradient(0,H*0.6,0,H);
    footerGrad.addColorStop(0,'rgba(0,0,0,0)');
    footerGrad.addColorStop(1,'rgba(0,0,0,0.5)');
  }
  return footerGrad;
}

function frame(now){
  const theme=THEMES[state.theme];
  const fx = !state.safe; // effects allowed

  // lyrics display is computed first so layout can react to it
  const disp = getDisplay();
  const lyricsOn = !!(disp && (disp.active||disp.prev||disp.next));
  const L = layout(lyricsOn);
  const geo = state.mode==='bars'
    ? {cy:L.bars.cy}
    : {cy:L[state.mode].cy, r0:state.mode==='orbit'?L.orbit.r0+20:L.ring.base+10};

  const strength = detectBeat(now);
  if(strength>=0){
    if(state.particles && fx) spawnBurst(strength, geo);
    if(state.shake && fx && !reduceMotion) dyn.shakeAmp=Math.min(1,0.55+strength*0.6);
  }

  if(!audio.paused || !state.hasTrack) dyn.rotA += reduceMotion?0.0006:(0.0018+dyn.pulse*0.012);
  if(state.particles && fx) stepParticles(); else clearParticles();

  // screen shake offset (drawn area is expanded so edges never show)
  let dx=0, dy=0;
  if(dyn.shakeAmp>0.01){
    const shakePx=32*(state.shakeIntensity/50); // 50% slider = 2x original baseline
    dx=(Math.random()*2-1)*dyn.shakeAmp*shakePx;
    dy=(Math.random()*2-1)*dyn.shakeAmp*shakePx;
    dyn.shakeAmp*=0.86;
  }else{
    dyn.shakeAmp=0;
  }

  ctx.save();
  ctx.translate(dx,dy);

  // background (expanded past the edges to cover shake offsets)
  ctx.fillStyle=theme.bg;
  ctx.fillRect(-80,-80,W+160,H+160);
  const vidOn = videoReady();
  const bgActive = vidOn || (state.customBg && state.customBgCanvas) || (state.artBg && state.artBgCanvas);
  if(vidOn){
    // Framed against the overscan rect so screen shake can't expose an edge.
    // The still backgrounds bake this in when they prerender; a live video
    // has to be framed and faded every frame instead.
    drawImageFramed(ctx,video,-80,-80,W+160,H+160,vidFrame());
    ctx.fillStyle=footerFade();
    ctx.fillRect(-80,H*0.6,W+160,H*0.4+80);
  }else if(state.customBg && state.customBgCanvas){
    ctx.drawImage(state.customBgCanvas,-80,-80,W+160,H+160);
  }else if(state.artBg && state.artBgCanvas){
    ctx.drawImage(state.artBgCanvas,-80,-80,W+160,H+160);
  }
  if(bgActive){
    // slider sets a base dim level; each beat flash briefly punches through it
    const baseDark = (state.bgDarkness/100)*0.85;
    const dimAlpha = Math.min(1, Math.max(0, baseDark - dyn.flash*0.55));
    if(dimAlpha>0.01){
      ctx.fillStyle = `rgba(0,0,0,${dimAlpha})`;
      ctx.fillRect(-80,-80,W+160,H+160);
    }
  }

  // beat flash glow
  if(state.flash && dyn.flash>0.01){
    const g=ctx.createRadialGradient(W/2,geo.cy,0,W/2,geo.cy,1200);
    g.addColorStop(0,withAlpha(theme.accents[1],dyn.flash*0.22));
    g.addColorStop(1,'rgba(0,0,0,0)');
    ctx.fillStyle=g;
    ctx.fillRect(-80,-80,W+160,H+160);
  }

  // Switched off leaves background + lyrics + overlays — the plain lyric-video
  // look. Particles and flash keep their own toggles and still fire from where
  // the visual would have been.
  if(state.visualiser){
    if(state.mode==='bars') drawBars(L.bars);
    else if(state.mode==='orbit') drawOrbit(L.orbit);
    else drawRing(L.ring);
  }

  if(state.particles && fx) drawParticles(ctx);
  if(lyricsOn){
    ctx.save();
    ctx.translate(-dx,-dy); // cancel the screen-shake offset — lyrics stay put
    drawLyrics(disp);
    ctx.restore();
  }
  if(state.card) drawCard();
  if(state.wm) drawWatermark();

  ctx.restore();

  // page ambient glow synced to theme + beat (throttled; static faint in safe mode)
  const gl = state.safe ? 0.05 : 0.09+(state.flash?dyn.flash*0.22:0);
  if(Math.abs(gl-lastGlow)>0.02){
    lastGlow=gl;
    document.documentElement.style.setProperty('--glow', withAlpha(theme.accents[0],gl));
  }

  requestAnimationFrame(frame);
}

export function startRenderLoop(){
  requestAnimationFrame(frame);
}
