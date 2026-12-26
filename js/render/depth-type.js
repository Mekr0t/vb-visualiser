import {clamp,withAlpha,wrapReadable,inkReach,mixHex} from '../core/utils.js';
import {LYRIC_FONTS} from '../core/config.js';
import {W,G} from '../core/format.js';

const smooth=x=>x*x*(3-2*x);

// Adjacent enhanced LRC fragments without whitespace belong to one word.
// Preserve the singer's explicit syllable times instead of redistributing them.
export function timedWords(words){
  const out=[];
  let gap=true;
  for(const {text,time} of words){
    if(!text.trim()){gap=true;continue;}
    if(gap || /^\s/.test(text)) out.push({time,text:'',parts:[]});
    const word=out.at(-1);
    word.parts.push({time,offset:word.text.length});
    word.text+=text.trim();
    gap=/\s$/.test(text);
  }
  return out;
}

// A visual estimate only. Keep vowel clusters together, including Slovak
// diphthongs. Never write these subdivisions back to the lyric document.
function pulses(word,end){
  if(word.parts.length>1) return word.parts;
  const vowels=[...word.text.matchAll(/[aeiouyáäéíóôúýěůöü]+/giu)];
  const span=Math.min(1.6,end-word.time);
  if(vowels.length<2 || span<.12*vowels.length) return word.parts;
  return vowels.map((v,i)=>({
    time:word.time+span*i/vowels.length,
    offset:i?Math.max(vowels[i-1].index+vowels[i-1][0].length,v.index-1):0
  }));
}

export function depthCue(disp){
  if(!disp?.active || disp.plain || !disp.words?.length) return null;
  const words=timedWords(disp.words);
  const i=words.findLastIndex(w=>w.time<=disp.t);
  if(i<0) return null;
  const word=words[i], next=words[i+1];
  const end=next?.time??disp.lineEnd??word.time+1;
  const beats=pulses(word,end), j=beats.findLastIndex(b=>b.time<=disp.t);
  const start=beats[j].time;
  const duration=Math.max(.001,end-word.time);
  const age=disp.t-word.time;
  return {
    text:word.text, next:next?.text, line:words.length>1?disp.active:'',
    direction:i%2?-1:1,
    onset:beats[j].offset, limit:beats[j+1]?.offset??word.text.length,
    pulse:1-smooth(clamp((disp.t-start)/.19,0,1)),
    enter:clamp(1-age/Math.min(.19,duration*.38),0,1)**2,
    approach:clamp(1-(end-disp.t)/Math.min(.22,duration*.45),0,1)**2
  };
}

// A word follows an elliptical path in depth. Its back half is painted
// before the sculpture, its near half over it, with perspective from z.
export function depthPass(c,cue,back,opts){
  const {font,accent,scale,cy,dy,format,motion,card,outline,turn,shadow=14,room=Infinity}=opts;
  if(back && (!motion || !cue.next)) return;
  const text=format(back?cue.next:cue.text);
  const side=back?-cue.direction:cue.direction;
  const phase=back?cue.approach*.5:.5+.5*(1-(motion?cue.enter:0));
  const angle=phase*Math.PI;
  const z=-Math.cos(angle), arc=Math.sin(angle);
  const pulse=motion?cue.pulse:0;
  const perspective=930/(1080-150*z);
  const x=540+side*arc*155;
  const {k,maxW,rise,drop,line}=G.depth;
  const y=cy+(z<0?rise(cy):drop(cy,dy))*z;
  c.save();
  if(k!==1){ c.translate(W/2-540*k,cy-cy*k); c.scale(k,k); }
  c.translate(x,y);
  c.rotate(side*arc*.17+turn);
  c.scale(perspective*(1-.18*arc),perspective*(1+.045*pulse));
  c.textAlign='center';
  c.textBaseline='middle';
  c.lineJoin='round';
  const size=Math.min(302,228*scale);
  c.font=font.active+' '+size+'px '+font.stack;
  const px=size*Math.min(1,(maxW-120*arc)/Math.max(1,c.measureText(text).width));
  c.font=font.active+' '+px+'px '+font.stack;
  if(back){
    c.globalAlpha=.54+.38*cue.approach;
    c.lineWidth=Math.max(2,px*.016);
    c.strokeStyle=accent;
    c.strokeText(text,0,0);
    c.fillStyle=withAlpha(accent,.24+.6*cue.approach);
    c.fillText(text,0,0);
  }else{
    const depth=px*(.052+.035*pulse);
    c.lineWidth=px*outline*.0014;
    c.strokeStyle='rgba(4,5,14,.86)';
    if(outline) c.strokeText(text,0,depth);
    for(let k=6;k>0;k--){
      c.fillStyle=mixHex('#100c22',accent,1-k*.13);
      c.fillText(text,side*k*depth/16,k*depth/6);
    }
    const ink=c.createLinearGradient(0,-px*.45,0,px*.48);
    ink.addColorStop(0,'#ffffff');
    ink.addColorStop(.58,accent.toLowerCase()==='#ffffff' && motion?'#aab6cd':'#fcfbff');
    ink.addColorStop(1,mixHex('#ffffff',accent,.54));
    c.fillStyle=ink;
    c.fillText(text,0,0);
    if(motion){
      // Clip the whole shaped run, preserving kerning and combining marks.
      const left=-c.measureText(text).width/2;
      const edge=i=>left+c.measureText(text.slice(0,i)).width;
      const a=edge(cue.onset), b=edge(cue.limit);
      c.beginPath();
      c.rect(a,-px,b-a,2*px);
      c.clip();
      c.fillStyle=withAlpha(accent,.36+.56*pulse);
      c.fillText(text,0,0);
    }
  }
  c.restore();
  if(back || !cue.line) return;
  c.save();
  const body=LYRIC_FONTS.grotesk;
  const fit=wrapReadable(c,cue.line,G.text.maxW,body.active,body.stack,Math.min(62,50*scale),26,2,
    G.text.readable);
  c.textAlign='center';
  const reach=Math.max(...fit.rows.map(row=>inkReach(c,row)));
  if(reach>room) fit.px*=room/reach;
  c.font=body.active+' '+fit.px+'px '+body.stack;
  c.fillStyle='#fff';
  c.shadowColor='#000';
  c.shadowBlur=shadow;
  const baseline=line(dy,card,fit.px*(1.22*(fit.rows.length-1)+.28));
  fit.rows.forEach((row,i)=>c.fillText(row,W/2,baseline+i*fit.px*1.22));
  c.restore();
}
