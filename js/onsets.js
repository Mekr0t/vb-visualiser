/*
  Vocal onset detection, used to pull estimated word timings onto the places
  the singer actually starts syllables.

  Syllable-weighted estimates assume a steady rate inside each line, so they
  drift on exactly the parts that matter: a held note, a run of fast words, a
  tempo change mid-line. Onsets don't care about rate — each word snaps to what
  the audio is doing near it, independently.

  Cheap on purpose:
  - render through OfflineAudioContext at 11 kHz, not the track's rate. A 4 kHz
    lowpass sits well under that Nyquist, and it quarters everything downstream.
  - band-limit with two biquads rather than an FFT per frame. The browser's
    audio graph does that work natively; all we do afterwards is RMS in a loop.
  - detect onsets as positive change in that envelope against a local mean,
    which is the classic energy-based detector and plenty for placing words
    inside a window that's already only a few seconds wide.
*/

const RATE = 11025;     // analysis sample rate
const HOP  = 0.010;     // 10 ms between envelope frames
const WIN  = 0.040;     // 40 ms RMS window
const MIN_GAP_FRAMES = 8;   // 80 ms — syllables don't arrive faster than this

let cache = { file:null, data:null };

export function clearOnsetCache(){ cache = {file:null, data:null}; }

// Band-limited RMS envelope of the whole track, one value per HOP.
async function envelope(arrayBuffer){
  const probe = new (window.AudioContext||window.webkitAudioContext)();
  let decoded;
  try{
    decoded = await probe.decodeAudioData(arrayBuffer.slice(0));
  }finally{
    probe.close();
  }

  const frames = Math.max(1, Math.ceil(decoded.duration*RATE));
  const off = new OfflineAudioContext(1, frames, RATE);
  const src = off.createBufferSource();
  src.buffer = decoded;

  // Drop the low end (kick, bass) and the top (hats, cymbals) so the envelope
  // is mostly voice. Crude, but the alternative is source separation.
  const hp = off.createBiquadFilter();
  hp.type='highpass'; hp.frequency.value=300; hp.Q.value=0.7;
  const lp = off.createBiquadFilter();
  lp.type='lowpass';  lp.frequency.value=4000; lp.Q.value=0.7;

  src.connect(hp); hp.connect(lp); lp.connect(off.destination);
  src.start();
  const rendered = await off.startRendering();

  const d = rendered.getChannelData(0);
  const hop = Math.round(HOP*RATE), win = Math.round(WIN*RATE);
  const n = Math.max(0, Math.floor((d.length-win)/hop));
  const env = new Float32Array(n);
  for(let i=0;i<n;i++){
    let s=0; const o=i*hop;
    for(let j=0;j<win;j++){ const v=d[o+j]; s+=v*v; }
    env[i]=Math.sqrt(s/win);
  }
  return env;
}

// Peaks in the positive difference of the envelope that clear a local mean.
function detectOnsets(env){
  const n=env.length;
  const flux=new Float32Array(n);
  for(let i=1;i<n;i++){ const d=env[i]-env[i-1]; flux[i]=d>0?d:0; }

  // A purely local threshold fires constantly in quiet passages, where the
  // surrounding mean is near zero and any ripple clears it. So peaks must also
  // stand up against the track as a whole — but that reference has to come
  // from the flux *distribution*, not from the mean of the active frames:
  // on a sparse vocal the onsets are nearly all of the activity, so an
  // activity-based mean scales with them and suppresses the very peaks it's
  // meant to admit. A fraction of a high percentile is scale-invariant and
  // behaves the same on a sparse a cappella and a dense mix.
  const sorted=Float32Array.from(flux).sort();
  const pct=q=>sorted[Math.min(sorted.length-1, Math.floor(q*sorted.length))];
  const floor=pct(0.98)*0.12;

  const W=20;                    // ±200 ms for the adaptive threshold
  const LOOKBACK=14;             // 140 ms of history for the dip test
  const AHEAD=8;                 // 80 ms to find the peak this onset leads into
  const times=[], strength=[];
  let last=-1e9;
  for(let i=1;i<n-1;i++){
    if(flux[i]<flux[i-1] || flux[i]<flux[i+1]) continue;   // local peak only
    if(flux[i]<floor) continue;

    // A fresh articulation is preceded by a drop in energy — a consonant, a
    // breath, a gap. A bump riding on a vowel that never stopped is melisma:
    // "wo-o-o-ow" makes one onset per inflection, and since each word takes
    // exactly one onset, those extras get eaten by the following words and the
    // line races to its end. Requiring a real dip first drops them.
    let peak=env[i];
    for(let k=i;k<Math.min(n,i+AHEAD);k++) if(env[k]>peak) peak=env[k];
    let dip=Infinity;
    for(let k=Math.max(0,i-LOOKBACK);k<=i;k++) if(env[k]<dip) dip=env[k];
    if(dip > peak*0.6) continue;
    let sum=0,cnt=0;
    for(let k=Math.max(0,i-W);k<Math.min(n,i+W);k++){ sum+=flux[k]; cnt++; }
    const mean=sum/(cnt||1);
    if(flux[i] > mean*1.6 && i-last >= MIN_GAP_FRAMES){
      last=i;
      times.push(i*HOP);
      strength.push(flux[i]/Math.max(mean,floor*0.4));
    }
  }
  return { times:Float64Array.from(times), strength:Float64Array.from(strength) };
}

// Onsets for `file`, cached per file so re-running costs nothing.
export async function getOnsets(file){
  if(!file) return null;
  if(cache.file===file && cache.data) return cache.data;
  const buf = await file.arrayBuffer();
  const env = await envelope(buf);
  const data = detectOnsets(env);
  cache = { file, data };
  return data;
}
