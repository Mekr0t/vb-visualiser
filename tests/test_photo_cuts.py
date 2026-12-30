"""An animated background photo and its transitions: python -m unittest tests.test_photo_cuts."""
import unittest
from contextlib import contextmanager

from tests.test_browser import (CLIP, edit_state, load_sample, names, playback, project_action, studio,
                                wait_for_versions)
from tests.test_camera import DETAIL, HAS_PATH, PATH, QUIET, SETUP, detail, reopen
from tests.test_migration import (BACKUP, MANIFEST, MEDIA, RECORD, STORED, app, export, import_backup, live,
                                  media_of, pack, plain, save_version)
from tests.test_photo import colours, get, panel, picture, switch_format, upload

KINDS = ('none', 'sweep', 'focus', 'pulse')
CUTS = "async()=>(await import('./js/edit/looks.js')).sequence.cuts"

# Frames of an export in both formats, small enough to send to another browser profile.
FRAMES = """async times=>{
  const {beginOffline}=await import('./js/export/offline.js'), {withFormat}=await import('./js/render/render.js');
  const c=document.createElement('canvas'), x=c.getContext('2d',{willReadFrequently:true}), out=[];
  c.width=c.height=64;
  for(const format of ['vertical','wide']) await withFormat(format,async()=>{
    const take=await beginOffline({from:0,fps:30});
    try{ for(const t of times){
      await take.frame(Math.round(t*30));
      x.drawImage(document.querySelector('#cv'),0,0,64,64); out.push([...x.getImageData(0,0,64,64).data]);
    } }finally{ take.end(); }
  });
  return out;
}"""

# Whether the Image theme has the colours of the photo that is shown, and which file that is.
SHOWN = """async()=>{
  const {state}=await import('./js/core/state.js'), {extractPalette}=await import('./js/render/palette.js');
  const {THEMES}=await import('./js/core/config.js'), {bg,accents}=extractPalette(state.customBgImage);
  return [[bg,...accents].join()===[THEMES.image.bg,...THEMES.image.accents].join(),
    [bg,...accents].join()===state.imagePalette.join(),state.customBgImage.sourceFile.name];
}"""


# T.look(more): the edit on the stage as an export draws it, during every transition, in the middle of every
# scene and at `more` times. What the visualiser adds, bare edges, and the lyrics' ink: how much, outside the
# frame, on the circle around the point of interest, and how much the visualiser changes behind the words
# (`words`) and in that circle (`subject`), 0..1.
LOOK = """async()=>{
  const {beginOffline}=await import('./js/export/offline.js'), {dyn}=await import('./js/audio/beat.js');
  const {THEMES}=await import('./js/core/config.js'), {cameraLayers}=await import('./js/render/assets.js');
  const {state,sequence,cv}=T, P=CanvasRenderingContext2D.prototype;
  const most=(a,b)=>{ let m=0; for(let i=0;i<a.length;i++) m=Math.max(m,Math.abs(a[i]-b[i])); return m; };
  T.look=async(more=[])=>{
    // During every transition and in the middle of every scene.
    const cuts=sequence.cuts, ends=[0,...cuts.map(c=>c.time),T.audio.duration];
    const times=ends.slice(0,-1).flatMap((t,i)=>[...(i?[t+.1]:[]),(t+ends[i+1])/2]).concat(more);
    const styles=[state,...cuts.map(c=>c.style)], shows=styles.map(s=>s.visualiser), {bg}=THEMES.image;
    const pass=async({colour=bg,visualiser=true,shake=0},each)=>{
      THEMES.image.bg=colour;
      styles.forEach((s,i)=>{ s.visualiser=visualiser && shows[i]; });
      const take=await beginOffline({from:0,fps:30});
      try{
        // Three to begin with, until the browser has settled on how to draw.
        for(const [i,t] of [times[0],times[0],times[0],...times].entries()){
          if(shake) Object.assign(dyn,{shakeAmp:shake,pulse:shake});
          await take.frame(Math.round(t*30));
          const {data}=cv.getContext('2d').getImageData(0,0,cv.width,cv.height);
          if(i>2) each(data,i-3);
        }
      }finally{ take.end(); THEMES.image.bg=bg; styles.forEach((s,i)=>{ s.visualiser=shows[i]; }); }
    };
    const plain=[], out={visual:[],bare:0,ink:0,outside:[],covered:0,words:0,subject:0}, still=[];
    await pass({visualiser:false,shake:1,colour:'#00ff00'},d=>plain.push(d));
    await pass({visualiser:false,shake:1,colour:'#ff00ff'},(d,i)=>{ out.bare=Math.max(out.bare,most(d,plain[i])); });
    await pass({shake:1,colour:'#00ff00'},(d,i)=>out.visual.push(most(d,plain[i])));

    // The lyrics' ink, and the circle around the point where the camera has it.
    const real={fillText:P.fillText,strokeText:P.strokeText,drawImage:P.drawImage};
    let ink=[], photo=null;
    const layers=cameraLayers(state.customBgCanvas), {part,room}=layers;
    for(const name of ['fillText','strokeText']) P[name]=function(text,x,y,...rest){
      if(this.canvas===cv && this.textAlign==='center'){
        const m=this.measureText(text), t=this.getTransform(), o=name==='strokeText'?this.lineWidth/2:0;
        ink.push([t.a*(x-m.actualBoundingBoxLeft-o)+t.e,t.d*(y-m.actualBoundingBoxAscent-o)+t.f,
          t.a*(x+m.actualBoundingBoxRight+o)+t.e,t.d*(y+m.actualBoundingBoxDescent+o)+t.f]);
      }
      return real[name].call(this,text,x,y,...rest);
    };
    P.drawImage=function(image,...a){
      if(image===layers.copy){ const m=this.getTransform(); photo=[m.a*a[0]+m.e,m.d*a[1]+m.f,m.a*a[2]/part.w]; }
      return real.drawImage.call(this,image,...a);
    };
    try{ await pass({visualiser:false},(data,i)=>{
      const [x,y,k]=photo, cx=x+(room.focus[0]-part.x)*k, cy=y+(room.focus[1]-part.y)*k, r=room.radius*k;
      out.ink+=ink.length;
      for(const [x0,y0,x1,y1] of ink){
        if(x0<0 || y0<0 || x1>cv.width || y1>cv.height) out.outside.push([x0,y0,x1,y1]);
        const dx=cx-Math.min(x1,Math.max(x0,cx)), dy=cy-Math.min(y1,Math.max(y0,cy));
        if(Math.hypot(dx,dy)<r) out.covered++;
      }
      still[i]={data,boxes:ink,circle:[cx,cy,r]};
      ink=[];
    }); }finally{ Object.assign(P,real); }
    // The same frames with the visualiser: where it changes a pixel by more than a faint glow.
    if(shows.some(Boolean)) await pass({},(data,i)=>{
      const {data:plain,boxes,circle:[cx,cy,r]}=still[i];
      const share=(x0,y0,x1,y1,inside=()=>true)=>{
        let n=0, on=0;
        for(let y=Math.max(0,Math.ceil(y0));y<Math.min(cv.height,y1);y+=3) for(let x=Math.max(0,Math.ceil(x0));x<Math.min(cv.width,x1);x+=3) if(inside(x,y)){
          const p=(y*cv.width+x)*4; n++;
          if(Math.max(...[0,1,2].map(k=>Math.abs(data[p+k]-plain[p+k])))>24) on++;
        }
        return n?on/n:0;
      };
      for(const box of boxes) out.words=Math.max(out.words,share(...box));
      out.subject=Math.max(out.subject,share(cx-r,cy-r,cx+r,cy+r,(x,y)=>Math.hypot(x-cx,y-cy)<r));
    });
    return {...out,shows:shows.some(Boolean),scenes:styles.length};
  };
}"""


