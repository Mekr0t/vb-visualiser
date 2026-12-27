"""The camera over the background photo, run with python -m unittest tests.test_camera."""
import io
import json
import struct
import unittest
import wave
from contextlib import contextmanager

from tests.test_browser import CLIP, ROOT, load_sample, names, other_ways, project_action, studio, wait_for_versions
from tests.test_migration import MANIFEST, MEDIA, RECORD, pack
from tests.test_photo import get, panel, switch_format, upload

# Detail everywhere, so that a picture a few pixels off is another picture.
DETAIL = """async([w,h])=>{
  const c=document.createElement('canvas'); c.width=w; c.height=h; const x=c.getContext('2d');
  const g=x.createLinearGradient(0,0,w,h); g.addColorStop(0,'#104070'); g.addColorStop(1,'#e0a040');
  x.fillStyle=g; x.fillRect(0,0,w,h);
  x.fillStyle='rgba(255,255,255,.55)';
  for(let i=0;i<w;i+=48) x.fillRect(i,0,12,h);
  for(let j=0;j<h;j+=64) x.fillRect(0,j,w,10);
  const blob=await new Promise(r=>c.toBlob(r));
  return [...new Uint8Array(await blob.arrayBuffer())];
}"""

# Everything that isn't the photo, out of the picture.
QUIET = """async()=>{
  const {state}=await import('./js/core/state.js');
  Object.assign(state,{visualiser:false,particles:false,flash:false,shake:false,card:false,wm:false,
    lyrics:false,fxGrain:0,fxVignette:0,fxTrails:0,fxZoom:0,fxGlitch:0,bgDarkness:0});
}"""

# Pictures to compare: the stage as it is, previews, offline renders and the prerendered canvas.
SETUP = """async()=>{
  const {state}=await import('./js/core/state.js'), {audio}=await import('./js/audio/audio.js');
  const {beginOffline}=await import('./js/export/offline.js');
  const {renderLive,renderDraft}=await import('./js/render/preview.js');
  const {sequence,captureCurrentStyle}=await import('./js/edit/looks.js');
  const {OVERSCAN}=await import('./js/core/format.js');
  const cv=document.querySelector('#cv'), kept={};
  const wait=ms=>new Promise(r=>setTimeout(r,ms));
  const frames=()=>new Promise(r=>requestAnimationFrame(()=>requestAnimationFrame(r)));
  const read=canvas=>{
    const c=document.createElement('canvas'); c.width=270; c.height=Math.round(270*canvas.height/canvas.width);
    const x=c.getContext('2d',{willReadFrequently:true}); x.drawImage(canvas,0,0,c.width,c.height);
    return x.getImageData(0,0,c.width,c.height).data;
  };
  window.T={
    state, audio, sequence, captureCurrentStyle, cv, wait,
    keep(name,canvas=cv){ kept[name]=read(canvas); },
    // Mean difference per channel, 0..255.
    differs(a,b){
      let sum=0;
      for(let i=0;i<kept[a].length;i++) sum+=Math.abs(kept[a][i]-kept[b][i]);
      return sum/kept[a].length;
    },
    async seek(t){
      audio.pause();
      if(audio.currentTime!==t){
        const done=new Promise(r=>audio.addEventListener('seeked',r,{once:true}));
        audio.currentTime=t; await done;
      }
      await wait(150); await frames();
    },
    view(name,draw){
      const canvas=document.createElement('canvas'); canvas.width=cv.width; canvas.height=cv.height;
      draw(canvas); this.keep(name,canvas);
    },
    live:(canvas,style={})=>renderLive(canvas,style),
    draft:canvas=>renderDraft(canvas,{base:{style:{}},cuts:sequence.cuts}),
    async offline(name,from,fps,frame){
      const take=await beginOffline({from,fps});
      try{ await take.frame(frame); this.keep(name); }
      finally{ take.end(); }
    },
    // The photo as it was before there was a camera.
    prerendered(name){
      this.view(name,canvas=>canvas.getContext('2d').drawImage(state.customBgCanvas,-OVERSCAN,-OVERSCAN));
    },
    // Where the camera's copy of the photo lands, as drawImage() gets it, and under which transform.
    async rects(from,fps,count,before){
      const take=await beginOffline({from,fps}), real=CanvasRenderingContext2D.prototype.drawImage, out=[];
      CanvasRenderingContext2D.prototype.drawImage=function(image,...args){
        if(this.canvas===cv && (image instanceof HTMLCanvasElement || image instanceof ImageBitmap) && args.length===4 && args[0]!==-OVERSCAN){
          const m=this.getTransform();
          out.push({at:args,drawn:[m.a*args[0]+m.e,m.d*args[1]+m.f,m.a*args[2],m.d*args[3]]});
        }
        return real.call(this,image,...args);
      };
      try{ for(let i=0;i<count;i++){ before?.(); await take.frame(i); } }
      finally{ CanvasRenderingContext2D.prototype.drawImage=real; take.end(); }
      return out;
    }
  };
}"""

