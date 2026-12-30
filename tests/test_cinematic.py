"""Golden Hour, Dark Trap and Artist Portrait as the app draws them: python -m unittest tests.test_cinematic."""
import unittest
from itertools import product

from tests.test_browser import CLIP, edit_state, load_sample, studio
from tests.test_camera import SETUP, detail
from tests.test_photo import get, panel, switch_format, upload
from tests.test_photo_cuts import LOOK, animate, scene

IDS = ('golden-hour', 'dark-trap', 'artist-portrait')

# T.build(key): the proposal for the sample song cut into verse, chorus and verse. T.apply() puts it on the
# stage with all it comes with, T.seen() draws calm and peak from the proposal alone and measures them.
TOOLS = """async()=>{
  const {prepareSong,buildProposal}=await import('./js/edit/arrange.js'), {getTemplate}=await import('./js/edit/templates.js');
  const {photoBrief}=await import('./js/ui/focus.js'), {songLines}=await import('./js/ui/sections.js');
  const {buildCustomBg}=await import('./js/render/assets.js'), {renderDraft}=await import('./js/render/preview.js');
  const {fontsFor}=await import('./js/ui/hover.js'), {FORMATS}=await import('./js/core/format.js');
  window.SUNG=[13.6,14.9,20.6];      // moments of the chorus with words on the screen
  const {THEMES}=await import('./js/core/config.js'), {state,sequence,audio}=T, D=audio.duration;
  const sections=[['verse',0,.4],['chorus',12,.9],['verse',24,.4]].map(([kind,start,power],i)=>
    ({kind,start,end:[12,24,D][i],power,group:i%2,label:kind,vocal:null}));
  T.build=(key,round=0)=>buildProposal(prepareSong({plan:{duration:D,hits:[]},structure:{bpm:120,sections},lines:songLines()}),
    getTemplate(key),{round,photo:key.startsWith('photo')?photoBrief():null});
  T.places=p=>{
    Object.assign(state,{textVertical:p?.vertical?.place??'default',textWide:p?.wide?.place??'default',
      shadeVertical:!!p?.vertical?.shade,shadeWide:!!p?.wide?.shade});
    if(state.customBgImage) buildCustomBg(state.customBgImage);
  };
  T.apply=async idea=>{
    const {base,cuts,amount,darkness}=idea;
    Object.assign(state,base.style,amount!==undefined && {photoMove:true,photoAmount:amount,bgDarkness:darkness});
    Object.assign(THEMES.custom,{bg:base.style.customBgColor,accents:base.style.customAccents});
    T.places(idea.places);
    sequence.file=state.audioFile; sequence.cuts=cuts;
    await Promise.all([base,...cuts].map(s=>fontsFor(s.style)));
  };
  T.seen=async idea=>{
    const {W,H}=FORMATS[state.format], canvas=Object.assign(document.createElement('canvas'),{width:W/4,height:H/4});
    const read=async t=>{
      await T.seek(t);
      renderDraft(canvas,{...idea,director:false});
      return canvas.getContext('2d').getImageData(0,0,canvas.width,canvas.height).data;
    };
    const [calm,peak]=[await read(6),await read(14)];
    const measured=data=>{
      const light=[]; for(let i=0;i<data.length;i+=4) light.push((data[i]+data[i+1]+data[i+2])/3);
      const mean=light.reduce((a,b)=>a+b,0)/light.length;
      return [mean,Math.sqrt(light.reduce((a,b)=>a+(b-mean)**2,0)/light.length)];
    };
    return {calm:measured(calm),peak:measured(peak),apart:calm.reduce((sum,v,i)=>sum+Math.abs(v-peak[i]),0)/calm.length};
  };
}"""


