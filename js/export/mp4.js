import {Muxer,StreamTarget} from '../vendor/mp4-muxer.js';
import {beginOffline} from './offline.js';
import {state} from '../core/state.js';
import {planarWorker,i420Frame} from './video-frame.js';
import {prepareDirector} from '../audio/director.js';
import {W,H} from '../core/format.js';

// What the file has to say about its sound: a few bytes, AudioSpecificConfig. Safari
// up to 27 hands them over wrapped in descriptors (WebKit bug 302253), and a file
// with those in it plays without sound. Each is a tag, a length in groups of seven
// bits, some fields, and then the next one.
function soundConfig(description){
  const bytes=ArrayBuffer.isView(description)
    ? new Uint8Array(description.buffer,description.byteOffset,description.byteLength) : new Uint8Array(description);
  const fields={3:3,4:13};
  let at=0;
  while(bytes[0]===3 && at<bytes.length){
    const tag=bytes[at++];
    let length=0, part;
    do{ part=bytes[at++]; length=length<<7 | part&127; }while(part&128);
    if(tag===5) return bytes.slice(at,at+length);
    if(!(tag in fields)) break;
    at+=fields[tag];
  }
  return bytes;
}

// The file as Blob parts, which a browser can keep outside the JS heap. The
// muxer writes mostly in order, then fills in the index it left room for at the
// front: a later write wins, and what was never written is zeros.
function blobFile(){
  const parts=[];       // {at,blob}, in order, never overlapping
  const end=part=>part.at+part.blob.size;
  return {
    write(data,at){
      const stop=at+data.byteLength;
      let i=parts.length;
      while(i && end(parts[i-1])>at) i--;
      let j=i;
      while(j<parts.length && parts[j].at<stop) j++;
      const first=parts[i], last=parts[j-1], added=[{at,blob:new Blob([data])}];
      if(j>i && first.at<at) added.unshift({at:first.at,blob:first.blob.slice(0,at-first.at)});
      if(j>i && end(last)>stop) added.push({at:stop,blob:last.blob.slice(stop-last.at)});
      parts.splice(i,j-i,...added);
    },
    blob(type){
      const all=[];
      let at=0;
      for(const part of parts){
        if(part.at>at) all.push(new Uint8Array(part.at-at));
        all.push(part.blob);
        at=end(part);
      }
      return new Blob(all,{type});
    }
  };
}

// Lets the page handle input and paint. Unlike setTimeout this is not slowed
// down in a hidden tab, and a song takes long enough for people to switch away.
const breathe=()=>new Promise(resolve=>{
  const {port1,port2}=new MessageChannel();
  port1.onmessage=()=>{port1.close(); resolve();};
  port2.postMessage(null);
});

// Also what recorder.js asks the browser about before offering an export.
export const videoConfig=(fps,width,height)=>({codec:fps===60?'avc1.64002A':'avc1.640028',width,height,
  bitrate:fps===60?12e6:8e6,framerate:fps,avc:{format:'avc'},latencyMode:'realtime'});
export const audioConfig=(sampleRate,numberOfChannels)=>
  ({codec:'mp4a.40.2',numberOfChannels,sampleRate,bitrate:160000});

