import {Muxer,ArrayBufferTarget} from './vendor/mp4-muxer.js';
import {beginOffline} from './offline.js';
import {state} from './state.js';
import {planarFrame} from './video-frame.js';
import {prepareDirector} from './director.js';
import {W,H} from './format.js';

// Feed the muxer in small interleaved batches. All timestamps start at
// the excerpt's first frame, even when the visual needs a history pre-roll.
// The video has the format the stage has when this is called: the project's, or
// the one withFormat() in render.js lends it. That must not change until it ends.
export async function makeMP4({from,to},fps,signal,progress){
  if(!globalThis.VideoEncoder || !globalThis.AudioEncoder)
    throw Error('This browser needs WebCodecs and a secure context for MP4.');
  const width=W, height=H;
  const video={codec:fps===60?'avc1.64002A':'avc1.640028',width,height,
    bitrate:fps===60?12e6:8e6,framerate:fps,avc:{format:'avc'},latencyMode:'realtime'};
  if(!(await VideoEncoder.isConfigSupported(video)).supported)
    throw Error('H.264 unavailable at this frame rate.');
  if(state.director) await prepareDirector(state.audioFile);
  signal.throwIfAborted();
  const take=await beginOffline({from,fps,warmup:state.mode==='wave'?9:1});
  let ve,ae,failure;
  try{
    const source=take.audioBuffer;
    const rate=source.sampleRate, channels=Math.min(2,source.numberOfChannels);
    const audio={codec:'mp4a.40.2',numberOfChannels:channels,sampleRate:rate,bitrate:160000};
    if(!(await AudioEncoder.isConfigSupported(audio)).supported)
      throw Error('AAC encoding unavailable.');
    const target=new ArrayBufferTarget();
    const mux=new Muxer({target,fastStart:'in-memory',firstTimestampBehavior:'offset',
      video:{codec:'avc',width,height},
      audio:{codec:'aac',sampleRate:rate,numberOfChannels:channels}});
    const error=e=>{failure=e;};
    const output=add=>(chunk,meta)=>{try{add(chunk,meta);}catch(e){error(e);}};
    ve=new VideoEncoder({error,output:output(mux.addVideoChunk.bind(mux))});
    ae=new AudioEncoder({error,output:output(mux.addAudioChunk.bind(mux))});
    ve.configure(video);
    ae.configure(audio);
    const cv=document.getElementById('cv');
    const start=Math.round(from*rate), count=Math.min(source.length,Math.round(to*rate))-start;
    if(count<=0) throw Error('Empty export range.');
    const total=Math.ceil(count*fps/rate);
    const stamp=i=>Math.round(i*1e6/fps);
    let sent=0;
    for(let i=-take.warmFrames;i<total;i++){
      if(i%4===0){
        progress(Math.max(0,i)/total);
        await new Promise(resolve=>setTimeout(resolve,0));
      }
      signal.throwIfAborted();
      if(failure) throw failure;
      await take.frame(i);
      if(i<0) continue;
      const frame=planarFrame(cv,stamp(i),stamp(i+1)-stamp(i));
      try{ve.encode(frame,{keyFrame:i%(2*fps)===0});}finally{frame.close();}
      const end=Math.min(count,Math.round((i+1)*rate/fps));
      const n=end-sent, data=new Float32Array(channels*n);
      for(let ch=0;ch<channels;ch++)
        source.copyFromChannel(data.subarray(ch*n,(ch+1)*n),ch,start+sent);
      const packet=new AudioData({format:'f32-planar',timestamp:Math.round(sent*1e6/rate),
        sampleRate:rate,numberOfChannels:channels,numberOfFrames:n,data});
      try{ae.encode(packet);}finally{packet.close();}
      sent=end;
      const deadline=performance.now()+30000;
      while(ve.encodeQueueSize>5 || ae.encodeQueueSize>12){
        signal.throwIfAborted();
        if(failure) throw failure;
        if(performance.now()>deadline) throw Error('Encoder stalled.');
        await new Promise(resolve=>setTimeout(resolve,5));
      }
    }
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
    return new Blob([target.buffer],{type:'video/mp4'});
  }finally{
    if(ve && ve.state!=='closed') ve.close();
    if(ae && ae.state!=='closed') ae.close();
    take.end();
  }
}