class CinematicTests(unittest.TestCase):
    def usable(self, seen, what):
        for part in ('calm', 'peak'):
            mean, spread = seen[part]
            self.assertTrue(4 < mean < 200, (what, seen))          # neither black nor burnt out
            self.assertGreater(spread, 5, (what, seen))            # nor one flat colour
        self.assertGreater(seen['apart'], 3, (what, seen))

    def around_a_photo(self, mode, name):
        """Every template in one format, with and without lyrics."""
        # A low subject, which the big scenes in the middle would cover, and one well out of their way.
        spots = [([.6, .7], 15)] + ([([.1, .1], 8)] if mode == 'both' else [])
        shown = set()
        with scene(quiet=False) as page:
            upload(page, detail(page, 2400, 1600), 'low.png')
            animate(page, mode)
            page.evaluate(LOOK)
            page.evaluate(TOOLS)
            page.evaluate("()=>{ T.state.card=false; }")
            switch_format(page, name)
            for lyrics, (focus, size), key in product((True, False), spots, IDS):
                with self.subTest(mode=mode, format=name, lyrics=lyrics, focus=focus, template=key):
                    idea, seen, found = page.evaluate("""async([key,lyrics,focus,focusSize])=>{
                      Object.assign(T.state,{lyrics,focus,focusSize}); T.places();
                      const idea=T.build('photo/'+key);
                      await T.apply(idea);
                      return [idea,await T.seen(idea),await T.look(SUNG)];
                    }""", [key, lyrics, focus, size])
                    self.usable(seen, key)
                    what = idea.get('places'), found
                    self.assertEqual((found['bare'], found['outside'], found['covered']), (0, [], 0), what)
                    self.assertEqual(found['ink'] > 0, lyrics)
                    if key == 'artist-portrait':
                        self.assertEqual('places' in idea, lyrics)
                    if mode == 'image' or idea.get('alone'):
                        self.assertEqual(max(found['visual']), 0, what)
                    else:
                        self.assertGreater(max(found['visual']), 40, what)
                        self.assertLess(max(found['words'], found['subject']), .002, what)
                        shown.add((key, lyrics))
            if mode == 'both':
                # What this would say of the ring, there regardless of the words on a low subject.
                words = page.evaluate("""async()=>{
                  Object.assign(T.state,{lyrics:true,focus:[.6,.7],focusSize:15}); T.places();
                  const idea=T.build('photo/dark-trap');
                  Object.assign(idea.cuts[0].style,{visualiser:true,mode:'ring'});
                  await T.apply(idea);
                  return (await T.look(SUNG)).words;
                }""")
                self.assertGreater(words, .004)
        if mode == 'both':
            self.assertTrue({(key, False) for key in IDS} < shown, shown)       # and with lyrics somewhere

    def test_around_a_photo_alone_vertical(self):
        self.around_a_photo('image', 'vertical')

    def test_around_a_photo_alone_wide(self):
        self.around_a_photo('image', 'wide')

    def test_around_a_photo_with_a_visualiser_vertical(self):
        self.around_a_photo('both', 'vertical')

    def test_around_a_photo_with_a_visualiser_wide(self):
        self.around_a_photo('both', 'wide')

    def test_without_a_photo(self):
        with studio() as page:
            load_sample(page, 10)
            panel(page)
            page.evaluate(SETUP)
            page.evaluate(TOOLS)
            for name in ('vertical', 'wide'):
                switch_format(page, name)
                for key in IDS[:2]:
                    for lyrics in (True, False):
                        with self.subTest(format=name, template=key, lyrics=lyrics):
                            seen = page.evaluate("""async([key,lyrics])=>{
                              T.state.lyrics=lyrics;
                              const idea=T.build('visual/'+key);
                              await T.apply(idea);
                              return T.seen(idea);
                            }""", [key, lyrics])
                            self.usable(seen, key)

    def test_asking_and_building_changes_nothing(self):
        """A missing photo, a missing point and a video on top: only said, nothing done about it."""
        ask = """async([ids])=>{
          const {templateNeeds}=await import('./js/edit/templates.js'), {photoSituation,photoBrief}=await import('./js/ui/focus.js');
          return ids.map(id=>{
            const {status,key,mode}=templateNeeds(id,photoSituation());
            if(key){
              const photo=mode==='off'?null:photoBrief(mode);
              if((mode!=='off')!==!!photo) throw Error('nothing to build '+key+' with');
              T.made=T.with(key,photo);
            }
            return [status,key,mode];
          });
        }"""
        with studio() as page:
            load_sample(page, 10)
            panel(page)
            page.evaluate(SETUP)
            page.evaluate("""async()=>{
              const {prepareSong,buildProposal}=await import('./js/edit/arrange.js'), {getTemplate}=await import('./js/edit/templates.js');
              const song=prepareSong({plan:{duration:T.audio.duration,hits:[]},structure:null,lines:[]});
              T.with=(key,photo)=>buildProposal(song,getTemplate(key),{photo});
            }""")
            project = lambda: (edit_state(page), get(page, 'customBg', 'videoBg', 'videoShown', 'photoMode', 'focus', 'textVertical',
                                                     'textWide', 'bgDarkness', 'photoAmount'))

            def asked():
                before = project()
                found = page.evaluate(ask, [IDS])
                self.assertEqual(project(), before)
                return found

            alone = [['golden-hour', 'visual/golden-hour', 'off'], ['dark-trap', 'visual/dark-trap', 'off'], ['', None, None]]
            with_status = lambda *all: [[status, *rest] for status, (_, *rest) in zip(all, alone, strict=True)]
            self.assertEqual(asked(), with_status('ready', 'ready', 'photo'))

            upload(page, detail(page))
            around = lambda *all: [[s, f'photo/{key}', mode] for s, key, mode in zip(all, IDS, ('image', 'both', 'image'), strict=True)]
            self.assertEqual(asked(), around('mark', 'mark', 'mark'))
            page.locator('#focusPad').click(position={'x': 60, 'y': 60})
            self.assertEqual(asked(), around('ready', 'ready', 'ready'))

            page.set_input_files('#vidInput', {'name': 'clip.mp4', 'mimeType': 'video/mp4', 'buffer': bytes(page.evaluate(CLIP, '#305070'))})
            page.wait_for_function("async()=>(await import('./js/core/state.js')).state.videoShown")
            self.assertEqual(asked(), with_status('video', 'video', 'video'))
            page.click('#showPhoto')
            self.assertEqual(asked(), around('ready', 'ready', 'ready'))


if __name__ == '__main__':
    unittest.main()