# Whatever analyses the song waits for window.__open() from here on.
HELD = """()=>{
  const real=OfflineAudioContext.prototype.decodeAudioData;
  const gate=new Promise(open=>{ window.__open=open; });
  window.__decodes=0;
  OfflineAudioContext.prototype.decodeAudioData=async function(...args){
    await gate; window.__decodes++; return real.apply(this,args);
  };
}"""

# With these the sections of the sample are others than without.
SUNG = """[00:03.00]Morning rolls along the empty road
[00:07.00]I was counting every passing light
[00:11.00]Hold on to the golden river tonight
[00:14.00]Carry me over the mountain and home
[00:18.00]Someone left a letter by the door
[00:22.00]Hold on to the golden river tonight
[00:25.00]Carry me over the mountain and home
[00:29.00]"""

# A busy encoder may need a moment for its first frame, and a take without any saves no file.
ROLLED = "document.querySelector('#recStatus').textContent.match(/Recording 0:0[1-9]/)"

PATH = "async()=>(await import('./js/core/state.js')).state.photoPath"
HAS_PATH = "async()=>!!(await import('./js/core/state.js')).state.photoPath"


def detail(page, w=1200, h=1600):
    return bytes(page.evaluate(DETAIL, [w, h]))


def moving(page):
    """Switches the camera on and waits for its path."""
    page.locator('label:has(#tMove)').click()
    page.wait_for_function(HAS_PATH)


@contextmanager
def scene(photo=(1200, 1600)):
    with studio() as page:
        load_sample(page, 10)
        panel(page)
        upload(page, detail(page, *photo))
        page.evaluate(QUIET)
        page.evaluate(SETUP)
        yield page


def song(seconds):
    """A quiet then loud tone, as a file for the picker."""
    data = io.BytesIO()
    with wave.open(data, 'wb') as out:
        out.setparams((1, 2, 8000, 0, 'NONE', ''))
        out.writeframes(b''.join(struct.pack('<h', (3000 if i < seconds * 4000 else 12000) * (1 if i % 40 < 20 else -1))
                                 for i in range(seconds * 8000)))
    return {'name': 'another.wav', 'mimeType': 'audio/wav', 'buffer': data.getvalue()}


def counted(case, page):
    """Reloads the page with window.__routes counting the analyses for a path."""
    source = (ROOT / 'js/edit/route.js').read_text(encoding='utf-8')
    body = source.replace('const job=pending={file}', 'window.__routes=(window.__routes??0)+1; const job=pending={file}')
    case.assertNotEqual(source, body)
    page.route('**/js/edit/route.js', lambda route: route.fulfill(body=body, content_type='text/javascript'))
    page.reload()


def reopen(page):
    """Reloads the open project once it is saved."""
    page.wait_for_timeout(600)
    page.wait_for_selector('#saveState:has-text("Saved locally")', state='attached')
    page.reload()
    if 'project=' not in page.url:
        page.click('#resumeProject')
    page.wait_for_selector('#player.loaded')
    page.wait_for_function("!document.querySelector('#photoCtl').hidden")


