"""The offline MP4 export, run with python -m unittest tests.test_export."""
import base64
import unittest

from .test_browser import load_sample, studio

FPS = 60

# Exports `secs` seconds. `cancel` aborts once the progress bar has moved.
EXPORT = """async([format,secs,cancel])=>{
  const {makeMP4}=await import('./js/export/mp4.js'), {withFormat}=await import('./js/render/render.js');
  const stop=new AbortController();
  try{
    const blob=await withFormat(format,()=>makeMP4({from:5,to:5+secs},60,stop.signal,
      v=>{ if(cancel && v>0) stop.abort(); }));
    window.exported=blob;
    const url=await new Promise(r=>{const f=new FileReader(); f.onload=()=>r(f.result); f.readAsDataURL(blob);});
    return {type:blob.type, data:url.slice(url.indexOf(',')+1)};
  }catch(error){ return {error:error.name+': '+error.message}; }
}"""

# What the page's own player makes of the file, up to its last frame.
PLAY = """async()=>{
  const video=document.createElement('video'), url=URL.createObjectURL(window.exported);
  const next=name=>new Promise((resolve,reject)=>{
    video.addEventListener(name,resolve,{once:true});
    video.addEventListener('error',()=>reject(Error(video.error?.message||'decode error')),{once:true});
  });
  video.muted=true; video.preload='auto';
  const loaded=next('loadeddata');
  video.src=url;
  await loaded;
  const sought=next('seeked');
  video.currentTime=video.duration-.01;
  await sought;
  const result={width:video.videoWidth, height:video.videoHeight, duration:video.duration,
    at:video.currentTime, ready:video.readyState};
  URL.revokeObjectURL(url);
  return result;
}"""

# An AudioEncoder that describes its sound as Safari 26 does: the two bytes a file
# needs are there, wrapped in a whole ES descriptor (WebKit bug 302253).
SAFARI = """()=>{
  const Native=AudioEncoder;
  window.AudioEncoder=class extends Native{
    constructor({output,error}){
      super({error,output:(chunk,meta)=>{
        const config=meta?.decoderConfig;
        if(!config) return output(chunk,meta);
        const plain=[...new Uint8Array(config.description)];
        window.described=[...(window.described??[]),plain];
        output(chunk,{...meta,decoderConfig:{...config,description:new Uint8Array([
          3,128,128,128,32+plain.length,0,0,0, 4,128,128,128,18+plain.length,64,20,0,24,0,0,0,0,0,0,0,0,0,
          5,128,128,128,plain.length,...plain, 6,128,128,128,1,2]).buffer}});
      }});
    }
  };
}"""

# How loud the finished file is, decoded by the browser. Zero is silence.
LOUDNESS = """async()=>{
  const context=new OfflineAudioContext(2,48000,48000);
  const sound=await context.decodeAudioData(await window.exported.arrayBuffer());
  const data=sound.getChannelData(0);
  return {channels:sound.numberOfChannels, seconds:sound.duration, peak:data.reduce((m,v)=>Math.max(m,Math.abs(v)),0)};
}"""

# planarFrame() and the worker against the plain conversion, on noise.
PLANES = """async()=>{
  const {planarFrame,planarWorker,i420Frame}=await import('./js/export/video-frame.js');
  const w=322, h=182, canvas=Object.assign(document.createElement('canvas'),{width:w,height:h});
  const context=canvas.getContext('2d'), image=context.createImageData(w,h);
  let seed=1;
  for(let i=0;i<image.data.length;i++){
    seed=(seed*48271)%2147483647;
    image.data[i]=i%4===3 ? 255 : seed&255;
  }
  image.data.set([0,0,0,255, 255,255,255,255, 255,0,0,255, 0,0,255,255]);
  context.putImageData(image,0,0);
  const rgba=context.getImageData(0,0,w,h).data, size=w*h, plain=new Uint8Array(size*3/2);
  for(let i=0;i<size;i++)
    plain[i]=16+((66*rgba[i*4]+129*rgba[i*4+1]+25*rgba[i*4+2]+128)>>8);
  for(let y=0,c=0;y<h;y+=2) for(let x=0;x<w;x+=2,c++){
    const sum=[0,1,2].map(k=>[0,1,w,w+1].reduce((n,d)=>n+rgba[(y*w+x+d)*4+k],0));
    const [r,g,b]=sum;
    plain[size+c]=128+((-38*r-74*g+112*b+512)>>10);
    plain[size+size/4+c]=128+((112*r-94*g-18*b+512)>>10);
  }
  const worker=planarWorker(new AbortController().signal);
  const frames=[planarFrame(canvas,0,1), i420Frame(await worker.planes(canvas),w,h,0,1)];
  worker.close();
  const differences=[];
  for(const frame of frames){
    const got=new Uint8Array(frame.allocationSize());
    await frame.copyTo(got);
    frame.close();
    differences.push(got.length===plain.length ? got.filter((v,i)=>v!==plain[i]).length : -1);
  }
  return differences;
}"""


