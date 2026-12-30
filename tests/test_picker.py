"""Choosing a Cinematic Template in its dialog: python -m unittest tests.test_picker."""
import json
import unittest

from playwright.sync_api import sync_playwright

from pipeline.run import server
from tests.browser import launch
from tests.test_browser import (CLIP, ROOT, SNAPSHOT, difference, edit_state, load_sample, names, playback,
                                project_action, studio, wait_for_versions)
from tests.test_camera import SETUP, detail
from tests.test_devices import touch
from tests.test_photo import get, panel, switch_format, upload

IDS = ('golden-hour', 'dark-trap', 'artist-portrait')

# Everything of the project that a dialog could have touched without a picture showing it.
PROJECT = """async()=>{
  const {state}=await import('./js/core/state.js'), {sequence}=await import('./js/edit/looks.js');
  const {lyr}=await import('./js/lyrics/lyrics.js');
  const plain=Object.fromEntries(Object.entries(state).filter(([,v])=>v===null || typeof v!=='object' || Array.isArray(v)));
  window.kept??=[state.customBgCanvas,state.customBgImage,sequence.cuts,state.photoPath];
  return {state:plain,path:state.photoPath,cuts:sequence.cuts,lines:lyr.lines,stored:{...localStorage},
    same:[state.customBgCanvas,state.customBgImage,sequence.cuts,state.photoPath].map((v,i)=>v===window.kept[i])};
}"""

# What the preview draws.
DRAFT = """(()=>{
  const d=document.querySelector('#tplCanvas').draft;
  return d && JSON.parse(JSON.stringify({name:d.name,mode:d.mode,director:d.director,base:d.base,cuts:d.cuts,
    amount:d.amount,darkness:d.darkness,places:d.places,format:d.format}));
})()"""

# The same, of what was applied.
APPLIED = """async()=>{
  const {state}=await import('./js/core/state.js'), {sequence,captureCurrentStyle}=await import('./js/edit/looks.js');
  return {style:captureCurrentStyle(),cuts:sequence.cuts,mode:state.photoMode,move:state.photoMove,
    amount:state.photoAmount,darkness:state.bgDarkness,director:state.director,
    places:{vertical:[state.textVertical,state.shadeVertical],wide:[state.textWide,state.shadeWide]}};
}"""

CUTS = """async n=>{
  const {sequence}=await import('./js/edit/looks.js'), {state}=await import('./js/core/state.js');
  sequence.file=state.audioFile;
  sequence.cuts=Array.from({length:n},(_,i)=>({time:3+i*4,name:'Silk',transition:'cut'}));
  document.dispatchEvent(new Event('vb:photo'));      // the timeline draws them
}"""

# Colours of the user's own, which a template's replace.
COLOURS = """()=>{
  const set=(id,value)=>{ const e=document.getElementById(id); e.value=value; e.dispatchEvent(new Event('input',{bubbles:true})); };
  document.querySelector('[data-theme=custom]').click();
  set('cc0','#123456'); set('cc1','#654321'); set('cc2','#abcdef'); set('ccBg','#010203');
}"""


def pick(page, key=None):
    """Opens the dialog if need be, and selects a template."""
    if not page.is_visible('#templatesDialog'):
        page.click('#templatesBtn')
        page.wait_for_selector('#templatesDialog[open]')
    if key:
        page.click(f'[data-template={key}]')


def shut(page):
    page.click('#closeTpl')
    page.wait_for_selector('#templatesDialog', state='hidden')


def apply(page):
    page.click('#tplApply')
    page.wait_for_selector('#templatesDialog', state='hidden')


def lyrics(page, words):
    page.evaluate("""async w=>{
      const {ingestLyricsText}=await import('./js/lyrics/lyrics.js');
      ingestLyricsText(w.split(' ').map((word,i)=>`[00:${String(2+i*3).padStart(2,'0')}.00]${word} ${word}`).join('\\n'),'test');
    }""", words)