class CameraTests(unittest.TestCase):
    def test_every_way_of_drawing_a_moment_agrees(self):
        with scene() as page:
            found = page.evaluate("""async()=>{
              await T.seek(10);
              T.keep('off'); T.prerendered('canvas');
              return {off:T.differs('off','canvas')};
            }""")
            self.assertEqual(found['off'], 0, 'movement off draws the prerendered canvas, pixel for pixel')
            moving(page)
            found = page.evaluate("""async()=>{
              // Played up to the moment, then asked again in every other way.
              await T.seek(11);
              await T.audio.play();
              while(T.audio.currentTime<12.2) await T.wait(20);
              T.audio.pause(); await T.wait(300);
              const t=T.audio.currentTime;
              T.keep('played');
              T.view('live',T.live); T.view('draft',T.draft);
              await T.offline('range',t,30,0);
              await T.seek(3); T.keep('elsewhere');
              await T.seek(t); T.keep('sought');
              // Frames of the whole song and of a range that starts elsewhere.
              await T.seek(12.5); T.keep('mid');
              for(const fps of [30,60]){
                await T.offline('full'+fps,0,fps,12.5*fps);
                await T.offline('part'+fps,9,fps,3.5*fps);
              }
              await T.seek(13); T.keep('later');
              T.state.photoMove=false; await T.wait(200); T.keep('off'); T.prerendered('canvas');
              return {same:['live','draft','range','sought'].map(k=>T.differs('played',k))
                  .concat(['full30','full60','part30','part60'].map(k=>T.differs('mid',k))),
                moved:T.differs('played','elsewhere'), half:T.differs('mid','later'),
                still:T.differs('later','canvas'), off:T.differs('off','canvas')};
            }""")
            # One renderer on one machine: only the rounding of a GPU canvas may differ.
            # Half a second of the camera moving differs far more.
            self.assertLess(max(found['same']), .6, found)
            self.assertGreater(found['half'], 1.5, found)
            self.assertGreater(found['moved'], 1.5, found)
            self.assertGreater(found['still'], 1.5, found)
            self.assertEqual(found['off'], 0)

            # Safe mode stands still, on the same pixels as before.
            page.evaluate("T.state.photoMove=true")
            page.evaluate("document.querySelector('#tSafe').click()")
            page.click('[data-tool=edit]')
            safe = page.evaluate("""async()=>{ await T.seek(13); T.keep('safe'); T.prerendered('canvas');
              return T.differs('safe','canvas'); }""")
            self.assertEqual(safe, 0)
            self.assertIn('off in Safe mode', page.inner_text('#photoHint'))

    def test_cuts_edges_and_formats(self):
        with scene((900, 1200)) as page:
            moving(page)
            # A cut where an accent is at its height, between scenes with and without Beat zoom.
            jumps = page.evaluate("""async()=>{
              const style=T.captureCurrentStyle(), scene=(time,fxZoom,transition)=>
                ({time,name:'Own '+time,transition,style:{...style,fxZoom}});
              T.sequence.file=T.state.audioFile;
              T.sequence.cuts=[scene(8,0,'roll'),scene(12,100,'cut'),scene(20,0,'cut')];
              T.state.photoPath={...T.state.photoPath,hits:[7.9,11.9,19.9]};
              T.state.photoAmount=100;
              const out=[];
              for(const cut of [8,12,20]){
                const [a,b]=await T.rects(cut-.00025,2000,2);
                out.push(Math.max(...a.at.map((v,i)=>Math.abs(v-b.at[i]))));
              }
              // What Compare shows of the scene there, while its Beat zoom takes over.
              await T.seek(12.1); T.keep('stage');
              const current=T.sequence.cuts[1].style;
              T.view('compared',canvas=>T.live(canvas,current));
              window.compared=T.differs('stage','compared');
              T.sequence.cuts=[];
              return out;
            }""")
            self.assertEqual(len(jumps), 3)
            self.assertLess(max(jumps), 1, jumps)
            self.assertLess(page.evaluate('window.compared'), .6)

            # Shake and Beat zoom at their strongest, against a theme colour that would show.
            page.evaluate("""()=>Object.assign(T.state,{shake:true,shakeIntensity:100,fxZoom:100,theme:'custom'})""")
            page.evaluate("""async()=>{const {THEMES}=await import('./js/core/config.js');
              THEMES.custom.bg='#00ff00'}""")
            for name in ('vertical', 'wide'):
                switch_format(page, name)
                for fit in ('cover', 'contain'):
                    page.click(f'#bgFitSeg [data-fit={fit}]')
                    found = page.evaluate("""async()=>{
                      const {dyn}=await import('./js/audio/beat.js');
                      const rects=await T.rects(5,3,30,()=>{ dyn.shakeAmp=1; dyn.pulse=1; });
                      const data=T.cv.getContext('2d').getImageData(0,0,T.cv.width,T.cv.height).data;
                      let bare=0;
                      for(let i=0;i<data.length;i+=4)
                        if(data[i+1]>230 && data[i]<40 && data[i+2]<40) bare++;
                      const uncovered=rects.filter(({drawn:[x,y,w,h]})=>
                        x>.01 || y>.01 || x+w<T.cv.width-.01 || y+h<T.cv.height-.01).length;
                      return {count:rects.length,uncovered,bare};
                    }""")
                    self.assertEqual((found['count'], found['bare']), (30, 0), (name, fit))
                    if fit == 'cover':
                        self.assertEqual(found['uncovered'], 0, name)
                page.click('#bgFitSeg [data-fit=cover]')
                if name == 'vertical':
                    page.evaluate("async()=>{ await T.seek(10); T.keep('before'); }")

            # The other format, in the panel or lent to an export, leaves the preview as it was.
            switch_format(page, 'vertical')
            back = page.evaluate("""async()=>{
              await T.seek(10); T.keep('back');
              const {withFormat}=await import('./js/render/render.js');
              await withFormat('wide',()=>T.offline('lent',10,30,0));
              await T.wait(200); T.keep('after');
              return [T.differs('before','back'),T.differs('back','after'),T.cv.width];
            }""")
            self.assertLess(max(back[:2]), .6, back)
            self.assertEqual(back[2], 1080)

            # A uniform photo moving under it shows where the fade is: it stays put.
            page.evaluate("""async()=>{
              Object.assign(T.state,{shake:false,fxZoom:0,photoAmount:100});
              const c=document.createElement('canvas'); c.width=900; c.height=1200;
              const x=c.getContext('2d'); x.fillStyle='#fff'; x.fillRect(0,0,900,1200);
              const {buildCustomBg}=await import('./js/render/assets.js');
              buildCustomBg(c);
            }""")
            fade = page.evaluate("""async()=>{ await T.seek(12); T.keep('a'); T.prerendered('canvas');
              return T.differs('a','canvas'); }""")
            self.assertLess(fade, .6)

    def test_controls_songs_and_a_video_on_top(self):
        with scene() as page:
            self.assertTrue(page.is_disabled('#photoAmount'))
            moving(page)
            path = page.evaluate(PATH)
            self.assertFalse(page.evaluate("async()=>(await import('./js/core/state.js')).state.director"))
            page.fill('#photoAmount', '80')
            self.assertEqual(names(page)[0], 'Movement amount')
            page.click('#undoBtn')
            self.assertEqual(get(page, 'photoAmount'), [50])
            self.assertEqual(names(page)[0], 'Camera movement')
            page.click('#undoBtn')
            self.assertEqual(get(page, 'photoMove'), [False])
            self.assertEqual(page.evaluate(PATH), path)
            self.assertFalse(page.is_checked('#tMove'))
            page.click('#redoBtn')
            self.assertEqual((get(page, 'photoMove'), page.evaluate(PATH)), ([True], path))

            # A new photo keeps the movement and the path of the song.
            upload(page, detail(page, 800, 800))
            self.assertEqual((get(page, 'photoMove'), page.evaluate(PATH)), ([True], path))

            # Exports and recordings wait for a path that is missing.
            made = page.evaluate("""async()=>{
              T.state.photoPath=null;
              const {beginOffline}=await import('./js/export/offline.js');
              const take=await beginOffline();
              const made=!!T.state.photoPath;
              take.end();
              return made;
            }""")
            self.assertTrue(made)
            page.evaluate("""async()=>{
              T.state.photoPath=null;
              const {startRecording}=await import('./js/export/recorder.js');
              startRecording(30);
            }""")
            page.wait_for_function("document.querySelector('#recBtn').textContent==='Stop & save'")
            self.assertEqual(page.evaluate(PATH), path)
            page.evaluate("async()=>(await import('./js/export/recorder.js')).stopRecording()")

            page.set_input_files('#fileInput', song(20))
            page.wait_for_function("""async()=>{const {state}=await import('./js/core/state.js');
              return state.photoPath?.duration===20}""")

            # Video on top: nothing switches by itself, one button does it in one step.
            page.click('[data-tool=edit]')
            self.assertFalse(page.is_visible('#showPhoto'))
            clip = bytes(page.evaluate(CLIP, '#205030'))
            page.set_input_files('#vidInput', {'name': 'clip.mp4', 'mimeType': 'video/mp4', 'buffer': clip})
            page.wait_for_selector('#showPhoto')
            self.assertEqual(get(page, 'videoBg', 'photoMove'), [True, True])
            page.click('#showPhoto')
            self.assertEqual(get(page, 'videoBg', 'customBg'), [False, True])
            self.assertFalse(page.is_visible('#showPhoto'))
            self.assertEqual(names(page)[0], 'Video background')
            page.click('#undoBtn')
            self.assertEqual(get(page, 'videoBg'), [True])
            self.assertTrue(page.is_visible('#showPhoto'))

    def test_a_take_waiting_for_the_path_can_be_cancelled(self):
        with studio() as page:
            page.evaluate(HELD)
            load_sample(page, 10)
            panel(page)
            upload(page, detail(page, 600, 800))
            page.locator('label:has(#tMove)').click()
            page.wait_for_timeout(300)
            page.click('[data-tool=export]')
            other_ways(page)
            locked = lambda: page.evaluate("""async()=>{
              const {isExporting,isRecording}=await import('./js/export/recorder.js');
              await new Promise(r=>setTimeout(r,50));
              const $=id=>document.querySelector(id);
              return [isExporting(),$('#undoBtn').disabled,$('[data-format=wide]').disabled,isRecording()];
            }""")
            status = lambda: page.inner_text('#recStatus')
            free, waiting = [False] * 4, [True, True, True, False]
            self.assertEqual(locked(), free)

            page.click('#recBtn')
            self.assertEqual((status(), page.inner_text('#recBtn')), ('Analysing the song…', 'Cancel recording'))
            self.assertEqual(locked(), waiting)
            page.click('#customRange')
            page.click('#fpsSeg [data-fps="60"]')
            self.assertEqual(get(page, 'recRange', 'recFps'), [False, 30])
            page.click('#recBtn')
            self.assertEqual((status(), page.inner_text('#recBtn')), ('Recording cancelled', 'Record in real time'))
            self.assertEqual(locked(), free)

            # Another song calls it off as well.
            page.click('#recBtn')
            self.assertEqual(locked(), waiting)
            page.set_input_files('#fileInput', song(20))
            page.wait_for_function(
                "document.querySelector('#recStatus').textContent==='Recording cancelled: the song changed'")
            # Its duration is known a moment before the song counts as another edit,
            # which forgets every step made until then.
            page.wait_for_function("document.querySelector('#trackName').textContent==='another.wav'")
            page.locator('label:has(#tShake)').evaluate('label=>label.click()')     # something to undo
            self.assertEqual(locked(), free)

            # An export ends at once, whatever the analysis does: nothing is decoded for it, or drawn.
            page.wait_for_function("!document.querySelector('#mp4Btn').disabled")
            page.click('#mp4Btn')
            page.wait_for_selector('#exportDialog[open]')
            self.assertEqual(page.inner_text('#exportDialog strong'), 'Analysing the song…')
            page.click('#exportDialog button')
            page.wait_for_selector('#exportDialog', state='hidden')
            self.assertEqual(status(), 'Export cancelled')
            page.evaluate("""async()=>{
              const {clock}=await import('./js/core/clock.js');
              let offline=clock.offline;
              Object.defineProperty(clock,'offline',{get:()=>offline,set(v){ offline=v;
                // Small still previews borrow the clock as well.
                if(v && Error().stack.includes('offline.js')) window.__drew=true; }});
              window.__open();
            }""")
            page.wait_for_function(HAS_PATH)
            page.wait_for_timeout(500)
            # The sample and the song, once each.
            self.assertEqual(page.evaluate('[window.__decodes,!!window.__drew]'), [2, False])
            self.assertFalse(page.locator('#recBtn.recording').count(), 'no cancelled take starts late')

            # A take whose wait ends in a hidden tab begins when that is seen again.
            hide = """hidden=>{
              Object.defineProperty(document,'hidden',{configurable:true,get:()=>hidden});
              document.dispatchEvent(new Event('visibilitychange'));
            }"""
            forget = "async()=>{(await import('./js/core/state.js')).state.photoPath=null}"
            for cancelled in (True, False):
                page.evaluate(forget)
                page.evaluate(hide, True)
                page.click('#recBtn')
                page.wait_for_function(HAS_PATH)
                page.wait_for_timeout(300)
                self.assertEqual(locked(), waiting)
                if cancelled:
                    page.evaluate("document.querySelector('#recBtn').click()")
                page.evaluate(hide, False)
                if cancelled:
                    page.wait_for_timeout(300)
                    self.assertEqual(locked(), free)
            page.wait_for_selector('#recBtn.recording')
            self.assertEqual(locked(), [True] * 4)
            page.wait_for_function(ROLLED)
            with page.expect_download():
                page.click('#recBtn')
            page.wait_for_function("document.querySelector('#recStatus').textContent.startsWith('Saved')")
            self.assertEqual(locked(), free)

    def test_lyrics_that_come_after_the_path(self):
        with studio() as page:
            load_sample(page, 10)
            panel(page)
            upload(page, detail(page, 600, 800))
            moving(page)
            arrive = lambda: page.evaluate("""async text=>
              (await import('./js/lyrics/lyrics.js')).ingestLyricsText(text,'test')""", SUNG)
            keep = "async()=>{window.__path=(await import('./js/core/state.js')).state.photoPath}"
            another = "async()=>(await import('./js/core/state.js')).state.photoPath!==window.__path"
            track = {'name': 'own.wav', 'mimeType': 'audio/wav', 'buffer': (ROOT / 'demo/track.wav').read_bytes()}

            def load_track():
                page.evaluate(keep)
                page.set_input_files('#fileInput', track)
                page.wait_for_function("""async()=>{const {state}=await import('./js/core/state.js');
                  return state.photoPath && state.photoPath!==window.__path}""")
                page.wait_for_timeout(300)
                page.evaluate(keep)

            # Movement is on already, and the path is there before the lyrics.
            load_track()
            without = page.evaluate(PATH)
            before = names(page)
            arrive()
            self.assertNotIn('Analysing', page.inner_text('#photoHint'))
            page.wait_for_function(another)
            sung = page.evaluate(PATH)
            self.assertNotEqual(sung, without)
            self.assertEqual(names(page), before, 'not a step')
            # Once.
            page.evaluate(keep)
            arrive()
            page.wait_for_timeout(500)
            self.assertFalse(page.evaluate(another))
            # The same as when movement is switched on later.
            page.evaluate("""async()=>{
              (await import('./js/core/state.js')).state.photoPath=null;
              (await import('./js/edit/route.js')).needRoute();
            }""")
            page.wait_for_function(HAS_PATH)
            self.assertEqual(page.evaluate(PATH), sung)

            # A project without a path has its lyrics in place before it gets one.
            page.evaluate("async()=>{(await import('./js/core/state.js')).state.photoPath=null}")
            page.evaluate("async()=>(await import('./js/projects/projects.js')).queueProject()")
            reopen(page)
            page.wait_for_function(HAS_PATH)
            self.assertEqual(page.evaluate(PATH), sung)

            # Not during a take, but after it.
            load_track()
            page.evaluate("async()=>(await import('./js/export/recorder.js')).startRecording(30)")
            page.wait_for_selector('#recBtn.recording', state='attached')
            arrive()
            page.wait_for_function(ROLLED)
            self.assertFalse(page.evaluate(another))
            with page.expect_download():
                page.evaluate("async()=>(await import('./js/export/recorder.js')).stopRecording()")
            page.wait_for_function(another)
            self.assertEqual(page.evaluate(PATH), sung)

            # A stored path stays, whatever comes.
            load_track()
            reopen(page)
            self.assertEqual(page.evaluate(PATH), without)
            arrive()
            page.wait_for_timeout(1500)
            self.assertEqual(page.evaluate(PATH), without)

    def test_projects_keep_the_path(self):
        with studio() as page:
            counted(self, page)
            load_sample(page, 10)
            panel(page)
            upload(page, detail(page, 600, 800))
            moving(page)
            page.fill('#photoAmount', '70')
            path = page.evaluate(PATH)
            self.assertEqual(page.evaluate('window.__routes'), 1)

            def restored():
                page.wait_for_selector('#player.loaded')
                page.wait_for_function("!document.querySelector('#photoCtl').hidden")
                page.wait_for_timeout(1500)
                self.assertEqual(get(page, 'photoMove', 'photoAmount', 'photoPath'), [True, 70, path])
                self.assertIsNone(page.evaluate('window.__routes??null'), 'a stored path is used as it is')

            reopen(page)
            restored()
            page.click('#projectsBtn')
            page.click('#saveVersion')
            wait_for_versions(page)
            with page.expect_download() as download:
                project_action(page, 'Export .vbproject')
            backup = download.value.path().read_bytes()
            page.set_input_files('#projectFile', {'name': 'backup.vbproject',
                                 'mimeType': 'application/octet-stream', 'buffer': backup})
            page.wait_for_function("document.querySelector('#projectName').value.endsWith('imported')")
            restored()

    def test_even_movement_when_the_song_cannot_be_analysed(self):
        with studio() as page:
            counted(self, page)
            page.evaluate("""()=>{const real=OfflineAudioContext.prototype.decodeAudioData;
              OfflineAudioContext.prototype.decodeAudioData=function(...args){
                return window.__works ? real.apply(this,args) : Promise.reject(Error('no decoding'));
              }}""")
            load_sample(page, 10)
            panel(page)
            upload(page, detail(page))
            page.evaluate(QUIET)
            page.evaluate(SETUP)
            moving(page)
            self.assertIn('couldn’t be analysed', page.inner_text('#photoHint'))
            found = page.evaluate("""async()=>{
              const {evenPath}=await import('./js/render/camera.js');
              await T.seek(12.5); T.keep('stage');
              await T.offline('export',0,30,375);
              return {even:JSON.stringify(T.state.photoPath)===JSON.stringify(evenPath(T.audio.duration)),
                differs:T.differs('stage','export')};
            }""")
            self.assertTrue(found['even'])
            self.assertLess(found['differs'], .6)

            # Off and on tries again, and says the same when it fails again.
            again = lambda: [page.locator('label:has(#tMove)').click() for _ in range(2)]
            path = page.evaluate(PATH)
            again()
            page.wait_for_function('window.__routes===2')
            page.wait_for_function("document.querySelector('#photoHint').textContent.includes('couldn’t be')")
            self.assertEqual(page.evaluate(PATH), path)

            # Opened again the panel still says so, and nothing is analysed.
            reopen(page)
            page.wait_for_function("document.querySelector('#photoHint').textContent.includes('couldn’t be')")
            page.wait_for_timeout(1000)
            self.assertEqual(page.evaluate(PATH), path)
            self.assertIsNone(page.evaluate('window.__routes??null'))

            # This browser can.
            page.click('[data-tool=edit]')
            again()
            page.wait_for_function("async()=>!(await import('./js/core/state.js')).state.photoPath.even")
            self.assertEqual(page.evaluate('window.__routes'), 1)
            self.assertNotIn('couldn’t be', page.inner_text('#photoHint'))

    def test_version_2_work_opens(self):
        composed = {'focus': [], 'focusSize': 20, 'textVertical': 'default', 'textWide': 'default',
                    'shadeVertical': False, 'shadeWide': False, 'imagePalette': []}
        older = lambda entry: {**entry, 'schema': 2, 'options': {**entry['options'], **composed}}
        manifest = {**MANIFEST, 'current': older(MANIFEST['current']),
                    'history': [{**older(e), 'savedAt': e['savedAt']} for e in MANIFEST['history']]}
        with studio() as page:
            schema = page.evaluate("async()=>(await import('./js/core/schema.js')).SCHEMA")
            found = page.evaluate("""async([record,bytes])=>{
              const {readEntry,unpackProject}=await import('./js/projects/project-file.js');
              const read=readEntry(record);
              const backup=await unpackProject(new Blob([new Uint8Array(bytes)]),()=>crypto.randomUUID());
              const bad=[{photoMove:1},{photoAmount:101},{photoPath:{version:2}},{photoPath:undefined}].map(patch=>{
                try{ readEntry({...read,options:{...read.options,...patch}}); return ''; }
                catch(error){ return error.message; }
              });
              return {entries:[read,backup.current,...backup.history]
                .map(e=>[e.schema,e.options.photoMove,e.options.photoAmount,e.options.photoPath]),bad};
            }""", [older(RECORD['current']), list(pack(manifest, MEDIA))])
            self.assertGreater(len(found['entries']), 2)
            for entry in found['entries']:
                self.assertEqual(entry, [schema, False, 50, None])
            for message in found['bad']:
                self.assertIn('camera movement', message)


if __name__ == '__main__':
    unittest.main()
