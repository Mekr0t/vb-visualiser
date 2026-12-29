"""Previews, exports and recordings made of the same: python -m unittest tests.test_same_picture."""
import unittest

from tests.test_browser import CLIP, load_sample, names, other_ways, studio
from tests.test_camera import HAS_PATH, HELD, PATH, QUIET, ROLLED, SETUP, SUNG, detail, reopen
from tests.test_photo import get, panel, switch_format, upload
from tests.test_photo_cuts import animate, scene

KINDS = ('sweep', 'focus', 'pulse')
STATUS = "document.querySelector('#recStatus').textContent"

# Analyses fail from here on. Exports decode the song in a context of their own.
BROKEN = "()=>{ OfflineAudioContext.prototype.decodeAudioData=()=>Promise.reject(Error('no decoding')); }"

# The camera as close as it gets for the whole song, so that a pulse has to pull back.
CLOSE = """()=>{
  const {duration}=T.audio, at=t=>({t,x:0,y:0,z:.9});
  Object.assign(T.state,{photoAmount:100,photoPath:{version:1,duration,points:[at(0),at(duration)],hits:[],
    parts:[{t:0,level:.5}]}});
}"""


def add_video(page):
    clip = bytes(page.evaluate(CLIP, '#205030'))
    page.set_input_files('#vidInput', {'name': 'clip.mp4', 'mimeType': 'video/mp4', 'buffer': clip})
    page.wait_for_selector('#showPhoto')
    page.wait_for_function("async()=>(await import('./js/render/videobg.js')).videoReady()")