class PickerTests(unittest.TestCase):
    def assert_shows(self, page, expected, message):
        for _ in range(25):
            found = page.evaluate(SNAPSHOT)
            if found == expected:
                return
            page.wait_for_timeout(100)
        self.fail(f'{message}: {difference(expected, found)[:6]}')

    def settled(self, page):
        page.wait_for_timeout(250)
        return page.evaluate(SNAPSHOT)

    def test_open_and_close_change_nothing(self):
        with studio() as page:
            load_sample(page, 10)
            panel(page)
            upload(page, detail(page, 2400, 1600))
            page.locator('#focusPad').click(position={'x': 60, 'y': 60})
            page.evaluate(CUTS, 3)
            page.click('[data-tool=style]')
            page.wait_for_timeout(900)
            history, before, project = names(page), self.settled(page), page.evaluate(PROJECT)
            for playing in (False, True):
                if playing:
                    page.click('#playBtn')
                pick(page)
                self.assertEqual(page.locator('.tplName').all_inner_texts(), ['Golden Hour', 'Dark Trap', 'Artist Portrait 2D'])
                self.assertEqual(page.evaluate('document.activeElement.id'), 'tplPlay')
                page.wait_for_function("document.querySelector('#tplPlay').textContent==='Pause'")
                page.mouse.move(0, 0)
                page.hover('[data-template=dark-trap]')
                page.wait_for_selector('[data-template=dark-trap][data-animating]')
                for key in IDS:
                    page.click(f'[data-template={key}]')
                    self.assertEqual(page.locator('#tplCards [aria-checked=true]').get_attribute('data-template'), key)
                    self.assertEqual(page.evaluate(DRAFT)['name'], page.inner_text(f'#tplName-{key}'))
                    page.wait_for_timeout(100)
                # A crop of its own for the suggested place, in both formats.
                self.assertTrue(page.is_visible('#tplCalm'))
                first = page.locator('#tplCanvas').evaluate('c=>c.toDataURL()')
                page.click('#tplFormat [data-format=wide]')
                self.assertEqual(page.locator('#tplCanvas').evaluate('c=>[c.width,c.height]'), [960, 540])
                page.wait_for_timeout(300)
                self.assertNotEqual(page.locator('#tplCanvas').evaluate('c=>c.toDataURL()'), first)
                page.click('#tplMore')
                self.assertEqual(page.inner_text('#tplRound'), 'Version 2')
                page.click('#tplBack')
                page.click('#tplSections button >> nth=-1')
                if playing:
                    page.keyboard.press('Escape')
                    page.wait_for_selector('#templatesDialog', state='hidden')
                    page.wait_for_timeout(200)
                    position, paused = playback(page)
                    self.assertFalse(paused)
                    self.assertTrue(10 <= position < 16, position)
                else:
                    shut(page)
                    page.wait_for_timeout(200)
                    position, paused = playback(page)
                    self.assertTrue(paused)
                    self.assertAlmostEqual(position, 10, delta=.05)
                self.assertEqual(page.evaluate(PROJECT), project)
                self.assertEqual(names(page), history)
                if not playing:
                    self.assert_shows(page, before, 'after closing')

    def test_apply_is_one_step(self):
        with studio() as page:
            load_sample(page, 10)
            panel(page)
            page.evaluate(COLOURS)
            page.click('[data-tool=style]')
            page.wait_for_timeout(900)
            for key in IDS[:2]:
                with self.subTest('without a photo', template=key):
                    before, started = self.settled(page), edit_state(page)
                    pick(page, key)
                    draft = page.evaluate(DRAFT)
                    apply(page)
                    found = page.evaluate(APPLIED)
                    self.assertEqual((draft['mode'], found['mode'], found['director']), ('off', 'off', True))
                    self.assertEqual((found['cuts'], found['style']['theme']), (draft['cuts'], 'custom'))
                    self.assertEqual(found['style']['customAccents'], draft['base']['style']['customAccents'])
                    after = self.settled(page)
                    page.click('#undoBtn')
                    self.assert_shows(page, before, 'undo ' + key)
                    self.assertEqual(edit_state(page), started)
                    page.click('#redoBtn')
                    self.assert_shows(page, after, 'redo ' + key)
                    page.click('#undoBtn')
            page.click('[data-tool=edit]')
            upload(page, detail(page, 2400, 1600))
            page.locator('#focusPad').click(position={'x': 60, 'y': 60})
            page.click('[data-tool=style]')
            page.evaluate(CUTS, 6)
            page.wait_for_timeout(900)
            took_places = False
            for key in IDS:
                with self.subTest(key):
                    before, started = self.settled(page), edit_state(page)
                    pick(page, key)
                    self.assertEqual(page.inner_text('#tplReplace'), 'Replaces your 6 scenes. Undo brings them back.')
                    draft = page.evaluate(DRAFT)
                    name = draft['name']
                    apply(page)
                    page.wait_for_selector('#smartUndo')
                    found = page.evaluate(APPLIED)
                    found['style']['lyrColor'] = found['style']['lyrColor'].lower()
                    self.assertEqual(found['cuts'], draft['cuts'])
                    for k, v in draft['base']['style'].items():
                        self.assertEqual(found['style'][k], v.lower() if k == 'lyrColor' else v, k)
                    self.assertEqual((found['mode'], found['move'], found['amount'], found['darkness'], found['director']),
                                     (draft['mode'], True, draft['amount'], draft['darkness'], draft['director']))
                    for side, place in draft['places'].items():
                        self.assertEqual(found['places'][side], [place['place'], place['shade']])
                        took_places = True
                    self.assertEqual(names(page), ('' + name, None))
                    count = len(draft['cuts']) + 1
                    self.assertEqual(page.inner_text('#smartStatus'), f"{name} · {count} scene{'s' if count > 1 else ''}")
                    self.assertEqual(page.inner_text('#activeLook'), 'Base · ' + name)
                    after = self.settled(page)
                    page.click('#undoBtn')
                    self.assertEqual(names(page)[1], name)
                    self.assert_shows(page, before, 'undo ' + name)
                    self.assertEqual(edit_state(page), started)
                    page.click('#redoBtn')
                    self.assert_shows(page, after, 'redo ' + name)
                    page.click('#undoBtn')
                    self.assert_shows(page, before, 'undo again ' + name)
            self.assertTrue(took_places)

    def test_preview_is_the_stage(self):
        """Both formats, a photo with the lyrics moved: what was shown is what is drawn."""
        with studio() as page:
            load_sample(page, 10)
            panel(page)
            upload(page, detail(page, 2400, 1600))
            page.locator('#focusPad').click(position={'x': 60, 'y': 60})
            page.evaluate(SETUP)
            page.click('[data-tool=style]')
            for key in ('artist-portrait', 'golden-hour'):
                with self.subTest(key):
                    pick(page, key)
                    page.click('#tplPlay')
                    moved = page.evaluate(DRAFT)['places']
                    for name in ('vertical', 'wide'):
                        page.click(f'#tplFormat [data-format={name}]')
                        page.evaluate("async()=>{ await T.seek(14); await T.wait(500); T.keep('p'+document.querySelector('#tplCanvas').width,"
                                      "document.querySelector('#tplCanvas')); }")
                    apply(page)
                    far = []
                    for name, width in (('vertical', 540), ('wide', 960)):
                        switch_format(page, name)
                        page.evaluate("async()=>{ await T.seek(14); await T.wait(700); T.keep('stage'); }")
                        far.append(page.evaluate("w=>T.differs('stage','p'+w)", width))
                    switch_format(page, 'vertical')
                    page.click('[data-tool=style]')
                    self.assertLess(max(far), 3, (key, far, moved))
                    page.click('#undoBtn')      # the two formats
                    page.click('#undoBtn')
                    page.click('#undoBtn')
                    self.assertEqual(names(page)[1], page.evaluate('k=>document.querySelector("#tplName-"+k).textContent', key))

    def test_places_can_be_declined_and_hand_set_ones_stay(self):
        with studio() as page:
            load_sample(page, 10)
            panel(page)
            upload(page, detail(page, 2400, 1600))
            page.locator('#focusPad').click(position={'x': 60, 'y': 60})
            page.click('[data-tool=style]')
            pick(page, 'artist-portrait')
            self.assertTrue(page.is_checked('#tplCalmBox'))
            self.assertEqual(set(page.evaluate(DRAFT)['places']), {'vertical', 'wide'})
            page.click('#tplCalm')
            self.assertEqual(page.evaluate(DRAFT)['places'], {})
            apply(page)
            self.assertEqual(get(page, 'textVertical', 'textWide', 'shadeVertical', 'shadeWide'),
                             ['default', 'default', False, False])
            page.click('#undoBtn')
            page.click('[data-tool=edit]')
            page.click('#textSeg [data-place=top]')
            page.click('[data-tool=style]')
            pick(page, 'artist-portrait')
            self.assertTrue(page.is_checked('#tplCalmBox'))
            self.assertEqual(set(page.evaluate(DRAFT)['places']), {'wide'})
            focus = get(page, 'focus')
            apply(page)
            self.assertEqual((get(page, 'textVertical'), get(page, 'focus')), (['top'], focus))
            self.assertNotEqual(get(page, 'textWide'), ['default'])
            # In Safe mode nothing rushes or pulses, in the preview and once applied.
            page.evaluate("async()=>{(await import('./js/core/state.js')).state.safe=true}")
            pick(page, 'dark-trap')
            draft = page.evaluate(DRAFT)
            self.assertFalse(draft['director'])
            self.assertEqual({c['transition'] for c in draft['cuts']} - {'cut'}, set())
            self.assertNotIn('pulse', [c.get('photo') for c in draft['cuts']])
            self.assertFalse(any(s['flash'] or s['shake'] or s['fxZoom'] for s in [draft['base']['style'], *(c['style'] for c in draft['cuts'])]))
            apply(page)
            self.assertEqual(page.evaluate(APPLIED)['cuts'], draft['cuts'])

    def test_what_is_missing(self):
        with studio() as page:
            load_sample(page, 10)
            note = lambda: page.inner_text('#tplNeeds')
            act = lambda label: page.click(f'#tplNeeds button:has-text("{label}")')
            # No photo: two have a variant without one.
            pick(page, 'golden-hour')
            self.assertEqual(page.inner_text('#tplNeed-golden-hour'), 'Variant without a photo')
            self.assertIn('variant without a photo', note())
            self.assertEqual(page.evaluate(DRAFT)['mode'], 'off')
            page.click('[data-template=artist-portrait]')
            self.assertEqual(page.inner_text('#tplNeed-artist-portrait'), 'Needs a photo')
            self.assertTrue(page.is_disabled('#tplApply'))
            self.assertTrue(page.is_hidden('#tplCanvas'))
            with page.expect_file_chooser() as chooser:
                act('Choose a photo')
            chooser.value.set_files({'name': 'me.png', 'mimeType': 'image/png', 'buffer': detail(page, 2400, 1600)})
            # A photo without a point.
            page.wait_for_selector('#tplApply:enabled')
            self.assertEqual(page.inner_text('#tplNeed-artist-portrait'), 'Better with a focus point')
            self.assertIn('Set a focus point', note())
            act('Set focus point')
            page.wait_for_selector('#templatesDialog', state='hidden')
            self.assertEqual(page.evaluate('document.activeElement.id'), 'focusPad')
            self.assertEqual(names(page), ('Background image', None))

            # A video on top stays until the user says so.
            page.evaluate("document.querySelectorAll('#console details').forEach(d=>{d.open=true})")
            page.set_input_files('#vidInput', {'name': 'clip.mp4', 'mimeType': 'video/mp4', 'buffer': bytes(page.evaluate(CLIP, '#305070'))})
            page.wait_for_function("async()=>(await import('./js/core/state.js')).state.videoShown")
            page.click('[data-tool=style]')
            pick(page, 'dark-trap')
            self.assertIn('video background covers', note())
            self.assertEqual(page.evaluate(DRAFT)['mode'], 'off')
            for key in IDS:
                page.click(f'[data-template={key}]')
            self.assertTrue(page.is_disabled('#tplApply'))
            page.click('[data-template=dark-trap]')
            apply(page)
            self.assertEqual(get(page, 'videoBg'), [True])
            page.click('#undoBtn')
            pick(page, 'dark-trap')
            act('Show the photo instead')
            page.wait_for_function("document.querySelector('#tplCanvas').draft?.mode!=='off'")
            self.assertEqual(get(page, 'videoBg', 'customBg'), [False, True])
            # Why there is no visualiser beside the photo.
            self.assertEqual(page.evaluate(DRAFT)['mode'], 'both')
            self.assertIn('until a focus point', note())
            shut(page)

            page.click('[data-tool=edit]')
            page.locator('#focusPad').click(position={'x': 60, 'y': 40})
            page.evaluate("""()=>{ const e=document.querySelector('#focusSize'); e.value=50;
                e.dispatchEvent(new Event('input',{bubbles:true})); }""")
            page.locator('label:has(#tCustomBg)').click()
            page.click('[data-tool=style]')
            pick(page, 'dark-trap')
            self.assertIn('Custom background is off', note())
            act('Turn it on')
            page.wait_for_function("document.querySelector('#tplCanvas').draft?.mode==='both'")
            self.assertEqual(get(page, 'customBg'), [True])
            self.assertEqual(page.inner_text('#tplNeed-dark-trap'), 'Uses your photo')
            self.assertIn('No visualiser here: ', note())

    def test_older_work_is_dropped_and_a_take_refuses(self):
        with studio() as page:
            load_sample(page, 10)
            # Another track while it is analysing: nothing opens.
            page.evaluate("""async()=>{
              const {loadFile}=await import('./js/audio/audio.js');
              const file=await (await fetch('demo/track.wav')).blob();
              document.querySelector('#templatesBtn').click();
              loadFile(new File([file],'other.wav'));
            }""")
            page.wait_for_selector('#templatesBtn:enabled')
            page.wait_for_timeout(500)
            self.assertFalse(page.is_visible('#templatesDialog'))
            page.wait_for_selector('#player.loaded')

            pick(page, 'golden-hour')
            self.assertEqual(page.inner_text('#tplReplace'), '')
            drawn = lambda: page.evaluate(DRAFT)
            first = drawn()
            # Lyrics that arrive are analysed again, and until then the old draft can't be taken.
            page.evaluate("""()=>new MutationObserver(()=>{ window.waited||=document.querySelector('#tplApply').disabled; })
                .observe(document.querySelector('#tplApply'),{attributes:true})""")
            lyrics(page, 'one two three four five six seven eight nine')
            lyrics(page, 'late words that win over the earlier ones')
            page.wait_for_function('window.waited')
            page.wait_for_selector('#tplApply:enabled')
            self.assertNotEqual(drawn(), first)
            # When that fails it says so, and can be tried again.
            page.evaluate("""async()=>{
              const {lyr}=await import('./js/lyrics/lyrics.js');
              const lines=lyr.timed;
              Object.defineProperty(lyr,'timed',{configurable:true,get(){ if(new Error().stack.includes('songLines')) throw Error('no'); return lines; }});
              window.mend=()=>Object.defineProperty(lyr,'timed',{configurable:true,writable:true,value:lines});
              lyr.offsetMs+=10;
            }""")
            again = page.wait_for_selector('#tplNeeds button:has-text("Try again")')
            self.assertTrue(page.is_disabled('#tplApply'))
            again.focus()
            page.keyboard.press('Enter')
            page.wait_for_function("document.activeElement.dataset.template==='golden-hour'")
            again = page.wait_for_selector('#tplNeeds button:has-text("Try again")')
            page.evaluate('mend()')
            again.click()
            page.wait_for_selector('#tplApply:enabled')
            self.assertNotIn('Could not', page.inner_text('#tplNeeds'))
            shut(page)
            # Another format while the fonts are loading.
            page.evaluate("""()=>{
              const all=Promise.all;
              Promise.all=function(list){
                Promise.all=all;
                document.querySelector('#formatSeg [data-format=wide]').click();
                return all.call(Promise,list);
              };
            }""")
            pick(page)
            self.assertEqual((get(page, 'format'), page.evaluate(DRAFT)['format']), (['wide'], 'wide'))
            self.assertEqual(page.locator('#tplFormat [aria-pressed=true]').get_attribute('data-format'), 'wide')
            self.assertEqual(page.locator('#tplCanvas').evaluate('c=>[c.width,c.height]'), [960, 540])
            shut(page)
            page.evaluate(CUTS, 1)
            pick(page)
            self.assertEqual(page.inner_text('#tplReplace'), 'Replaces your 1 scene. Undo brings it back.')

            offline = lambda on: page.evaluate("async on=>{Object.assign((await import('./js/core/clock.js')).clock,{offline:on,...(on && {random:Math.random})})}", on)
            before = edit_state(page)
            offline(True)
            page.wait_for_selector('#tplApply:disabled')
            self.assertIn('Finish recording', page.inner_text('#tplReplace'))
            self.assertEqual(edit_state(page), before)
            shut(page)
            page.click('#templatesBtn')
            page.wait_for_selector('#status:has-text("Finish recording")', state='attached')
            self.assertFalse(page.is_visible('#templatesDialog'))
            offline(False)

    def test_keyboard_and_a_phone(self):
        with studio() as desktop, touch(desktop, 390, 844) as page:
            load_sample(page, 10)
            page.tap('#templatesBtn')
            page.wait_for_selector('#templatesDialog[open]')

            def fits():
                sizes = page.evaluate("""(()=>{const d=document.querySelector('#templatesDialog');
                    return [d.scrollWidth-d.clientWidth,document.documentElement.scrollWidth-innerWidth,
                      [...d.querySelectorAll('button,input[type=range],#tplCalm')].filter(e=>e.getClientRects().length)
                        .filter(e=>e.offsetWidth<44 || e.offsetHeight<44).map(e=>e.id||e.textContent)]})()""")
                self.assertEqual(sizes, [0, 0, []])
                # The small pictures are whole, in both shapes: the lyrics are low in them.
                for name in ('wide', 'vertical'):
                    page.tap(f'#tplFormat [data-format={name}]')
                    for box, picture, shape in page.evaluate("""[...document.querySelectorAll('.tplStill')].map(s=>{
                        const size=e=>{ const r=e.getBoundingClientRect(); return [r.width,r.height]; }, c=s.firstChild;
                        return [size(s),size(c),c.width/c.height]; })"""):
                        self.assertEqual(box, picture)
                        self.assertAlmostEqual(box[0] / box[1], shape, delta=.03)
            fits()
            page.tap('[data-template=dark-trap]')
            self.assertEqual(page.evaluate(DRAFT)['name'], 'Dark Trap')
            page.set_viewport_size({'width': 844, 'height': 390})
            fits()
            page.set_viewport_size({'width': 621, 'height': 500})
            fits()
            for name in ('wide', 'vertical'):
                page.tap(f'#tplFormat [data-format={name}]')
                self.assertEqual(page.evaluate("""[...document.querySelectorAll('.tplCard')].filter(card=>{
                    const box=card.getBoundingClientRect(), range=document.createRange();
                    return [...card.querySelectorAll('.tplName,.tplNeed')].some(e=>{ range.selectNodeContents(e);
                      const r=range.getBoundingClientRect(); return r.left<box.left || r.right>box.right || r.bottom>box.bottom; });
                  }).map(card=>card.textContent)"""), [])
            # What the keyboard reaches is in view, neither behind the title nor behind the foot.
            for width, height in ((320, 640), (390, 844), (844, 390), (621, 500)):
                page.set_viewport_size({'width': width, 'height': height})
                for key in ('Tab', 'Shift+Tab'):
                    page.focus('#closeTpl')
                    seen = set()
                    for _ in range(20):
                        page.keyboard.press(key)
                        name, hidden = page.evaluate("""(()=>{
                          const e=document.activeElement, r=e.getBoundingClientRect(), d=document.querySelector('#templatesDialog');
                          const over=s=>{ const b=d.querySelector(s); if(b.contains(e)) return 0;
                            const o=b.getBoundingClientRect(); return o.left<r.right && o.right>r.left && Math.min(o.bottom,r.bottom)-Math.max(o.top,r.top)>1; };
                          return [e.id||e.textContent,e!==d && d.contains(e) && (over('.ideasTop') || over('.tplFoot') || r.bottom>innerHeight || r.top<0)]; })()""")
                        self.assertFalse(hidden, (width, height, key, name))
                        seen.add(name)
                    self.assertIn('tplMore', seen)
            page.set_viewport_size({'width': 390, 'height': 844})

            checked = lambda: page.evaluate('document.activeElement.dataset.template')
            page.focus('[data-template=dark-trap]')
            page.keyboard.press('ArrowRight')
            self.assertEqual((checked(), page.evaluate(DRAFT)), ('artist-portrait', None))
            page.keyboard.press('ArrowDown')
            self.assertEqual(checked(), 'golden-hour')
            page.keyboard.press('End')
            page.keyboard.press('Home')
            self.assertEqual(checked(), 'golden-hour')
            # One stop for the three cards, and the focus shows.
            page.keyboard.press('Tab')
            self.assertEqual(page.evaluate("document.activeElement.closest('#tplCards')"), None)
            page.keyboard.press('Shift+Tab')
            self.assertEqual(checked(), 'golden-hour')
            self.assertEqual(page.evaluate("getComputedStyle(document.activeElement).outlineStyle"), 'solid')
            page.focus('#tplSeek')
            was = playback(page)[1]
            page.keyboard.press('Space')
            page.wait_for_function("async was=>(await import('./js/audio/audio.js')).audio.paused!==was", arg=was)
            page.keyboard.press('Escape')
            page.wait_for_selector('#templatesDialog', state='hidden')

    def test_a_saved_project_opens_without_the_planner(self):
        routes = {'/': ROOT / 'index.html', '/demo/track.wav': ROOT / 'demo/track.wav',
                  '/demo/sample.lrc': ROOT / 'demo/sample.lrc'}
        planner = (ROOT / 'js/edit/arrange.js').read_text(encoding='utf-8')
        for name in ('prepareSong', 'buildProposal'):
            planner = planner.replace(f'export function {name}(', f'function {name}0(') + (
                f'\nexport function {name}(...a){{ window.planned=(window.planned??0)+1; return {name}0(...a); }}\n')
        with server(routes) as origin, sync_playwright() as pw:
            browser = launch(pw)
            try:
                def clean():
                    page = browser.new_page()
                    page.route('https://**/*', lambda route: route.abort())
                    page.route('**/js/edit/arrange.js', lambda route: route.fulfill(body=planner, content_type='text/javascript'))
                    page.goto(origin + '/?demo=0')
                    return page
                page = clean()
                load_sample(page, 0)
                pick(page, 'golden-hour')
                apply(page)
                self.assertGreater(page.evaluate('window.planned'), 0)
                self.assertGreater(len(edit_state(page)['cuts']), 0)
                cuts = json.dumps(edit_state(page), sort_keys=True)
                page.click('#projectsBtn')
                page.click('#saveVersion')
                wait_for_versions(page)
                with page.expect_download() as download:
                    project_action(page, 'Export .vbproject')
                data = download.value.path().read_bytes()
                page.close()
                page = clean()
                page.click('#projectsBtn')
                page.set_input_files('#projectFile', {'name': 'a.vbproject', 'mimeType': 'application/octet-stream', 'buffer': data})
                page.wait_for_selector('#player.loaded')
                page.wait_for_timeout(800)
                self.assertEqual(json.dumps(edit_state(page), sort_keys=True), cuts)
                self.assertIsNone(page.evaluate('window.planned??null'))
            finally:
                browser.close()


if __name__ == '__main__':
    unittest.main()
