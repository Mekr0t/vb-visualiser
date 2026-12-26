// Give the encoder native planar input. Some Windows Chromium builds crash
// converting RGB VideoFrames to YUV even when the codec probe succeeds.
export function planarFrame(canvas,timestamp,duration){
  const {width:w,height:h}=canvas;
  return i420Frame(toI420(pixels(canvas),w,h),w,h,timestamp,duration);
}

const pixels=canvas=>canvas.getContext('2d').getImageData(0,0,canvas.width,canvas.height).data;

export function i420Frame(planes,w,h,timestamp,duration){
  return new VideoFrame(planes,{format:'I420',codedWidth:w,codedHeight:h,timestamp,duration,
    colorSpace:{matrix:'smpte170m',fullRange:false},transfer:[planes.buffer]});
}

// BT.601 limited range. Average chroma over each 2x2 pixel block. A block is
// read as four whole pixels (RGBA, little-endian) and written out without an
// inner loop: this runs for every frame and is much of what an export costs.
function toI420(rgba,w,h){
  const px=new Uint32Array(rgba.buffer), size=w*h, planes=new Uint8Array(size*3/2);
  let u=size, v=size+size/4;
  for(let y=0;y<h;y+=2) for(let j=y*w, end=j+w; j<end; j+=2){
    const p=px[j], q=px[j+1], s=px[j+w], t=px[j+w+1];
    const pr=p&255, pg=p>>>8&255, pb=p>>>16&255, qr=q&255, qg=q>>>8&255, qb=q>>>16&255;
    const sr=s&255, sg=s>>>8&255, sb=s>>>16&255, tr=t&255, tg=t>>>8&255, tb=t>>>16&255;
    planes[j]=16+((66*pr+129*pg+25*pb+128)>>8);
    planes[j+1]=16+((66*qr+129*qg+25*qb+128)>>8);
    planes[j+w]=16+((66*sr+129*sg+25*sb+128)>>8);
    planes[j+w+1]=16+((66*tr+129*tg+25*tb+128)>>8);
    const r=pr+qr+sr+tr, g=pg+qg+sg+tg, b=pb+qb+sb+tb;
    planes[u++]=128+((-38*r-74*g+112*b+512)>>10);
    planes[v++]=128+((112*r-94*g-18*b+512)>>10);
  }
  return planes;
}

/* The same conversion in a worker, so that the next frame can be drawn while
   this one converts. planes(canvas) reads the canvas before it returns and
   resolves to what i420Frame() takes; answers come in the order asked. close()
   must be called; an abort of `signal` rejects whatever is still waiting. */
export function planarWorker(signal){
  const worker=new Worker(import.meta.url,{type:'module'}), waiting=[];
  let dead;           // why nothing more will be answered
  const fail=reason=>{dead=reason; for(const {reject} of waiting.splice(0)) reject(reason);};
  const abort=()=>fail(signal.reason);
  signal.addEventListener('abort',abort);
  worker.onmessage=({data})=>waiting.shift()?.resolve(data);
  worker.onerror=()=>fail(Error('Frame conversion failed.'));
  return {
    planes(canvas){
      const rgba=pixels(canvas), {width:w,height:h}=canvas;
      const answer=new Promise((resolve,reject)=>dead ? reject(dead) : waiting.push({resolve,reject}));
      answer.catch(()=>{});       // nobody awaits it when the export stops first
      worker.postMessage({rgba,w,h},[rgba.buffer]);
      return answer;
    },
    close(){ signal.removeEventListener('abort',abort); worker.terminate(); }
  };
}

if(globalThis.WorkerGlobalScope && globalThis instanceof WorkerGlobalScope)
  onmessage=({data:{rgba,w,h}})=>{
    const planes=toI420(rgba,w,h);
    postMessage(planes,[planes.buffer]);
  };
