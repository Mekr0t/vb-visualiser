/*
  The small picture of a project: one frame of its own look, drawn by the same
  renderer as the video. The open project is drawn from what is loaded, any
  other from its stored record, without touching the open one.
*/
import {state} from '../core/state.js';
import {audio} from '../audio/audio.js';
import {THEMES,LYRIC_FONTS} from '../core/config.js';
import {lyr,splitWords,sweepChars} from '../lyrics/lyrics.js';
import {activeCut,cutStyle,trackCuts} from '../edit/looks.js';
import {readEntry} from './project-file.js';
import {buildArtBg,buildCustomBg} from '../render/assets.js';
import {extractPalette,imageTheme} from '../render/palette.js';
import {renderScene,draftStyle} from '../render/preview.js';
import {photoOnly} from '../render/photo-cuts.js';
import {fontsFor} from '../ui/hover.js';
import {fitCanvas} from '../core/format.js';

const AT=.4;       // how far into the song the scene is taken from
// How the two pictures are cropped and composed around.
const FRAMING=[...['bg','cover'].flatMap(p=>['Fit','Zoom','X','Y'].map(k=>p+k)),
  'focus','focusSize','textVertical','textWide','shadeVertical','shadeWide'];

// A line to show, partly sung, or null without lyrics.
function lyricPose(lines){
  const texts=(lines??[]).map(l=>l.text.trim()).filter(Boolean);
  if(!texts.length) return null;
  const i=Math.max(0,texts.findIndex(text=>{
    const n=text.split(/\s+/).length;
    return n>=2 && n<=6 && text.length<=36;
  }));
  const words=splitWords(texts[i]).map((word,k)=>({...word,time:k*.4}));
  const end=words.length*.4;
  return {prev:texts[i-1]??'',active:texts[i],next:texts[i+1]??'',words,t:end,lineStart:0,
    lineEnd:end+1,progress:.65,chars:sweepChars({words},end*.65,end),plain:false,animP:1};
}

function fontsReady(style,disp){
  const face=LYRIC_FONTS[style.lyrFont]??LYRIC_FONTS.grotesk;
  const text=disp?disp.prev+disp.active+disp.next:'';
  return Promise.all([fontsFor(style),text && document.fonts
    .load(`${face.active} 54px ${face.stack}`,text+text.toUpperCase()).catch(()=>{})]);
}

const file=f=>f?[f.name,f.size,f.lastModified]:null;

/* The open project. `key` changes when the picture would. */
export function currentLook(){
  const song={at:audio.duration*AT,length:audio.duration};
  const style=draftStyle({base:{style:{}},cuts:trackCuts(state.audioFile)},song.at);
  const disp=state.lyrics?lyricPose(lyr.lines):null;
  const {art,format}=state;
  const key=JSON.stringify([format,style,disp&&[disp.prev,disp.active,disp.next],
    state.title,state.artist,state.wmText,state.wm,state.artBg,state.bgDarkness,state.safe,
    state.customBg && file(state.customBgImage?.sourceFile),
    art && (file(art.sourceFile)??[art.width,art.height]),
    (state.customBg||art) && FRAMING.map(k=>state[k]),
    style.theme==='auto' && THEMES.auto.accents,
    style.theme==='image' && [THEMES.image.bg,THEMES.image.accents],...(photoOnly()?['image']:[])]);
  return {key,format,ready:()=>fontsReady(style,disp),
    draw:canvas=>renderScene(canvas,style,{format,disp,song})};
}

async function image(blob){
  const img=new Image(), url=URL.createObjectURL(blob);
  img.src=url;
  try{ await img.decode(); return img; }
  catch{ return null; }
  finally{ URL.revokeObjectURL(url); }
}

/* A stored project: `raw` is its current entry, `media(kind)` gives a file of
   it. Tag art isn't stored on its own, so only an uploaded cover shows. Null if
   the entry is newer than this app or damaged. */
export async function storedLook(raw,media){
  let data;
  try{ data=readEntry(raw); }catch{ return null; }
  const patch={...data.prefs};
  for(const [key,value] of Object.entries(data.options))
    if(Object.hasOwn(state,key) && typeof value===typeof state[key]) patch[key]=value;
  const cut=activeCut(data.cuts,data.duration*AT);
  if(cut) for(const [key,value] of Object.entries(cutStyle(cut)))
    if(patch.lyrAnim!=='depth' || !key.startsWith('lyr')) patch[key]=value;
  const disp=patch.lyrics===false?null:lyricPose(data.lyrics.lines);
  const load=async(kind,wanted)=>{
    const blob=wanted && data.files[kind] && await media(kind);
    return blob?image(blob):null;
  };
  const [cover,background]=await Promise.all([load('cover',patch.useCustomArt),load('background',patch.customBg)]);
  await fontsReady(patch,disp);

  // Synchronous from here: the renderer reads these from state and THEMES.
  const {format}=patch;
  return {format,draw(canvas){
    // The clip of the open project says nothing about this one.
    const videoShown=!!data.files.video;
    const keys=['art','artBgCanvas','customBgImage','customBgCanvas',...FRAMING];
    const kept=Object.fromEntries(keys.map(k=>[k,state[k]]));
    const auto={...THEMES.auto}, fromPhoto={...THEMES.image};
    try{
      for(const k of FRAMING) if(k in patch) state[k]=patch[k];
      state.art=cover;
      state.artBgCanvas=state.customBgCanvas=null;
      if(cover) buildArtBg(cover);
      if(background) buildCustomBg(background);
      Object.assign(THEMES.auto,(cover && extractPalette(cover)) || THEMES.studio,{label:auto.label});
      Object.assign(THEMES.image,imageTheme(background,data.options.imagePalette));
      return renderScene(canvas,{...patch,videoShown,hasTrack:true,art:cover,artBgCanvas:state.artBgCanvas,
        customBgCanvas:state.customBgCanvas},{format,disp,song:{at:data.duration*AT,length:data.duration}});
    }finally{
      Object.assign(state,kept);
      Object.assign(THEMES.auto,auto);
      Object.assign(THEMES.image,fromPhoto);
    }
  }};
}

// A small WebP, or JPEG where the browser can't make one. Null if it can't
// draw right now.
export async function picture(look){
  const canvas=document.createElement('canvas');
  fitCanvas(canvas,look.format,270);
  if(!look.draw(canvas)) return null;
  const encode=type=>new Promise(resolve=>canvas.toBlob(resolve,type,.82));
  const webp=await encode('image/webp');
  return webp?.type==='image/webp'?webp:encode('image/jpeg');
}