// Feed the muxer in small interleaved batches. All timestamps start at
// the excerpt's first frame, even when the visual needs a history pre-roll.
// The video has the format the stage has when this is called: the project's, or
// the one withFormat() in render.js lends it. That must not change until it ends.
export async function makeMP4({from,to},fps,signal,progress){
  if(!globalThis.VideoEncoder || !globalThis.AudioEncoder)
    throw Error('This browser needs WebCodecs and a secure context for MP4.');
  const width=W, height=H;
  const video=videoConfig(fps,width,height);
  if(!(await VideoEncoder.isConfigSupported(video)).supported)
    throw Error('H.264 unavailable at this frame rate.');
  if(state.director) await prepareDirector(state.audioFile);
  signal.throwIfAborted();
  const take=await beginOffline({from,fps,warmup:state.mode==='wave'?9:1,signal});
  let ve,ae,worker,failure,wake;
  try{
    const source=take.audioBuffer;
    const rate=source.sampleRate, channels=Math.min(2,source.numberOfChannels);
    const audio=audioConfig(rate,channels);
    if(!(await AudioEncoder.isConfigSupported(audio)).supported)
      throw Error('AAC encoding unavailable.');
    const error=e=>{failure=e; wake?.();};
    const output=add=>(chunk,meta)=>{try{add(chunk,meta);}catch(e){error(e);}};
    const cv=document.getElementById('cv');
    const start=Math.round(from*rate), count=Math.min(source.length,Math.round(to*rate))-start;
    if(count<=0) throw Error('Empty export range.');
    const total=Math.ceil(count*fps/rate);
    // Room for the index is reserved ahead of the media, so it needs the most
    // chunks there can be. AAC packs 1024 samples each, plus priming and padding.
    const file=blobFile();
    const mux=new Muxer({target:new StreamTarget({onData:(data,at)=>file.write(data,at)}),
      fastStart:{expectedVideoChunks:total,expectedAudioChunks:Math.ceil(count/1024)+64},
      firstTimestampBehavior:'offset',
      video:{codec:'avc',width,height},
      audio:{codec:'aac',sampleRate:rate,numberOfChannels:channels}});
    ve=new VideoEncoder({error,output:output(mux.addVideoChunk.bind(mux))});
    ae=new AudioEncoder({error,output:output((chunk,meta)=>{
      const config=meta?.decoderConfig;
      mux.addAudioChunk(chunk,config?.description
        ? {...meta,decoderConfig:{...config,description:soundConfig(config.description)}} : meta);
    })});
    ve.configure(video);
    ae.configure(audio);
    const stamp=i=>Math.round(i*1e6/fps);
    worker=planarWorker(signal);
    // The frame before the one being drawn, still converting in the worker.
    let converting=null;
    const encodeVideo=async(i,planes)=>{
      const frame=i420Frame(await planes,width,height,stamp(i),stamp(i+1)-stamp(i));
      try{
        signal.throwIfAborted();
        ve.encode(frame,{keyFrame:i%(2*fps)===0});
      }finally{frame.close();}
    };
    // Waits for an encoder to take work off its queue, or for it to fail or the
    // export to stop. The timer is only for an encoder that does neither.
    const drained=encoder=>new Promise((resolve,reject)=>{
      const done=()=>{
        clearTimeout(timer);
        encoder.removeEventListener('dequeue',done);
        signal.removeEventListener('abort',done);
        resolve();
      };
      const timer=setTimeout(()=>{reject(Error('Encoder stalled.')); done();},30000);
      encoder.addEventListener('dequeue',done);
      signal.addEventListener('abort',done);
      wake=done;
    });
    let sent=0;
    for(let i=-take.warmFrames;i<total;i++){
      if(i%4===0){
        progress(Math.max(0,i)/total);
        await breathe();
      }
      signal.throwIfAborted();
      if(failure) throw failure;
      await take.frame(i);
      if(i<0) continue;
      const planes=worker.planes(cv);
      if(converting) await encodeVideo(i-1,converting);
      converting=planes;
      const end=Math.min(count,Math.round((i+1)*rate/fps));
      const n=end-sent, data=new Float32Array(channels*n);
      for(let ch=0;ch<channels;ch++)
        source.copyFromChannel(data.subarray(ch*n,(ch+1)*n),ch,start+sent);
      const packet=new AudioData({format:'f32-planar',timestamp:Math.round(sent*1e6/rate),
        sampleRate:rate,numberOfChannels:channels,numberOfFrames:n,data});
      try{ae.encode(packet);}finally{packet.close();}
      sent=end;
      for(;;){
        signal.throwIfAborted();
        if(failure) throw failure;
        const full=ve.encodeQueueSize>5 ? ve : ae.encodeQueueSize>12 ? ae : null;
        if(!full) break;
        await drained(full);
      }
    }
    await encodeVideo(total-1,converting);
    let timer;
    try{
      await Promise.race([
        Promise.all([ve.flush(),ae.flush()]),
        new Promise((_,reject)=>{
          timer=setTimeout(()=>reject(Error('Encoder flush timed out.')),30000);
          signal.addEventListener('abort',()=>reject(signal.reason),{once:true});
        })
      ]);
    }finally{clearTimeout(timer);}
    signal.throwIfAborted();
    if(failure) throw failure;
    mux.finalize();
    return file.blob('video/mp4');
  }finally{
    worker?.close();
    if(ve && ve.state!=='closed') ve.close();
    if(ae && ae.state!=='closed') ae.close();
    take.end();
  }
}