def apart(a, b):
    """The mean difference of the two most different of these frames, 0..255."""
    return max(sum(abs(p - q) for p, q in zip(x, y)) / len(x) for x, y in zip(a, b, strict=True))


def animate(page, mode):
    page.click(f'#photoSeg [data-photo={mode}]')
    if mode != 'off':
        page.wait_for_function(HAS_PATH)


@contextmanager
def scene(mode='off', quiet=True):
    with studio() as page:
        load_sample(page, 10)
        panel(page)
        upload(page, detail(page))
        if quiet:
            page.evaluate(QUIET)
        page.evaluate(SETUP)
        page.evaluate("""()=>{
          T.cut=(photo,more={})=>{
            T.sequence.file=T.state.audioFile;
            T.sequence.cuts=[{time:12,name:'Own',transition:'cut',...(photo && {photo}),
              style:{...T.captureCurrentStyle(),visualiser:T.state.visualiser},...more}];
          };
        }""")
        if mode != 'off':
            animate(page, mode)
        yield page


class PhotoCutTests(unittest.TestCase):
    def test_every_way_of_drawing_an_effect_agrees(self):
        with scene('image') as page:
            for name in ('vertical', 'wide'):
                switch_format(page, name)
                pictures = page.evaluate("""async kinds=>{
                  const out={};
                  T.cut('none'); await T.seek(12.2); T.keep('plain');
                  for(const kind of kinds){
                    T.cut(kind);
                    await T.seek(5); await T.seek(12.2); T.keep('stage');
                    T.view('live',T.live); T.view('draft',T.draft);
                    for(const fps of [30,60]){ await T.offline('full'+fps,0,fps,12.2*fps); await T.offline('part'+fps,11,fps,1.2*fps); }
                    const seen=T.differs('stage','plain');
                    // Played up to a moment, then asked again.
                    await T.seek(11.6); await T.audio.play();
                    while(T.audio.currentTime<11.95) await T.wait(5);
                    T.audio.pause(); await T.wait(300);
                    T.keep('played'); const t=T.audio.currentTime;
                    await T.offline('again',t,30,0);
                    out[kind]={same:['live','draft','full30','full60','part30','part60'].map(k=>T.differs('stage',k))
                      .concat(T.differs('played','again')),seen};
                    // Gone at the ends of the window.
                    await T.seek(12.53); T.keep('after'); T.cut('none'); await T.wait(150); T.keep('calm');
                    out[kind].after=T.differs('after','calm');
                  }
                  return out;
                }""", KINDS)
                for kind, found in pictures.items():
                    self.assertLess(max(found['same']), .6, (name, kind, found))
                    self.assertLess(found['after'], .3, (name, kind, found))
                    if kind == 'none':
                        self.assertLess(found['seen'], .3)
                    else:
                        self.assertGreater(found['seen'], 1.5, (name, kind, found))

            # Without the camera too, and never in Safe mode.
            switch_format(page, 'vertical')
            still = page.evaluate("""async kinds=>{
              T.state.photoMove=false;
              T.cut('none'); await T.seek(12.1); T.keep('plain');
              const out=[];
              for(const kind of kinds.slice(1)){ T.cut(kind); await T.wait(150); T.keep('now'); out.push(T.differs('plain','now')); }
              T.state.safe=true;
              for(const kind of kinds.slice(1)){ T.cut(kind); await T.wait(150); T.keep('safe'); T.prerendered('canvas');
                out.push(-T.differs('safe','canvas')); }
              return out;
            }""", KINDS)
            self.assertGreater(min(still[:3]), 1.5, still)
            self.assertEqual([abs(v) for v in still[3:]], [0, 0, 0])

    def test_off_draws_as_before(self):
        with scene() as page:
            found = page.evaluate("""async()=>{
              await T.seek(12.1);
              T.cut('pulse'); await T.wait(150); T.keep('still'); T.prerendered('canvas');
              const out=[T.differs('still','canvas')];
              T.state.visualiser=true; T.cut(undefined,{transition:'roll'}); await T.offline('a',12.1,30,0);
              T.cut('pulse',{transition:'roll'}); await T.offline('b',12.1,30,0);
              T.state.visualiser=false; T.cut('pulse',{transition:'roll'}); await T.offline('c',12.1,30,0);
              return out.concat(T.differs('a','b'),T.differs('b','c'));
            }""")
            self.assertEqual(found[:2], [0, 0])
            self.assertGreater(found[2], .5, 'the visualiser and its transition are there')
            page.click('[data-tool=style]')
            page.evaluate("async()=>{ await T.seek(5); await T.seek(13); }")
            self.assertTrue(page.is_visible('#cutSettings [data-value=roll]'))
            self.assertFalse(page.is_visible('#cutSettings [data-value=sweep]'))
            self.assertEqual(page.evaluate(PATH), None, 'and nothing is analysed for it')

    def test_animate_image_keeps_the_visualiser_away(self):
        with scene('image', quiet=False) as page:
            page.evaluate("""()=>{
              // How much of a frame is the visualiser's, during a transition and after it.
              T.visual=async()=>{
                const {beginOffline}=await import('./js/export/offline.js');
                const {state,sequence}=T, cuts=sequence.cuts, was=state.visualiser, found=[];
                for(const t of [6,12.1,14]){
                  await T.offline('with',t,30,0);
                  state.visualiser=false;
                  sequence.cuts=cuts.map(c=>({...c,style:{...c.style,visualiser:false}}));
                  await T.offline('without',t,30,0);
                  state.visualiser=was; sequence.cuts=cuts;
                  found.push(T.differs('with','without'));
                }
                return Math.max(...found);
              };
            }""")
            visual = lambda: page.evaluate('T.visual()')
            page.click('[data-tool=style]')
            page.get_by_role('button', name='Black Hole', exact=True).click()
            self.assertEqual(visual(), 0, 'after a preset')
            page.evaluate("""async()=>{
              const {presets}=await import('./js/edit/looks.js');
              T.cut('none',{transition:'dive',style:{...T.captureCurrentStyle(),...presets.get('Silk')}}); await T.seek(12.1);
            }""")
            self.assertEqual(visual(), 0, 'during a transition')
            page.click('#undoBtn')
            self.assertEqual(visual(), 0, 'after undo')
            self.assertEqual(get(page, 'visualiser', 'photoMode'), [True, 'image'], 'the styles stay as they are')
            page.click('[data-tool=edit]')
            self.assertIn('Animate Image', page.inner_text('#visualHint'))
            self.assertIn('inert', page.get_attribute('#modeSeg', 'class'))

            # Never an empty stage: without the photo the visualiser is back, and the panel says why.
            page.locator('label:has(#tCustomBg)').click()
            self.assertGreater(visual(), .5)
            self.assertEqual(page.inner_text('#visualHint'), '')
            self.assertIn('Waits until Custom background is on', page.inner_text('#photoModeHint'))
            page.locator('label:has(#tCustomBg)').click()
            self.assertEqual(visual(), 0)
            animate(page, 'both')
            self.assertGreater(visual(), .5)
            animate(page, 'image')

            reopen(page)
            page.evaluate(SETUP)
            self.assertEqual(get(page, 'visualiser', 'photoMode'), [True, 'image'])
            self.assertEqual(page.evaluate("""async()=>{
              await T.offline('with',9,30,0); T.state.visualiser=false; await T.offline('without',9,30,0);
              T.state.visualiser=true; return T.differs('with','without')}"""), 0, 'after reopening')

    def test_controls(self):
        with studio() as page:
            # A photo can be composed and animated before there is a song.
            page.click('[data-space=studio]')
            page.click('[data-tool=edit]')
            page.evaluate("document.querySelectorAll('#console details').forEach(d=>{d.open=true})")
            upload(page, detail(page, 600, 800))
            animate_first = lambda: page.click('#photoSeg [data-photo=image]')
            animate_first()
            self.assertIn('Add a song', page.inner_text('#photoModeHint'))
            page.click('#photoSeg [data-photo=off]')
            page.evaluate("document.querySelector('#startSample').click()")
            page.wait_for_selector('#player.loaded')
            page.evaluate("async()=>{const {audio}=await import('./js/audio/audio.js'); audio.pause(); audio.currentTime=10}")
            page.click('[data-tool=edit]')
            page.evaluate("async()=>{(await import('./js/core/state.js')).state.photoMove=false; }")
            page.locator('label:has(#tShake)').click()

            animate(page, 'image')
            self.assertEqual((get(page, 'photoMode', 'photoMove'), names(page)[0]), (['image', True], 'Photo animation'))
            self.assertTrue(page.is_checked('#tMove'))
            self.assertNotIn('Add a song', page.inner_text('#photoModeHint'))
            page.click('#undoBtn')
            self.assertEqual(get(page, 'photoMode', 'photoMove'), ['off', False])
            self.assertEqual(page.get_attribute('#photoSeg [data-photo=off]', 'aria-pressed'), 'true')
            page.click('#redoBtn')
            # The camera can be off on its own, and stays so between the two kinds.
            page.locator('label:has(#tMove)').click()
            animate(page, 'both')
            self.assertEqual(get(page, 'photoMode', 'photoMove'), ['both', False])

            # One value behind the two switches for the lyrics. Their timings stay.
            lines = page.evaluate("async()=>(await import('./js/lyrics/lyrics.js')).lyr.lines")
            both = lambda: (get(page, 'lyrics')[0], page.is_checked('#tLyrics'), page.is_checked('#tPhotoLyrics'))
            page.locator('label:has(#tPhotoLyrics)').click()
            self.assertEqual((both(), names(page)[0]), ((False,) * 3, 'Show lyrics'))
            page.click('#undoBtn')
            self.assertEqual(both(), (True,) * 3)
            page.locator('#photoSeg [data-photo=both]').focus()
            page.keyboard.press('l')
            self.assertEqual(both(), (False,) * 3)
            self.assertEqual(page.evaluate("async()=>(await import('./js/lyrics/lyrics.js')).lyr.lines"), lines)

            # An export makes the path it goes by, although the camera is off.
            self.assertTrue(page.evaluate("""async()=>{
              const {state}=await import('./js/core/state.js'); state.photoPath=null;
              const take=await (await import('./js/export/offline.js')).beginOffline(); take.end();
              return !!state.photoPath?.parts;
            }"""))

            # A video covers the photo, and with it the visualiser is back.
            clip = bytes(page.evaluate(CLIP, '#205030'))
            page.set_input_files('#vidInput', {'name': 'clip.mp4', 'mimeType': 'video/mp4', 'buffer': clip})
            page.wait_for_selector('#showPhoto')
            page.wait_for_timeout(500)
            page.evaluate(SETUP)
            covered = page.evaluate("""async()=>{
              const style={...T.captureCurrentStyle(),visualiser:false}, shots=[];
              for(const photo of ['none','sweep','pulse']){
                T.sequence.cuts=[{time:12,name:'Own',transition:'cut',photo,style}];
                await T.offline(photo,12,30,0);
              }
              return [T.differs('none','sweep'),T.differs('none','pulse')];
            }""")
            self.assertLess(max(covered), .1)
            self.assertIn('video background is on top', page.inner_text('#photoModeHint'))

    def test_tiles(self):
        with scene('image') as page:
            page.click('[data-tool=style]')
            page.evaluate("()=>T.seek(12)")
            page.select_option('#nextLook', label='Crystal')
            page.click('#addCut')
            tile = lambda key: page.locator(f'[aria-label="Photo transition"] [data-value={key}]')
            old = page.locator('[aria-label="Transition"]')
            self.assertFalse(old.is_visible(), 'the visualiser’s have no place here')
            self.assertFalse(page.locator('label[for=transition]').is_visible())
            page.wait_for_function("""document.querySelector('[aria-label="Photo transition"] [data-value=auto]')
                .innerText.includes('Auto · ')""")
            self.assertEqual(tile('auto').get_attribute('aria-checked'), 'true')
            self.assertNotIn('photo', page.evaluate(CUTS)[0])
            drawn = lambda: page.evaluate("""()=>[...document.querySelectorAll('[aria-label="Photo transition"] canvas')]
                .slice(1).map(c=>c.toDataURL())""")
            for _ in range(40):
                if len(set(drawn())) == 4:
                    break
                page.wait_for_timeout(100)
            self.assertEqual(len(set(drawn())), 4, 'every effect looks different')

            tile('sweep').click()
            self.assertEqual((page.evaluate(CUTS)[0]['photo'], names(page)[0]), ('sweep', 'Photo transition'))
            page.keyboard.press('ArrowRight')
            self.assertEqual(page.evaluate(CUTS)[0]['photo'], 'focus')
            self.assertEqual(page.evaluate('document.activeElement.dataset.value'), 'focus')
            tile('pulse').hover()
            page.wait_for_selector('[data-value=pulse][data-animating]')
            page.click('#undoBtn')
            self.assertEqual(tile('sweep').get_attribute('aria-checked'), 'true')

            # It stays with the cut through a new style, a move and another cut.
            page.get_by_role('button', name='Silk', exact=True).click()
            page.locator('#sceneLane button').nth(1).press('ArrowRight')
            page.evaluate("()=>T.seek(20)")
            page.click('#addCut')
            cuts = page.evaluate(CUTS)
            self.assertEqual([(c['name'], c.get('photo')) for c in cuts], [('Silk', 'sweep'), ('Crystal', None)])
            stored = page.evaluate("Object.entries(localStorage).find(([k])=>k.startsWith('vb.cuts'))[1]")
            self.assertIn('"photo":"sweep"', stored)

            # Beside the other kind both are offered, and two strong movements don't meet.
            page.click('[data-tool=edit]')
            page.evaluate("async()=>{(await import('./js/core/state.js')).state.visualiser=true}")
            animate(page, 'both')
            page.click('[data-tool=style]')
            self.assertTrue(old.is_visible() and tile('pulse').is_visible())
            page.wait_for_function("document.querySelector('#transitionNote').textContent.includes('Light sweep')")
            old.locator('[data-value=cut]').click()
            page.wait_for_function("document.querySelector('#transitionNote').hidden")
            same = page.evaluate("""async()=>{
              const style={...T.captureCurrentStyle(),visualiser:true}, out=[];
              for(const [name,photo,transition] of [['a','pulse','roll'],['b','sweep','roll'],['c','pulse','cut'],['d','sweep','cut']]){
                T.sequence.cuts=[{time:12,name:'Own',transition,photo,style}]; await T.offline(name,12.1,30,0);
              }
              return [T.differs('a','b'),T.differs('c','d')];
            }""")
            self.assertEqual(same[0], 0)
            self.assertGreater(same[1], 1)
            animate_off = lambda: (page.click('[data-tool=edit]'), page.click('#photoSeg [data-photo=off]'),
                                   page.click('[data-tool=style]'))
            animate_off()
            self.assertTrue(old.is_visible())
            self.assertFalse(tile('pulse').is_visible())

    def test_smart_create(self):
        with scene(quiet=False) as page:
            page.locator('#focusPad').click(position={'x': 60, 'y': 180})
            page.click('#textSeg [data-place=top]')
            page.locator('label:has(#tShade)').click()
            composition = ('focus', 'focusSize', 'textVertical', 'textWide', 'shadeVertical', 'shadeWide', 'bgX', 'bgY')
            composed = get(page, *composition)
            for mode in ('image', 'both'):
                for lyrics in (True, False):
                    for name in ('vertical', 'wide'):
                        with self.subTest(mode=mode, lyrics=lyrics, format=name):
                            page.click('[data-tool=edit]')
                            animate(page, mode)
                            if get(page, 'lyrics')[0] != lyrics:
                                page.locator('label:has(#tPhotoLyrics)').click()
                            switch_format(page, name)
                            page.fill('#photoAmount', '33')
                            everything = lambda: (edit_state(page), get(page, 'photoMode', 'photoMove', 'photoAmount'))
                            before, position = everything(), playback(page)
                            page.click('[data-tool=style]')
                            page.click('#smartCreate')
                            page.wait_for_selector('#ideasDialog[open]')
                            self.assertEqual(page.locator('.idea h3').all_inner_texts(), ['Cinematic', 'Dynamic', 'Minimal'])
                            page.wait_for_function("document.querySelector('#ideasPlay').textContent==='Pause'")
                            page.keyboard.press('Space')
                            page.wait_for_timeout(300)
                            shots = page.locator('.idea canvas').evaluate_all('all=>all.map(c=>c.toDataURL())')
                            self.assertEqual(len(set(shots)), 3)
                            page.click('#closeIdeas')
                            page.wait_for_selector('#ideasDialog', state='hidden')
                            self.assertEqual((everything(), playback(page)[0]), (before, position[0]), 'cancelled')

                            page.click('#smartCreate')
                            page.wait_for_selector('#ideasDialog[open]')
                            page.locator('.ideaUse').nth(1).click()
                            page.wait_for_selector('#ideasDialog', state='hidden')
                            after = everything()
                            style, cuts = after[0]['style'], after[0]['cuts']
                            self.assertFalse(after[0]['director'])
                            self.assertEqual(after[1][:2], [mode, True])
                            self.assertNotEqual(after[1][2], 33)
                            self.assertTrue(cuts and all('photo' in cut for cut in cuts))
                            styles = [style, *(cut['style'] for cut in cuts)]
                            self.assertEqual({s['theme'] for s in styles}, {'image'})
                            self.assertEqual(any(s['visualiser'] for s in styles), mode == 'both')
                            self.assertEqual(get(page, *composition), composed)
                            self.assertEqual(names(page), ('Smart Create', None))
                            page.click('#undoBtn')
                            self.assertEqual(everything(), before)
                            page.click('#redoBtn')
                            self.assertEqual(everything(), after)
                            page.click('#undoBtn')

    def drawn_proposals(self, mode):
        """Every proposal, with and without lyrics in both formats, applied and looked at as an export draws it."""
        with scene(quiet=False) as page:
            page.locator('#focusPad').click(position={'x': 118, 'y': 88})        # to the right, above the middle
            page.fill('#focusSize', '15')
            for name, place in (('wide', 'left'), ('vertical', 'bottom')):
                switch_format(page, name)
                page.click(f'#textSeg [data-place={place}]')
            animate(page, mode)
            page.evaluate(LOOK)
            for lyrics in (True, False):
                for name in ('vertical', 'wide'):
                    page.click('[data-tool=edit]')
                    if get(page, 'lyrics')[0] != lyrics:
                        page.locator('label:has(#tPhotoLyrics)').click()
                    switch_format(page, name)
                    for i, idea in enumerate(('Cinematic', 'Dynamic', 'Minimal')):
                        with self.subTest(mode=mode, lyrics=lyrics, format=name, idea=idea):
                            page.click('[data-tool=style]')
                            page.click('#smartCreate')
                            page.wait_for_selector('#ideasDialog[open]')
                            page.locator('.ideaUse').nth(i).click()
                            page.wait_for_selector('#ideasDialog', state='hidden')
                            self.assertEqual(get(page, 'photoMode', 'lyrics', 'format'), [mode, lyrics, name])
                            found = page.evaluate('T.look()')
                            if mode == 'image':
                                self.assertEqual(max(found['visual']), 0, found)
                            else:
                                self.assertTrue(found['shows'])
                                self.assertGreater(max(found['visual']), 40, found)
                            self.assertEqual((found['bare'], found['outside'], found['covered']), (0, [], 0), found)
                            self.assertEqual(found['ink'] > 0, lyrics, found)
                            page.click('#undoBtn')

    def test_every_proposal_drawn_with_animate_image(self):
        self.drawn_proposals('image')

    def test_every_proposal_drawn_with_image_and_visualizer(self):
        self.drawn_proposals('both')

    def test_the_preview_is_what_gets_applied(self):
        with scene('image') as page:
            page.evaluate("""async()=>{
              const {renderDraft}=await import('./js/render/preview.js');
              window.shown=idea=>canvas=>renderDraft(canvas,{...idea,director:false});
            }""")
            differs = page.evaluate("""async()=>{
              const {propose}=await import('./js/edit/arrange.js'), {photoBrief}=await import('./js/ui/focus.js');
              const {songLines}=await import('./js/ui/sections.js'), D=T.audio.duration;
              const kinds=[['verse',0,.4],['chorus',12,.9],['verse',24,.4]];
              const sections=kinds.map(([kind,start,power],i)=>({kind,start,end:kinds[i+1]?.[1]??D,power,group:i%2,label:kind,vocal:null}));
              const list=propose({plan:{duration:D,hits:[]},structure:{bpm:120,sections},lines:songLines(),photo:photoBrief()});
              const out=[];
              for(const idea of list){
                // Grain is another noise every time.
                for(const {style} of [idea.base,...idea.cuts]) style.fxGrain=0;
                await T.seek(12.1); T.view('shown',shown(idea));
                Object.assign(T.state,idea.base.style,{photoMove:true,photoAmount:idea.amount});
                T.sequence.file=T.state.audioFile; T.sequence.cuts=idea.cuts;
                await T.wait(200); T.keep('stage'); out.push(T.differs('shown','stage'));
              }
              return out;
            }""")
            self.assertLess(max(differs), .6, differs)

    def test_projects_keep_the_animation(self):
        with scene('both') as page:
            page.evaluate("""async()=>{ T.cut('pulse'); (await import('./js/projects/projects.js')).queueProject(); }""")
            path = page.evaluate(PATH)
            self.assertTrue(path['parts'])

            def restored():
                page.wait_for_selector('#player.loaded')
                page.wait_for_function("!document.querySelector('#photoCtl').hidden")
                self.assertEqual(get(page, 'photoMode', 'photoMove', 'photoPath'), ['both', True, path])
                self.assertEqual([c['photo'] for c in page.evaluate(CUTS)], ['pulse'])
                self.assertEqual(page.get_attribute('#photoSeg [data-photo=both]', 'aria-pressed'), 'true')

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
            page.click('#projectsBtn')
            project_action(page, 'Duplicate')
            page.wait_for_function("document.querySelector('#projectName').value.endsWith('copy')")
            restored()

    def test_a_photo_comes_back_with_all_that_belongs_to_it(self):
        keys = ('focus', 'focusSize', 'textVertical', 'textWide', 'shadeVertical', 'shadeWide', 'bgFit', 'bgZoom',
                'bgX', 'bgY', 'imagePalette', 'theme', 'photoMode', 'photoMove', 'photoAmount', 'photoPath')
        everything = lambda page: (get(page, *keys), colours(page, 'image'), page.evaluate(SHOWN), page.evaluate(CUTS))
        with scene(quiet=False) as page:
            upload(page, picture(page, '#c03020', '#e0a020', 900, 1200), 'first.png')
            page.click('[data-theme=image]')
            page.locator('#focusPad').click(position={'x': 120, 'y': 60})
            page.fill('#bgZoom', '150')
            page.click('#textSeg [data-place=top]')
            page.locator('label:has(#tShade)').click()
            animate(page, 'both')
            page.fill('#photoAmount', '80')
            page.click('[data-tool=style]')
            page.evaluate("()=>T.seek(12)")
            page.click('#addCut')
            page.locator('[aria-label="Photo transition"] [data-value=pulse]').click()
            page.click('[data-tool=edit]')
            first, frames = everything(page), page.evaluate(FRAMES, [6, 12.1])
            self.assertEqual(first[2], [True, True, 'first.png'])
            save_version(page)

            upload(page, picture(page, '#2030c0', '#20a0c0', 1600, 700), 'second.png')
            self.assertEqual(get(page, 'focus', 'photoMode', 'photoPath'), [[], 'both', first[0][-1]])
            page.locator('#focusPad').click(position={'x': 30, 'y': 40})
            page.click('#bgFitSeg [data-fit=contain]')
            page.click('#textSeg [data-place=bottom]')
            page.fill('#photoAmount', '25')
            second, others = everything(page), page.evaluate(FRAMES, [6, 12.1])
            self.assertEqual(second[2], [True, True, 'second.png'])
            self.assertGreater(apart(frames, others), 10)

            for wanted, picture_then, button, done in ((first, frames, '#undoBtn', 1), (second, others, '#redoBtn', None)):
                for _ in range(5):
                    page.click(button)
                    self.assertTrue(all(page.evaluate(SHOWN)[:2]), 'the colours are those of the picture, all the way')
                self.assertEqual(names(page)[1], 'Background image' if done else None)
                self.assertEqual(everything(page), wanted)
                self.assertLess(apart(page.evaluate(FRAMES, [6, 12.1]), picture_then), .3)

            page.click('#projectsBtn')
            project_action(page, 'History')
            page.locator('.versions li button').last.click()
            page.wait_for_function("document.querySelector('#projectName').value.endsWith('restored')")
            page.wait_for_selector('#player.loaded')
            self.assertEqual(everything(page), first)
            self.assertLess(apart(page.evaluate(FRAMES, [6, 12.1]), frames), .3)

    def test_everything_new_in_a_clean_profile(self):
        """A project of v1.0 with all of v1.1 added, through a backup into another browser profile."""
        with app() as one:
            page = one.profile()
            import_backup(page, BACKUP)
            page.click('[data-tool=edit]')
            page.evaluate("document.querySelectorAll('#console details').forEach(d=>{d.open=true})")

            def compose(size, focus, places, mode, amount, kinds):
                upload(page, detail(page, *size), f'{mode}.png')
                page.click('[data-theme=image]')
                page.locator('#focusPad').click(position=focus)
                for name, place in zip(('wide', 'vertical'), places):
                    switch_format(page, name)
                    page.click(f'#textSeg [data-place={place}]')
                    page.locator('label:has(#tShade)').click()
                page.click(f'#photoSeg [data-photo={mode}]')
                page.wait_for_function(HAS_PATH)
                page.fill('#photoAmount', str(amount))
                page.evaluate("""async kinds=>{
                  const {sequence}=await import('./js/edit/looks.js');
                  sequence.cuts=sequence.cuts.map((cut,i)=>({...cut,photo:kinds[i%kinds.length]}));
                }""", kinds)
                page.locator('#lyricLane button').first.click()
                page.click('#lineLater')
                page.click('[data-tool=edit]')
                return page.evaluate(FRAMES, times)

            times = [cut['time'] + .1 for cut in RECORD['current']['cuts']] + [2]
            before = compose((600, 800), {'x': 40, 'y': 60}, ('left', 'top'), 'both', 70, ['pulse', 'sweep'])
            save_version(page)
            now = compose((1400, 600), {'x': 150, 'y': 30}, ('right', 'center'), 'image', 35, ['focus', 'none', 'auto'])
            self.assertGreater(apart(before, now), 5)
            data = export(page)
            stored = page.evaluate(STORED)
            doc, = stored['docs']
            versions = len(RECORD['history'])
            self.assertGreater(len(doc['history']), versions)
            self.assertEqual([plain(e) for e in doc['history'][-versions:]], [plain(one.entry(e)) for e in RECORD['history']])
            self.assertNotEqual(doc['current']['lyrics']['lines'], RECORD['current']['lyrics']['lines'])
            self.assertEqual([c['time'] for c in doc['current']['cuts']], [c['time'] for c in RECORD['current']['cuts']])
            for key, value in {'photoMode': 'image', 'photoAmount': 35, 'textWide': 'right', 'textVertical': 'center',
                               'shadeWide': True}.items():
                self.assertEqual(doc['current']['options'][key], value)

            other = one.profile()
            import_backup(other, data)
            again = other.evaluate(STORED)
            copied, = again['docs']
            for was, entry in zip([doc['current'], *doc['history']], [copied['current'], *copied['history']], strict=True):
                self.assertEqual(plain(entry), plain(was))
                self.assertEqual(media_of(again, entry), media_of(stored, was))
            for key in ('cuts', 'lines'):
                self.assertEqual(live(other)[key], live(page)[key])
            self.assertEqual(other.evaluate(SHOWN), [True, True, 'image.png'])
            self.assertLess(apart(other.evaluate(FRAMES, times), now), .3)
            # And the version before, with the other photo.
            other.click('#projectsBtn')
            project_action(other, 'History')
            other.locator('.versions li button').first.click()
            other.wait_for_function("document.querySelector('#projectName').value.endsWith('restored')")
            other.wait_for_selector('#player.loaded')
            self.assertEqual(other.evaluate(SHOWN), [True, True, 'both.png'])
            self.assertLess(apart(other.evaluate(FRAMES, times), before), .3)

    def test_a_transition_on_every_kind_of_crop(self):
        """Close up, a wide photo and Fit whole: no jump, no bare edge, and the shade stays put."""
        with scene('image') as page:
            page.evaluate("""async()=>{
              const {THEMES}=await import('./js/core/config.js'), {dyn}=await import('./js/audio/beat.js');
              const {beginOffline}=await import('./js/export/offline.js'), {buildCustomBg}=await import('./js/render/assets.js');
              const {lyr}=await import('./js/lyrics/lyrics.js'), {state,cv}=T, bg=THEMES.image.bg;
              Object.assign(state,{photoAmount:100,lyrics:true,theme:'image',textVertical:'top',textWide:'top'});
              lyr.offsetMs=-6000;                    // between two lines, sung all the same
              const times=[11.45,11.65,12,12.3];
              // Every moment in each of these ways. In one take, after a few frames: reading them back
              // makes the browser draw in another way, a little different at hard edges. `each` gets the
              // pictures of one moment.
              const drawn=async(ways,each)=>{
                const take=await beginOffline({from:0,fps:60});
                try{
                  for(const [n,t] of [times[0],times[0],...times].entries()){
                    const pictures=[];
                    for(const way of ways){
                      way(); await take.frame(Math.round(t*60));
                      pictures.push(cv.getContext('2d').getImageData(0,0,cv.width,cv.height).data);
                    }
                    if(n>1) each(...pictures);
                  }
                }finally{ take.end(); }
              };
              const most=(a,b)=>{ let m=0; for(let k=0;k<a.length;k++) m=Math.max(m,Math.abs(a[k]-b[k])); return m; };
              const shade=on=>Object.assign(state,{shadeVertical:on,shadeWide:on});
              T.crop=async kind=>{
                const out={kind,jumps:[]}, photo=state.customBgImage;
                T.cut('none'); const none=T.sequence.cuts;
                T.cut(kind); const cuts=T.sequence.cuts;
                // Seams at 2000 frames a second: the ends of the window and the cut itself.
                for(const at of [11.48,12,12.52]){
                  const all=await T.rects(at-.00125,2000,6);
                  for(let i=1;i<all.length;i++) out.jumps.push(Math.max(...all[i].at.map((v,k)=>Math.abs(v-all[i-1].at[k]))));
                }
                const shaken=colour=>()=>{ state.fxZoom=100; THEMES.image.bg=colour; Object.assign(dyn,{shakeAmp:1,pulse:1}); };
                const calm=on=>()=>{ state.fxZoom=0; THEMES.image.bg=bg; Object.assign(dyn,{shakeAmp:0,pulse:0}); shade(on); };
                // How much of the light the shade and the fade let through, while the photo does its thing.
                let first=null, off=0, seen=0, there=0; out.bare=0;
                await drawn([shaken('#00ff00'),shaken('#ff00ff'),calm(false),calm(true)],(green,pink,lit,dark)=>{
                  out.bare=Math.max(out.bare,most(green,pink));
                  const through=[];
                  for(let p=0;p<lit.length;p+=52) through.push(lit[p]>40 ? dark[p]/lit[p] : NaN);
                  first??=through;
                  through.forEach((v,k)=>{ if(v>=0 && first[k]>=0){ off+=Math.abs(v-first[k]); there+=1-v; seen++; } });
                });
                Object.assign(out,{off:off/seen,there:there/seen});
                if(kind!=='sweep'){
                  // On a white photo nothing but the shade and the fade is left to see.
                  const white=Object.assign(document.createElement('canvas'),{width:photo.naturalWidth,height:photo.naturalHeight});
                  const x=white.getContext('2d'); x.fillStyle='#fff'; x.fillRect(0,0,white.width,white.height);
                  buildCustomBg(white);
                  out.white=0;
                  await drawn([none,cuts].map(list=>()=>{ calm(true)(); T.sequence.cuts=list; }),
                    (a,b)=>{ out.white=Math.max(out.white,most(a,b)); });
                  buildCustomBg(photo);
                }
                shade(false);
                return out;
              };
            }""")
            crops = {'close up': ((3000, 4000), 'cover', 250, (.8, .25)), 'wide': ((4800, 1200), 'cover', 100, (.9, .5)),
                     'whole': ((4800, 1200), 'contain', 100, (.3, .5)), 'whole portrait': ((900, 1600), 'contain', 100, None)}
            size = None
            for crop, (photo, fit, zoom, focus) in crops.items():
                if photo != size:
                    page.evaluate(f"""async size=>{{
                      const photo=new Image(); photo.src=URL.createObjectURL(new Blob([new Uint8Array(await ({DETAIL})(size))]));
                      await photo.decode(); T.state.customBgImage=photo;
                    }}""", photo)
                    size = photo
                for name in ('vertical', 'wide'):
                    switch_format(page, name)
                    for kind in KINDS[1:]:
                        with self.subTest(crop, format=name, kind=kind):
                            found = page.evaluate("""async([kind,fit,zoom,focus])=>{
                              const {buildCustomBg}=await import('./js/render/assets.js');
                              Object.assign(T.state,{bgFit:fit,bgZoom:zoom,focus:focus??[]});
                              buildCustomBg(T.state.customBgImage);
                              return T.crop(kind);
                            }""", [kind, fit, zoom, focus])
                            self.assertLess(max(found['jumps']), 1.5, found)
                            self.assertEqual(found['bare'], 0, found)
                            self.assertGreater(found['there'], .05, 'there is a shade to see')
                            self.assertLess(found['off'], .02, found)
                            self.assertLessEqual(found.get('white', 0), 5, found)

    def test_version_3_work_opens_and_damage_is_refused(self):
        options = {'focus': [], 'focusSize': 20, 'textVertical': 'default', 'textWide': 'default', 'shadeVertical': False,
                   'shadeWide': False, 'imagePalette': [], 'photoMove': True, 'photoAmount': 60,
                   'photoPath': {'version': 1, 'duration': 30, 'hits': [5], 'points': [
                       {'t': 0, 'x': 0, 'y': 0, 'z': .2}, {'t': 30, 'x': .1, 'y': 0, 'z': .5}]}}
        older = lambda entry: {**entry, 'schema': 3, 'options': {**entry['options'], **options}}
        manifest = {**MANIFEST, 'current': older(MANIFEST['current']),
                    'history': [{**older(e), 'savedAt': e['savedAt']} for e in MANIFEST['history']]}
        with studio() as page:
            found = page.evaluate("""async([record,bytes])=>{
              const {readEntry,unpackProject}=await import('./js/projects/project-file.js');
              const read=readEntry(record);
              const backup=await unpackProject(new Blob([new Uint8Array(bytes)]),()=>crypto.randomUUID());
              const refused=change=>{
                const entry=structuredClone(read);
                change(entry);
                try{ readEntry(entry); return ''; }catch(error){ return error.message; }
              };
              const path=parts=>e=>{ e.options.photoPath.parts=parts; };
              return {entries:[read,backup.current,...backup.history].map(e=>[e.schema,e.options.photoMode,e.options.photoMove,
                  e.options.photoAmount,'parts' in e.options.photoPath,e.cuts.some(c=>'photo' in c)]),
                good:[refused(path([{t:0,level:.4}])),refused(e=>{ e.cuts[0].photo='focus'; e.options.photoMode='both'; })],
                mode:[1,'video',null,undefined].map(v=>refused(e=>{ e.options.photoMode=v; })),
                path:[[],{},[{t:0,level:2}],[{t:-1,level:0}]].map(v=>refused(path(v))),
                cut:['wipe',7,null].map(v=>refused(e=>{ e.cuts[0].photo=v; }))};
            }""", [older(RECORD['current']), list(pack(manifest, MEDIA))])
            for entry in found['entries']:
                self.assertEqual(entry, [4, 'off', True, 60, False, False])
            self.assertEqual(found['good'], ['', ''])
            for part, text in (('mode', 'photo animation'), ('path', 'camera movement'), ('cut', 'a scene')):
                for message in found[part]:
                    self.assertIn(text, message)


if __name__ == '__main__':
    unittest.main()
