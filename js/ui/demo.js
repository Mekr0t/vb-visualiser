import { $ } from '../core/utils.js';
import { audio, loadFile, setStatus } from '../audio/audio.js';
import { ingestLyricsText } from '../lyrics/lyrics.js';

/*
  Showcase mode: a fixed track and fixed lyrics, so a visitor can walk in and
  play with the visuals without having to bring their own MP3.

  This is a guardrail, not a boundary. It hides the controls that would load
  different content; anyone with devtools can put them back, and the source is
  public regardless. The point is that a visitor can't leave the demo in a
  broken state, not that anything is protected.

  Enabled by hostname, so a deploy is a demo and a local checkout isn't — one
  codebase, no branch to drift out of sync with main. `?demo=1` forces it on
  for local testing and `?demo=0` forces it off on a deployed build, which is
  the escape hatch for checking a fix against the real thing.
*/
const DEMO_HOSTS = /(\.github\.io|\.vercel\.app|\.pages\.dev)$/i;

function isWanted(){
  const q = new URLSearchParams(location.search);
  if(q.get('demo') === '0') return false;
  return q.has('demo') || DEMO_HOSTS.test(location.hostname);
}

export const DEMO = {
  enabled : isWanted(),
  audio   : 'demo/track.wav',
  lrc     : 'demo/track.lrc',
  // The filename carries the metadata: loadFile already parses
  // "Artist - Title.ext" as its fallback, so naming it properly is the wiring.
  fileName: 'Placeholder Machine - Demo Loop.wav'
};

/* Content the demo won't let you replace. Backgrounds and cover art are
   deliberately NOT on this list — they're visual, and dropping your own
   artwork behind the demo track is part of what there is to try. */
export function demoBlocks(kind){
  return DEMO.enabled && (kind === 'audio' || kind === 'lyrics');
}

export function demoRefuse(kind){
  setStatus(kind === 'audio'
    ? 'This demo is fixed to one track — the visuals are yours to change'
    : 'This demo comes with its own lyrics — the visuals are yours to change', true);
}

// The controls that load or rewrite content. The Track section goes entirely;
// in Lyrics only the *sources* go, because the animation picker, the offset and
// the estimator are visualisation, which is the whole point of the demo.
const HIDE = ['sec-track',
              'lyrFetchBtn','lyrEditBtn','lrcFileBtn','lrcPasteBtn','lrcPasteArea','lrcApplyBtn'];

function lockUI(){
  for(const id of HIDE){ const el = $(id); if(el) el.hidden = true; }
  // Say why the controls are missing, rather than leaving a visitor to wonder.
  const note = document.createElement('div');
  note.className = 'demo-note';
  note.innerHTML = '<strong>Demo</strong> · Music and lyrics are fixed. Try a style below.';
  const head = document.querySelector('#console > div:first-child');
  if(head) head.after(note);
}

export async function sampleTrack(){
  const lyrics=DEMO.enabled?DEMO.lrc:'demo/sample.lrc';
  const name=DEMO.enabled?DEMO.fileName:'VB Studio - City of Glass.wav';
  const [aRes,lRes]=await Promise.all([fetch(DEMO.audio),fetch(lyrics).catch(()=>null)]);
  if(!aRes.ok) throw new Error('track '+aRes.status);
  const blob=await aRes.blob();
  const type=blob.type||aRes.headers.get('content-type')||'audio/mpeg';
  return {file:new File([blob],name,{type}),text:lRes?.ok?await lRes.text():''};
}

export async function initDemo(){
  if(!DEMO.enabled) return;
  lockUI();
  try{
    const {file,text}=await sampleTrack();
    // autoplay:false — a page that loads its own track would otherwise trip the
    // autoplay policy on boot and greet every visitor with a warning.
    loadFile(file,{autoplay:false});
    setStatus('Demo track loaded — press play');
    audio.addEventListener('play',()=>setStatus(''),{once:true});
    if(text) ingestLyricsText(text, 'the demo track');
  }catch(err){
    setStatus(`Couldn't load the demo track (${err.message})`, true);
  }
}