class SamePictureTests(unittest.TestCase):
    def test_a_project_just_opened(self):
        """Director off, Bars, visualiser off, never played, and its path still to be made.
        With cuts, as what Auto means at one is read from that path."""
        with scene('image') as page:
            page.evaluate("""async()=>{
              Object.assign(T.state,{mode:'bars',director:false,photoAmount:100,photoPath:null});
              T.cut();
              T.sequence.cuts=[[7,'pulse'],[12],[20,'focus'],[28]].map(([time,photo])=>
                ({...T.sequence.cuts[0],time,...(photo && {photo})}));
              (await import('./js/projects/projects.js')).queueProject();
            }""")
            page.wait_for_timeout(600)
            page.wait_for_selector('#saveState:has-text("Saved locally")', state='attached')
            page.add_init_script(f'({HELD})()')
            reopen(page)
            page.evaluate(SETUP)
            self.assertEqual(get(page, 'director', 'visualiser', 'mode', 'photoPath'), [False, False, 'bars', None])
            found = page.evaluate("""async()=>{
              const {beginOffline}=await import('./js/export/offline.js'), D=T.audio.duration;
              const {photoChoice}=await import('./js/render/render.js'), cuts=T.sequence.cuts;
              let begun=false;
              const first=beginOffline({from:0,fps:30}).then(take=>{ begun=true; return take; });
              await T.wait(300);
              const early=begun;
              __open();
              const take=await first, path=T.state.photoPath;
              // Accents away from the cuts, whose effects would hide them.
              const hits=path.hits.filter(t=>t>3 && t<D-3 && cuts.every(c=>Math.abs(c.time-t-.12)>.6));
              // The height of an accent, on a frame of both rates.
              const t=Math.ceil((hits[0]+.12)*30)/30;
              try{
                await take.frame(Math.round(t*30)); T.keep('direct');
                for(const [i,c] of cuts.entries()){ await take.frame(c.time*30+3); T.keep('cut'+i); }
              }finally{ take.end(); }
              const out={early,heard:T.audio.played.length,hits:hits.length,same:[]};
              for(const fps of [30,60]){
                await T.offline('full'+fps,0,fps,Math.round(t*fps));
                await T.offline('part'+fps,t-2,fps,2*fps);
              }
              await T.seek(t); T.keep('stage'); T.view('live',T.live);
              for(const k of ['direct','full30','full60','part30','part60','live']) out.same.push(T.differs('stage',k));
              T.state.photoPath={...path,hits:[]};
              await T.wait(200); T.keep('flat'); out.accent=T.differs('stage','flat');
              T.state.photoPath=path; out.kinds=cuts.map((_,i)=>photoChoice(cuts,i).kind); out.cuts=[];
              for(const [i,c] of cuts.entries()){
                T.sequence.cuts=cuts; await T.seek(c.time+.1); T.keep('stage'); out.cuts.push(T.differs('stage','cut'+i));
                T.sequence.cuts=cuts.map(c=>({...c,photo:'none'})); await T.wait(200); T.keep('flat');
                out.seen=[...(out.seen??[]),T.differs('stage','flat')];
              }
              return out;
            }""")
            self.assertEqual((found['early'], found['heard']), (False, 0), 'no frame before the analysis')
            self.assertGreater(found['hits'], 0)
            self.assertLess(max(found['same']), .6, found)
            self.assertGreater(found['accent'], 1.5, found)
            self.assertLess(max(found['cuts']), .6, found)
            self.assertEqual((found['kinds'][0], found['kinds'][2]), ('pulse', 'focus'))
            for kind, seen in zip(found['kinds'], found['seen']):
                self.assertTrue(seen < .3 if kind == 'none' else seen > 1.5, found)
            self.assertTrue({found['kinds'][1], found['kinds'][3]} - {'none'}, 'Auto does something here')

    def test_a_recording_waits_for_what_it_shows(self):
        with studio() as page:
            page.evaluate(HELD)
            load_sample(page, 10)
            page.evaluate(SETUP)
            page.click('[data-tool=export]')
            other_ways(page)
            reasons = {
                'director': "Object.assign(T.state,{director:true})",
                'base': "Object.assign(T.state,{director:false,mode:'galaxy'})",
                'a scene': """Object.assign(T.state,{mode:'bars'}); T.sequence.file=T.state.audioFile;
                    T.sequence.cuts=[{time:20,name:'Shatter',transition:'cut'}]""",
            }
            waits = "async()=>!!(await import('./js/edit/prepare.js')).needs().plan"
            for name, change in reasons.items():
                with self.subTest(name):
                    page.evaluate(f'()=>{{ {change} }}')
                    self.assertTrue(page.evaluate(waits))
                    page.click('#recBtn')
                    page.wait_for_timeout(200)
                    self.assertEqual((page.evaluate(STATUS), page.inner_text('#recBtn')),
                                     ('Analysing the song…', 'Cancel recording'))
                    page.click('#recBtn')
                    self.assertEqual(page.evaluate(STATUS), 'Recording cancelled')
                    self.assertEqual(page.evaluate('T.audio.currentTime'), 10)
                    page.wait_for_selector('#mp4Btn:enabled')
                    page.click('#mp4Btn')
                    page.wait_for_function("document.querySelector('#exportDialog strong').textContent==='Analysing the song…'")
                    page.click('#exportDialog button')
                    page.wait_for_selector('#exportDialog', state='hidden')
                    self.assertEqual(page.evaluate(STATUS), 'Export cancelled')
            # Not for what isn't drawn.
            for change in ("T.state.safe=true", "T.state.safe=false; T.sequence.cuts=[]",
                           "Object.assign(T.state,{mode:'galaxy',visualiser:false})"):
                page.evaluate(f'()=>{{ {change} }}')
                self.assertFalse(page.evaluate(waits), change)

            # Called off, a wait says nothing more, also if the project comes to need more.
            page.evaluate("Object.assign(T.state,{visualiser:true})")
            page.click('#recBtn')
            page.click('#recBtn')
            upload(page, detail(page))
            page.evaluate("Object.assign(T.state,{photoMove:true,photoPath:null})")
            page.evaluate("async()=>{ __open(); await (await import('./js/audio/director.js')).prepareDirector(T.state.audioFile); }")
            page.wait_for_timeout(500)
            self.assertEqual(page.evaluate(STATUS), 'Recording cancelled')

    def test_a_recording_begins_with_what_it_waited_for(self):
        with studio() as page:
            page.evaluate(HELD)
            load_sample(page, 10)
            page.evaluate(SETUP)
            page.evaluate("Object.assign(T.state,{mode:'galaxy'})")
            page.click('[data-tool=export]')
            other_ways(page)
            page.click('#recBtn')
            page.wait_for_timeout(200)
            self.assertFalse(page.locator('#recBtn.recording').count())
            page.evaluate("""async()=>{
              const {planFor}=await import('./js/audio/director.js'), start=MediaRecorder.prototype.start;
              MediaRecorder.prototype.start=function(...args){ window.__ready=!!planFor(T.state.audioFile); return start.apply(this,args); };
              __open();
            }""")
            page.wait_for_selector('#recBtn.recording')
            self.assertTrue(page.evaluate('__ready'))
            page.wait_for_function(ROLLED)
            with page.expect_download():
                page.click('#recBtn')

    def test_animate_image_waits_for_no_visualiser(self):
        with scene('image') as page:
            found = page.evaluate("""async()=>{
              const {needs}=await import('./js/edit/prepare.js'), out=[];
              Object.assign(T.state,{mode:'galaxy',visualiser:true});
              T.cut('none',{style:{...T.captureCurrentStyle(),mode:'shatter'}});
              for(const patch of [{photoMode:'image'},{photoMode:'both'},{customBg:false},
                {customBg:true,photoMode:'off',photoAmount:0,visualiser:false},{photoAmount:50}]){
                Object.assign(T.state,patch);
                if(patch.photoAmount===0) T.sequence.cuts=[];
                out.push(Object.values(needs()));
              }
              return out;
            }""")
            self.assertEqual(found, [[False, True], [True, True], [True, False], [False, False], [False, True]])

    def test_a_song_that_cannot_be_analysed(self):
        with studio() as page:
            page.evaluate(BROKEN)
            load_sample(page, 10)
            panel(page)
            upload(page, detail(page))
            page.evaluate(QUIET)
            page.evaluate(SETUP)
            animate(page, 'both')
            page.evaluate("""async()=>{ T.state.director=true;
              T.sequence.file=T.state.audioFile;
              T.sequence.cuts=[{time:12,name:'Own',transition:'cut',style:T.captureCurrentStyle()}]; }""")
            found = page.evaluate("""async()=>{
              const {currentShot,depthMotion}=await import('./js/audio/director.js');
              const {beginOffline}=await import('./js/export/offline.js'), file=T.state.audioFile;
              const moves=t=>JSON.stringify([currentShot(file,t),depthMotion(file,t)]);
              await T.seek(12.1); T.keep('stage'); const stage=moves(12.1), same=[];
              for(const [name,from,fps] of [['full30',0,30],['full60',0,60],['part30',11,30],['part60',11,60]]){
                await T.offline(name,from,fps,(12.1-from)*fps); same.push(T.differs('stage',name));
              }
              const take=await beginOffline({from:12.1}); await take.frame(0); const inside=moves(12.1); take.end();
              return {same,stage,inside,even:T.state.photoPath.even};
            }""")
            self.assertTrue(found['even'])
            self.assertLess(max(found['same']), .6, found)
            self.assertEqual(found['stage'], '[null,{"burst":0,"travel":0}]')
            self.assertEqual(found['inside'], found['stage'])

            # The file is made all the same, and the user told.
            page.evaluate("Object.assign(T.state,{recRange:true,recFrom:12,recTo:12.4})")
            page.evaluate("document.dispatchEvent(new Event('vb:range'))")
            page.click('[data-tool=export]')
            with page.expect_download():
                page.click('#mp4Btn')
            page.wait_for_function(f"{STATUS}.startsWith('Saved MP4')")
            for part in ('couldn’t be analysed', 'photo moves evenly', 'Director’s camera stands still'):
                self.assertIn(part, page.evaluate(STATUS))
            self.assertIn('Director’s camera stands still', page.evaluate("document.querySelector('#direction').textContent"))

    def test_nothing_changes_during_an_export(self):
        with studio() as page:
            page.evaluate(HELD)
            load_sample(page, 10)
            panel(page)
            upload(page, detail(page))
            page.evaluate(QUIET)
            page.evaluate(SETUP)
            found = page.evaluate("""async sung=>{
              const {fetchFromLRCLIB,lyr,clearLyrics}=await import('./js/lyrics/lyrics.js');
              const {beginOffline}=await import('./js/export/offline.js');
              const {planFor}=await import('./js/audio/director.js'), {needRoute}=await import('./js/edit/route.js');
              const {undo}=await import('./js/edit/history.js'), {evenPath}=await import('./js/render/camera.js');
              const file=T.state.audioFile, path=T.state.photoPath=evenPath(T.audio.duration);
              Object.assign(T.state,{lyrics:true,photoMove:true,photoMode:'image'});
              clearLyrics();
              document.querySelector('#tShake').click(); T.state.shake=false;      // something to undo
              let answer;
              window.fetch=()=>new Promise(r=>{ answer=()=>r(new Response(JSON.stringify({id:1,syncedLyrics:sung}))); });
              fetchFromLRCLIB();
              const take=await beginOffline({from:12,fps:30}), out={};
              const settings=JSON.stringify({...T.state,customBgImage:0});
              await take.frame(5); T.keep('before');
              answer(); __open(); needRoute(); undo();
              await T.wait(2500);
              out.held=[lyr.lines.length,!!planFor(file),T.state.photoPath===path,settings===JSON.stringify({...T.state,customBgImage:0})];
              await take.frame(5); T.keep('after');
              out.differs=T.differs('before','after');
              take.end();
              await T.wait(300);
              out.then=[lyr.lines.length>3,!!planFor(file)];
              // Blurred copies made ahead of a focus pull, or on its first frame.
              T.state.lyrics=false; T.cut?.('focus');
              T.sequence.file=file;
              T.sequence.cuts=[{time:12,name:'Own',transition:'cut',photo:'focus',style:T.captureCurrentStyle()}];
              await T.wait(1500); await T.offline('ahead',12,30,0);
              const {buildCustomBg}=await import('./js/render/assets.js');
              buildCustomBg(T.state.customBgImage); await T.offline('first',12,30,0);
              out.layers=T.differs('ahead','first');
              return out;
            }""", SUNG)
            self.assertEqual(found['held'], [0, False, True, True])
            self.assertLess(found['differs'], .05)
            self.assertEqual(found['then'], [True, True], 'and it all arrives afterwards')
            self.assertLess(found['layers'], .05)

    def test_everything_is_back_afterwards(self):
        with scene('image') as page:
            page.evaluate("""async()=>{
              T.cut('focus');
              Object.assign(T.state,{recRange:true,recFrom:11.8,recTo:12.2,multiExport:true,exportVertical:'range',exportWide:'range'});
              await T.seek(9);
              const {cameraLayers}=await import('./js/render/assets.js'), {inFrame}=await import('./js/core/format.js');
              const create=document.createElement;
              // Whether the photo's layers for a format are still kept.
              window.kept=name=>{
                let made=0;
                document.createElement=function(...args){ made+=args[0]==='canvas'; return create.apply(this,args); };
                try{ inFrame(name,()=>cameraLayers(T.state.customBgCanvas)); }finally{ document.createElement=create; }
                return !made;
              };
              window.now=()=>JSON.stringify([{...T.state,customBgImage:0,customBgCanvas:0},T.audio.currentTime,T.audio.paused,
                T.sequence.cuts,T.cv.width,T.cv.height,document.documentElement.dataset.frame??'vertical']);
            }""")
            page.evaluate("document.dispatchEvent(new Event('vb:range'))")
            page.click('[data-tool=export]')
            page.wait_for_timeout(300)
            before = page.evaluate("()=>{ T.keep('before'); return now(); }")
            same = """async()=>{ await T.wait(300); T.keep('after'); return [now(),T.differs('before','after')<.3]; }"""

            page.wait_for_selector('#mp4Btn:enabled')
            page.click('#mp4Btn')
            page.wait_for_function("document.querySelector('#exportDialog strong').textContent.startsWith('Rendering 2 of 2')")
            page.click('#exportDialog button')
            page.wait_for_selector('#exportDialog', state='hidden')
            self.assertEqual(page.evaluate(same), [before, True], 'cancelled')

            page.click('#mp4Btn')
            page.wait_for_function(f"{STATUS}.startsWith('Saved 9:16 and 16:9')", timeout=60000)
            self.assertEqual(page.evaluate(same), [before, True], 'finished')
            self.assertEqual(page.evaluate("[kept('vertical'),kept('wide')]"), [True, False])

            # And a failure. By now the wide layers were there before it, so they stay.
            page.evaluate("()=>{ VideoEncoder.prototype.encode=()=>{ throw Error('no more'); }; }")
            page.click('#mp4Btn')
            page.wait_for_function(f"{STATUS}.includes('16:9 failed: no more')")
            page.wait_for_selector('#exportDialog', state='hidden')
            self.assertEqual(page.evaluate(same), [before, True], 'failed')
            self.assertEqual(page.evaluate("[kept('vertical'),kept('wide')]"), [True, True])

    def test_safe_mode_and_reduced_motion_everywhere(self):
        surfaces = """async kinds=>{
          const {renderPhotoCut}=await import('./js/render/preview.js'), {photoChoice}=await import('./js/render/render.js');
          const draw=async(kind,name)=>{
            T.cut(kind); await T.seek(5); await T.seek(12.1); T.keep(name+0);
            T.view(name+1,T.live); T.view(name+2,T.draft); await T.offline(name+3,12.1,30,0); await T.offline(name+4,11,60,66);
            T.view(name+5,c=>renderPhotoCut(c,photoChoice(T.sequence.cuts,0)??{kind},{...T.captureCurrentStyle()},.6));
          };
          await draw('none','plain'); T.prerendered('canvas');
          const out={};
          for(const kind of kinds){
            await draw(kind,'now');
            out[kind]=[0,1,2,3,4,5].map(i=>Math.max(T.differs('plain'+i,'now'+i),T.differs('canvas','now'+i)));
          }
          return out;
        }"""
        with scene('image') as page:
            page.evaluate('()=>{ T.state.photoAmount=100; }')
            for kind, found in page.evaluate(surfaces, KINDS).items():
                self.assertGreater(min(found), 1, ('they are there without it', kind, found))
            page.evaluate('()=>{ T.state.safe=true; }')
            for kind, found in page.evaluate(surfaces, KINDS).items():
                self.assertLess(max(found), .3, ('safe', kind, found))
            page.evaluate("async()=>{ T.state.safe=false; (await import('./js/projects/projects.js')).queueProject(); }")
            page.emulate_media(reduced_motion='reduce')
            reopen(page)
            page.evaluate(SETUP)
            page.evaluate("""()=>{ T.cut=photo=>{ T.sequence.file=T.state.audioFile;
              T.sequence.cuts=[{time:12,name:'Own',transition:'cut',photo,style:T.captureCurrentStyle()}]; }; }""")
            for kind, found in page.evaluate(surfaces, KINDS).items():
                self.assertLess(max(found), .3, ('reduced', kind, found))

    def test_the_tile_goes_the_way_of_the_cut(self):
        with scene('image') as page:
            page.evaluate(CLOSE)
            for name in ('vertical', 'wide'):
                switch_format(page, name)
                found = page.evaluate("""async()=>{
                  const {renderPhotoCut}=await import('./js/render/preview.js'), {photoChoice}=await import('./js/render/render.js');
                  T.cut('none'); await T.seek(12); T.keep('without');
                  T.cut('pulse'); await T.wait(200); T.keep('playback');
                  const choice=photoChoice(T.sequence.cuts,0);
                  T.view('tile',c=>renderPhotoCut(c,choice,T.captureCurrentStyle(),.5,{format:T.state.format}));
                  // A cut right after another one leaves less time, and gets less.
                  T.sequence.cuts=[{...T.sequence.cuts[0],time:11.76},...T.sequence.cuts];
                  await T.wait(200); T.keep('short');
                  T.view('shortTile',c=>renderPhotoCut(c,photoChoice(T.sequence.cuts,1),T.captureCurrentStyle(),.5,{format:T.state.format}));
                  return {kind:choice.kind,out:choice.out,same:[T.differs('tile','playback'),T.differs('shortTile','short')],
                    seen:T.differs('playback','without'),less:T.differs('short','playback')};
                }""")
                self.assertEqual(found['kind'], 'pulse')
                if name == 'vertical':
                    self.assertTrue(found['out'], 'the camera is close already')
                self.assertLess(max(found['same']), .3, (name, found))
                self.assertGreater(found['seen'], 1.5, (name, found))
                self.assertGreater(found['less'], .3, (name, found))

    def test_a_take_draws_the_photo_from_memory(self):
        """Faster, see inMemory() in assets.js, and the same picture as from the canvases before,
        but for how a browser samples the two. What isn't drawn changes nothing at all."""
        with scene('image') as page:
            page.evaluate("""async()=>{
              const {cameraLayers,buildCustomBg}=await import('./js/render/assets.js');
              const {beginOffline}=await import('./js/export/offline.js'), {inFrame}=await import('./js/core/format.js');
              const {withFormat}=await import('./js/render/render.js'), {state,cv}=T, photo=state.customBgImage;
              const holed=Object.assign(document.createElement('canvas'),{width:photo.width,height:photo.height});
              const x=holed.getContext('2d'); x.drawImage(photo,0,0); x.clearRect(photo.width*.3,photo.height*.3,photo.width*.4,photo.height*.3);
              state.photoAmount=100;
              const layers=name=>inFrame(name,()=>cameraLayers(state.customBgCanvas));
              T.memory=async(see,fit,name,kind)=>{
                state.bgFit=fit; T.cut(kind); buildCustomBg(see?holed:photo);
                await T.seek(12.1); await T.wait(100); T.keep('live');
                const out={most:0,mean:0,sources:[]}, real=CanvasRenderingContext2D.prototype.drawImage;
                await withFormat(name,async()=>{
                  const kept=layers(name), plain={fill:kept.fill,copy:kept.copy,solid:false};
                  const take=await beginOffline({from:11.4,fps:30});
                  try{
                    kept.ready(); const memory={fill:kept.fill,copy:kept.copy,solid:kept.solid}, whole={...memory,solid:false};
                    out.solid=kept.solid;
                    for(let i=0;i<34;i+=i<4?1:3){
                      const data=[];
                      for(const way of [plain,whole,memory]){
                        Object.assign(kept,way);
                        CanvasRenderingContext2D.prototype.drawImage=function(image,...args){
                          if(way===memory && this.canvas===cv) out.sources.push(image===memory.fill?'fill':image===memory.copy?'copy':'soft');
                          return real.call(this,image,...args); };
                        await take.frame(i);
                        CanvasRenderingContext2D.prototype.drawImage=real;
                        data.push(cv.getContext('2d').getImageData(0,0,cv.width,cv.height).data);
                      }
                      // The first few until the browser has settled on how to draw.
                      if(i<4) continue;
                      const [a,b,c]=data;
                      let sum=0;
                      for(let k=0;k<a.length;k++){ out.most=Math.max(out.most,Math.abs(b[k]-c[k])); sum+=Math.abs(a[k]-c[k]); }
                      out.mean=Math.max(out.mean,sum/a.length);
                    }
                    out.bitmaps=[memory.fill,memory.copy].every(layer=>layer instanceof ImageBitmap);
                  }finally{ CanvasRenderingContext2D.prototype.drawImage=real; take.end(); }
                  out.lent=[kept.fill,kept.copy];
                });
                out.closed=out.lent.map(layer=>layer.width===0); delete out.lent;
                // The stage again, drawn from what the take has left.
                await T.seek(5); await T.seek(12.1); T.keep('after'); out.after=T.differs('live','after');
                return out;
              };
            }""")
            for see, fit, name, kind in ((False, 'cover', 'vertical', 'focus'), (False, 'cover', 'wide', 'pulse'),
                                         (False, 'contain', 'vertical', 'focus'), (False, 'contain', 'wide', 'sweep'),
                                         (True, 'cover', 'vertical', 'pulse'), (True, 'contain', 'wide', 'focus')):
                with self.subTest(holes=see, fit=fit, format=name, kind=kind):
                    found = page.evaluate('async args=>T.memory(...args)', [see, fit, name, kind])
                    sources = found.pop('sources')
                    self.assertEqual(found['most'], 0, found)
                    self.assertLess(found['mean'], .6, found)
                    self.assertLess(found['after'], .6, found)
                    self.assertEqual((found['bitmaps'], found['solid']), (True, not see), found)
                    self.assertEqual('fill' in sources, see or fit == 'contain', 'drawn only where it shows')
                    # The project's own format is vertical. Only what was lent is let go.
                    self.assertEqual(found['closed'], [name == 'wide'] * 2, found)

    def test_a_second_try_clears_the_message(self):
        with studio() as page:
            page.evaluate("()=>{ window.__real=OfflineAudioContext.prototype.decodeAudioData; }")
            page.evaluate(BROKEN)
            load_sample(page, 10)
            page.evaluate(SETUP)
            page.evaluate("()=>{ const d=document.querySelector('#director'); d.checked=true; d.dispatchEvent(new Event('change',{bubbles:true})); }")
            told = "document.querySelector('#direction').textContent"
            page.wait_for_function(f"{told}.includes('couldn’t be analysed')")
            page.evaluate("""async()=>{
              OfflineAudioContext.prototype.decodeAudioData=__real;
              await (await import('./js/edit/prepare.js')).prepareTake(); await T.seek(12);
            }""")
            page.wait_for_function(f"{told}.includes('Markers show')")

    def test_a_video_that_comes_too_late_for_an_export(self):
        with scene('image') as page:
            add_video(page)
            found = page.evaluate("""async()=>{
              const {restoreVideo,videoReady,video}=await import('./js/render/videobg.js');
              const {hold}=await import('./js/core/take.js'), file=video.sourceFile, out=[videoReady()];
              const letGo=hold('export');
              restoreVideo(file);
              while(video.readyState<2) await T.wait(20);
              await T.wait(100); out.push(videoReady(),T.state.videoShown);
              letGo(); await T.wait(20); out.push(videoReady(),T.state.videoShown);
              return out;
            }""")
            self.assertEqual(found, [True, False, False, True, True])

    def test_a_video_that_cannot_be_read(self):
        """The clip before it comes back, also in a recording and for an export that waits."""
        bad = {'name': 'bad.mp4', 'mimeType': 'video/mp4', 'buffer': b'nothing'}
        shown = "async()=>T.state.videoShown && (await import('./js/render/videobg.js')).videoReady()"
        with scene('image') as page:
            add_video(page)
            found = page.evaluate("""async()=>{
              const {loadVideo,restoreVideo,videoReady,video}=await import('./js/render/videobg.js');
              const {prepareTake}=await import('./js/edit/prepare.js'), clip=video.sourceFile, song=T.state.audioFile;
              const {prepareDirector,planFor}=await import('./js/audio/director.js');
              loadVideo(new File(['nothing'],'bad.mp4'),()=>{});
              await prepareTake(); const out=[videoReady()];
              // Waiting for a clip must not make it forget the analysis.
              T.state.director=true;
              await prepareDirector(new File([song],'other')); out.push(!!planFor(song));
              restoreVideo(clip); await prepareTake(); out.push(videoReady(),!!planFor(song));
              T.state.director=false;
              return out;
            }""")
            self.assertEqual(found, [True, False, True, True])
            page.click('[data-tool=export]')
            other_ways(page)
            page.click('#recBtn')
            page.wait_for_function(ROLLED)
            page.set_input_files('#vidInput', bad)
            page.wait_for_function("document.querySelector('#vidStatus').textContent.includes('bad.mp4')")
            page.wait_for_function(shown, timeout=5000)
            self.assertTrue(page.locator('#recBtn.recording').count(), 'still recording')
            with page.expect_download():
                page.click('#recBtn')

    def test_a_seeking_video_keeps_its_frame(self):
        """Not the photo under it, which would flash through. Off or removed, no frame stays."""
        with scene() as page:
            add_video(page)
            found = page.evaluate("""async()=>{
              const {renderFrame}=await import('./js/render/render.js');
              const {video,videoReady,restoreVideo}=await import('./js/render/videobg.js');
              const draw=name=>{ renderFrame(performance.now()); T.keep(name); };
              // Draws right after the video was told to seek, before it has the frame.
              const seeking=(t,name,first)=>new Promise(resolve=>{
                T.audio.addEventListener('seeked',()=>{
                  first?.(); const lost=video.readyState<2; draw(name); resolve(lost);
                },{once:true});
                T.audio.currentTime=t;
              });
              T.state.videoBg=false; await T.seek(12); draw('photo');
              T.state.videoBg=true; await T.seek(12.5); draw('video');
              const out={apart:T.differs('photo','video'),lost:0,worst:0};
              // Half the clip apart, and the next one before the last has landed.
              for(let i=0;i<12;i++){
                if(await seeking(13+i*.5,'now')) out.lost++;
                out.worst=Math.max(out.worst,T.differs('now','video'));
              }
              while(!videoReady()) await T.wait(20);
              draw('now'); out.landed=T.differs('now','video');
              out.offLost=await seeking(12,'off',()=>{ T.state.videoBg=false; });
              out.off=T.differs('off','photo');
              // The same file anew: no frame of the one before while it loads.
              T.state.videoBg=true; await T.seek(12.5);
              await seeking(13,'new',()=>restoreVideo(video.sourceFile));
              out.new=T.differs('new','photo');
              while(!videoReady()) await T.wait(20);
              await T.seek(12);
              await seeking(12.5,'gone',()=>restoreVideo(null));
              out.gone=T.differs('gone','photo');
              return out;
            }""")
            self.assertGreater(found['apart'], 5, found)
            self.assertEqual((found['lost'], found['offLost']), (12, True), 'drawn without a frame')
            self.assertLess(max(found['worst'], found['landed']), .6, found)
            self.assertLess(max(found['off'], found['new'], found['gone']), .6, found)

    def test_a_video_is_not_sought_while_it_seeks(self):
        """Or a drag along the timeline shows nothing new. It ends where the audio is."""
        with scene() as page:
            add_video(page)
            found = page.evaluate("""async()=>{
              const {video}=await import('./js/render/videobg.js');
              const own=Object.getOwnPropertyDescriptor(HTMLMediaElement.prototype,'currentTime');
              let started=0, over=0;
              Object.defineProperty(video,'currentTime',{configurable:true,get:()=>own.get.call(video),
                set:t=>{ started++; if(video.seeking) over++; own.set.call(video,t); }});
              await T.seek(10);
              while(video.seeking) await T.wait(20);
              started=over=0;
              // All in one go, so no seek of the video can land in between.
              for(let i=1;i<=20;i++){ T.audio.currentTime=10+i*.45; T.audio.dispatchEvent(new Event('seeked')); }
              const first=started;
              do await T.wait(50); while(T.audio.seeking || video.seeking);
              await T.wait(200);
              delete video.currentTime;
              return {first,started,over,off:Math.abs(video.currentTime-T.audio.currentTime%video.duration)};
            }""")
            self.assertEqual((found['first'], found['over']), (1, 0), found)
            self.assertLessEqual(found['started'], 2, found)
            self.assertLessEqual(found['off'], .35, found)

    def test_a_seek_that_never_lands_is_given_up(self):
        with scene() as page:
            add_video(page)
            found = page.evaluate("""async()=>{
              const {video}=await import('./js/render/videobg.js'), now=performance.now.bind(performance), sets=[];
              await T.seek(10);
              while(video.seeking) await T.wait(20);
              let at=0, late=0;
              Object.defineProperties(video,{seeking:{configurable:true,get:()=>true},
                currentTime:{configurable:true,get:()=>at,set:t=>{ at=t; sets.push(t); }}});
              performance.now=()=>now()+late;
              const ask=()=>T.audio.dispatchEvent(new Event('seeked'));
              const own=Object.getOwnPropertyDescriptor(T.audio,'currentTime');
              Object.defineProperty(T.audio,'currentTime',{configurable:true,get:()=>10.5,set(){}});
              ask(); ask(); const waited=sets.length;
              late=5000; ask(); ask();
              own ? Object.defineProperty(T.audio,'currentTime',own) : delete T.audio.currentTime;
              delete video.seeking; delete video.currentTime; delete performance.now;
              return [waited,sets];
            }""")
            self.assertEqual(found, [0, [.5]])

    def test_a_recording_aims_a_seeking_video_at_its_start(self):
        """Also after the user has moved along the song while it waited."""
        with studio() as page:
            page.evaluate(HELD)
            load_sample(page, 10)
            panel(page)
            upload(page, detail(page))
            page.evaluate(SETUP)
            add_video(page)
            page.evaluate("Object.assign(T.state,{mode:'galaxy',visualiser:true})")
            page.click('[data-tool=export]')
            other_ways(page)
            page.click('#recBtn')
            page.evaluate("""async()=>{
              const {video}=await import('./js/render/videobg.js'), start=MediaRecorder.prototype.start;
              await T.seek(12.5);
              while(video.seeking) await T.wait(20);
              const own=Object.getOwnPropertyDescriptor(HTMLMediaElement.prototype,'currentTime');
              const sets=[own.get.call(video)];
              Object.defineProperties(video,{seeking:{configurable:true,get:()=>true},
                currentTime:{configurable:true,get:()=>sets.at(-1),set:t=>{ sets.push(t); own.set.call(video,t); }}});
              MediaRecorder.prototype.start=function(...args){
                window.__sets=[...sets]; delete video.seeking; delete video.currentTime;
                return start.apply(this,args);
              };
              __open();
            }""")
            page.wait_for_function(ROLLED)
            before, *sets = page.evaluate('__sets')
            self.assertAlmostEqual(before, .5, delta=.05)
            self.assertEqual(sets, [0])
            with page.expect_download():
                page.click('#recBtn')

    def test_an_export_waits_for_a_video_that_seeks(self):
        with scene() as page:
            add_video(page)
            found = page.evaluate("""async()=>{
              const {beginOffline}=await import('./js/export/offline.js');
              const {video,videoReady}=await import('./js/render/videobg.js'), out=[];
              T.state.videoBg=false; await T.offline('photo',20.3,30,0);
              T.state.videoBg=true; await T.offline('video',20.3,30,0);
              const take=await beginOffline({from:20.3,fps:30});
              try{
                for(const stale of [false,true]){
                  video.currentTime=.8;
                  const lost=!videoReady(), done=take.frame(0);
                  // The end of the seek before, and of one of the song's.
                  if(stale) video.dispatchEvent(new Event('seeked'));
                  T.audio.dispatchEvent(new Event('seeked'));
                  await done; T.keep('now');
                  out.push({lost,seeking:video.seeking,off:Math.abs(video.currentTime-.3),differs:T.differs('now','video')});
                }
              }finally{ take.end(); }
              return {apart:T.differs('photo','video'),out};
            }""")
            self.assertGreater(found['apart'], 5, found)
            for each in found['out']:
                self.assertEqual((each['lost'], each['seeking']), (True, False), found)
                self.assertLess(max(each['off'], each['differs']), .05, found)

    def test_a_video_on_top_puts_the_photo_off(self):
        with scene('image', quiet=False) as page:
            page.evaluate("()=>{ T.state.visualiser=true; T.state.card=false; }")
            drawn = """async()=>{
              const {renderScene}=await import('./js/render/preview.js'), style=T.captureCurrentStyle();
              const pair=async(name,draw)=>{
                T.state.visualiser=true; await draw(name+'on',true); T.state.visualiser=false; await draw(name+'off',false);
                T.state.visualiser=true; return T.differs(name+'on',name+'off');
              };
              T.sequence.cuts=[]; await T.seek(12);
              return [await pair('stage',async name=>{ await T.wait(200); T.keep(name); }),
                await pair('live',async name=>T.view(name,T.live)),
                await pair('file',async name=>T.offline(name,12,30,0)),
                await pair('still',async(name,visualiser)=>T.view(name,c=>renderScene(c,{...style,visualiser})))];
            }"""
            self.assertEqual(max(page.evaluate(drawn)[1:]), 0)
            add_video(page)
            self.assertGreater(min(page.evaluate(drawn)), .3)
            self.assertEqual(get(page, 'photoMode'), ['image'], 'the choice is kept')
            self.assertIn('video background is on top', page.inner_text('#photoModeHint'))
            self.assertEqual(page.inner_text('#visualHint'), '')

            page.click('[data-tool=style]')
            page.evaluate('()=>T.seek(12)')
            page.select_option('#nextLook', label='Crystal')
            page.click('#addCut')
            tile = lambda kind, key: page.locator(f'[aria-label="{kind}"] [data-value={key}]')
            self.assertTrue(tile('Transition', 'roll').is_visible())
            self.assertFalse(tile('Photo transition', 'sweep').is_visible())
            moves = page.evaluate("""async()=>{
              const now=T.sequence.cuts, out=[];
              for(const transition of ['roll','cut']){
                T.sequence.cuts=now.map(c=>({...c,transition,photo:'pulse'})); await T.offline(transition,now[0].time+.1,30,0);
              }
              T.sequence.cuts=now; return T.differs('roll','cut');
            }""")
            self.assertGreater(moves, .5, 'the visualiser’s own transition plays')
            page.click('#smartCreate')
            page.wait_for_selector('#ideasDialog[open]')
            self.assertEqual(page.locator('.idea h3').all_inner_texts()[1], 'Kinetic', 'edits of the visualiser')
            page.click('#closeIdeas')
            page.wait_for_selector('#ideasDialog', state='hidden')

            page.click('[data-tool=edit]')
            page.click('#showPhoto')
            self.assertEqual(max(page.evaluate(drawn)[1:]), 0)
            self.assertIn('without the visualiser', page.inner_text('#photoModeHint'))
            self.assertEqual(names(page)[0], 'Video background')
            # Opened again the video covers it once it has loaded.
            page.click('#undoBtn')
            reopen(page)
            page.wait_for_function("document.querySelector('#photoModeHint').textContent.includes('is on top')")

    def test_shake_and_the_copies_for_a_focus_pull(self):
        with scene('image') as page:
            found = page.evaluate("""async()=>{
              const {dyn}=await import('./js/audio/beat.js'), {beginOffline}=await import('./js/export/offline.js');
              T.state.shake=true;
              const strong=()=>{ dyn.shakeAmp=1; }, rects=async(from,fps,n)=>(await T.rects(from,fps,n,strong)).map(r=>r.drawn);
              const a=await rects(12,30,4), b=await rects(12,60,7), c=await rects(11.5,30,19);
              const off=(p,q)=>Math.max(...p.map((v,i)=>Math.abs(v-q[i])));
              return {same:a.map((r,i)=>Math.max(off(r,b[2*i]),off(r,c[15+i]))),moves:off(a[0],a[1])};
            }""")
            self.assertLess(max(found['same']), .01, found)
            self.assertGreater(found['moves'], 1)
            reads = page.evaluate("""async()=>{
              const {buildCustomBg,cameraLayers}=await import('./js/render/assets.js');
              T.state.shake=false;
              buildCustomBg(T.state.customBgImage); await T.wait(2500);
              const real=CanvasRenderingContext2D.prototype.getImageData; let reads=0;
              CanvasRenderingContext2D.prototype.getImageData=function(...args){ reads++; return real.apply(this,args); };
              try{ return [cameraLayers(T.state.customBgCanvas).soft().length,reads]; }
              finally{ CanvasRenderingContext2D.prototype.getImageData=real; }
            }""")
            self.assertEqual(reads, [2, 0], 'there before the first cut asks for them')


if __name__ == '__main__':
    unittest.main()