def boxes(data, start=0, end=None):
    """(type, start of contents, end) of the MP4 boxes between two offsets."""
    end = len(data) if end is None else end
    while start < end:
        size, header = int.from_bytes(data[start:start + 4], 'big'), 8
        kind = data[start + 4:start + 8].decode('latin1')
        if size == 1:
            size, header = int.from_bytes(data[start + 8:start + 16], 'big'), 16
        assert header <= size <= end - start, (kind, size)
        yield kind, start + header, start + size
        start += size


def child(data, parent, *path):
    for name in path:
        parent = next((a, b) for kind, a, b in boxes(data, *parent) if kind == name)
    return parent


def number(data, at, length=4):
    return int.from_bytes(data[at:at + length], 'big')


class ExportTests(unittest.TestCase):
    def check_file(self, page, format, width, height, secs):
        result = page.evaluate(EXPORT, [format, secs, False])
        self.assertNotIn('error', result)
        self.assertEqual(result['type'], 'video/mp4')
        data = base64.b64decode(result['data'])
        top = {kind: (a, b) for kind, a, b in boxes(data)}
        order = list(top)
        self.assertEqual(order[0], 'ftyp')
        self.assertLess(order.index('moov'), order.index('mdat'), order)
        mdat = top['mdat']
        tracks = [(a, b) for kind, a, b in boxes(data, *top['moov']) if kind == 'trak']
        self.assertEqual(len(tracks), 2)
        for track in tracks:
            table = child(data, track, 'mdia', 'minf', 'stbl')
            offsets = child(data, table, 'stco')[0]
            for i in range(number(data, offsets + 4)):
                self.assertTrue(mdat[0] <= number(data, offsets + 8 + 4 * i) < mdat[1])
        video = tracks[0]
        header = child(data, video, 'tkhd')
        self.assertEqual((number(data, header[1] - 8, 2), number(data, header[1] - 4, 2)),
                         (width, height))
        sizes = child(data, video, 'mdia', 'minf', 'stbl', 'stsz')[0]
        self.assertEqual(number(data, sizes + 8), secs * FPS)
        movie = child(data, top['moov'], 'mvhd')[0]
        self.assertAlmostEqual(number(data, movie + 16) / number(data, movie + 12), secs, delta=.1)

        played = page.evaluate(PLAY)
        self.assertEqual((played['width'], played['height']), (width, height))
        self.assertAlmostEqual(played['duration'], secs, delta=.1)
        self.assertGreater(played['at'], secs - .1)
        self.assertGreaterEqual(played['ready'], 2)

    def test_vertical_and_wide_files(self):
        with studio() as page:
            load_sample(page, 2)
            for format, width, height in (('vertical', 1080, 1920), ('wide', 1920, 1080)):
                with self.subTest(format):
                    self.check_file(page, format, width, height, 2)

    def test_sound_from_safari(self):
        with studio() as page:
            load_sample(page, 2)

            def sound():
                result = page.evaluate(EXPORT, ['vertical', 1, False])
                self.assertNotIn('error', result)
                return page.evaluate(LOUDNESS), base64.b64decode(result['data'])

            usual, _ = sound()
            self.assertGreater(usual['peak'], .05)
            page.evaluate(SAFARI)
            heard, data = sound()
            self.assertTrue(page.evaluate('window.described.length'), 'the encoder was the altered one')
            self.assertEqual(heard['channels'], usual['channels'])
            self.assertAlmostEqual(heard['peak'], usual['peak'], delta=.02)
            self.assertEqual(data.count(bytes([3, 128, 128, 128])), 1, 'one descriptor, not one in another')

    def test_cancel(self):
        with studio() as page:
            load_sample(page, 2)
            self.assertEqual(page.evaluate(EXPORT, ['vertical', 5, True])['error'].split(':')[0],
                             'AbortError')
            # Everything was let go of: the next one runs.
            self.assertNotIn('error', page.evaluate(EXPORT, ['vertical', 1, False]))

    def test_needs_no_short_timers(self):
        """A hidden tab holds short timers back to one a second or less, and
        headless browsers cannot hide a tab. So they never fire here."""
        with studio() as page:
            load_sample(page, 2)
            page.evaluate("""()=>{
              const real=window.setTimeout.bind(window);
              window.setTimeout=(run,ms,...rest)=>ms>=1000 ? real(run,ms,...rest) : 0;
              window.realTimeout=real;
            }""")
            result = page.evaluate(f"""()=>Promise.race([({EXPORT})(['vertical',1,false]),
              new Promise(r=>window.realTimeout(()=>r({{error:'waits on a timer'}}),30000))])""")
            self.assertNotIn('error', result)

    def test_stalled_encoder_fails(self):
        with studio() as page:
            load_sample(page, 2)
            page.evaluate("""()=>{
              const real=window.setTimeout.bind(window);
              window.setTimeout=(run,ms,...rest)=>real(run,ms===30000 ? 300 : ms,...rest);
              Object.defineProperty(VideoEncoder.prototype,'encodeQueueSize',{get:()=>99});
            }""")
            self.assertEqual(page.evaluate(EXPORT, ['vertical', 1, False])['error'],
                             'Error: Encoder stalled.')

    def test_conversion_matches_plain_one(self):
        with studio() as page:
            self.assertEqual(page.evaluate(PLANES), [0, 0])


if __name__ == '__main__':
    unittest.main()
