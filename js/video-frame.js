// Give the encoder native planar input. Some Windows Chromium builds crash
// converting RGB VideoFrames to YUV even when the codec probe succeeds.
export function planarFrame(canvas,timestamp,duration){
  const {width:w,height:h}=canvas;
  const rgba=canvas.getContext('2d').getImageData(0,0,w,h).data;
  const size=w*h, planes=new Uint8Array(size*3/2);
  let u=size, v=size+size/4;
  // BT.601 limited range. Average chroma over each 2x2 pixel block.
  for(let y=0;y<h;y+=2) for(let x=0;x<w;x+=2){
    let r=0,g=0,b=0;
    for(let row=0;row<2;row++){
      const start=(y+row)*w+x;
      for(let j=start;j<start+2;j++){
        const k=j*4, R=rgba[k], G=rgba[k+1], B=rgba[k+2];
        planes[j]=16+((66*R+129*G+25*B+128)>>8);
        r+=R; g+=G; b+=B;
      }
    }
    planes[u++]=128+((-38*r-74*g+112*b+512)>>10);
    planes[v++]=128+((112*r-94*g-18*b+512)>>10);
  }
  return new VideoFrame(planes,{format:'I420',codedWidth:w,codedHeight:h,timestamp,duration,
    colorSpace:{matrix:'smpte170m',fullRange:false},transfer:[planes.buffer]});
}
