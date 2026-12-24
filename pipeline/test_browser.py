"""Existing browser regressions, run with python -m unittest pipeline.test_browser."""
import unittest
import os
from contextlib import contextmanager

from playwright.sync_api import sync_playwright

from . import styles
from .run import ROOT, load_track, server


@contextmanager
def studio():
    """The app in an empty browser profile, failing on any page error."""
    routes = {'/': ROOT / 'index.html', '/demo/track.wav': ROOT / 'demo/track.wav',
              '/demo/sample.lrc': ROOT / 'demo/sample.lrc'}
    with server(routes) as origin, sync_playwright() as pw:
        browser = pw.chromium.launch(headless=True, channel=os.getenv('PIPELINE_BROWSER_CHANNEL'),
                                     executable_path=os.getenv('PIPELINE_BROWSER_PATH'))
        try:
            context = browser.new_context(viewport={'width': 1280, 'height': 900})
            context.route('https://**/*', lambda route: route.abort())
            errors = []
            context.on('weberror', lambda error: errors.append(str(error.error)))
            page = context.new_page()
            page.goto(origin + '/?demo=0', wait_until='domcontentloaded')
            yield page
            assert not errors, errors
        finally:
            browser.close()


def app_state(page):
    return page.evaluate("""async()=>{
      const {state}=await import('./js/state.js');
      const {sequence}=await import('./js/looks.js');
      return {mode:state.mode,theme:state.theme,anim:state.lyrAnim,cuts:sequence.cuts};
    }""")


def load_sample(page, time=None):
    page.click('#startSample')
    page.wait_for_selector('#player.loaded')
    page.evaluate("""async t=>{const {audio}=await import('./js/audio.js');
        audio.pause(); if(t!==null) audio.currentTime=t}""", time)


def use_idea(page, index=0):
    """Smart Create proposes three edits; take one."""
    page.wait_for_selector('#ideasDialog[open]')
    page.locator('.ideaUse').nth(index).click()
    page.wait_for_selector('#ideasDialog', state='hidden')


# The whole style, custom colours included, with the director and the cuts.
def edit_state(page):
    return page.evaluate("""async()=>{
      const {captureCurrentStyle,sequence}=await import('./js/looks.js');
      const {state}=await import('./js/state.js');
      const {lyr}=await import('./js/lyrics.js');
      const style=captureCurrentStyle();
      style.lyrColor=style.lyrColor.toLowerCase();   // a colour input lowercases it
      return {style,director:state.director,cuts:sequence.cuts,lines:lyr.lines};
    }""")


def playback(page):
    return page.evaluate("async()=>{const {audio}=await import('./js/audio.js'); return [audio.currentTime,audio.paused]}")


# Counts the stage's own frame loop: one request a frame, neither none nor two.
COUNT_LOOP = """const raf=window.requestAnimationFrame.bind(window); window.__loop=0;
    window.requestAnimationFrame=cb=>{ if(String(cb).includes('renderFrame(')) window.__loop++; return raf(cb); };"""


class BrowserTests(unittest.TestCase):
    def assert_one_loop(self, page):
        page.wait_for_timeout(100)
        requests = page.evaluate("""()=>new Promise(done=>{
          let frames=0; const from=window.__loop;
          const tick=()=>++frames<12 ? requestAnimationFrame(tick) : done(window.__loop-from);
          requestAnimationFrame(tick);})""")
        self.assertTrue(10 <= requests <= 14, requests)

    def test_ideas_dialog(self):
        with studio() as page:
            page.add_init_script(COUNT_LOOP)
            page.reload()
            load_sample(page, 10)
            self.assert_one_loop(page)
            before = edit_state(page)
            page.click('#smartCreate')
            page.wait_for_selector('#ideasDialog[open]')
            self.assertEqual(page.locator('.idea h3').all_inner_texts(), ['Cinematic', 'Kinetic', 'Graphic'])
            self.assertEqual(page.evaluate('document.activeElement.id'), 'ideasPlay')
            page.wait_for_function("document.querySelector('#ideasPlay').textContent==='Pause'")
            page.wait_for_timeout(100)
            resting = page.evaluate('window.__loop')
            page.wait_for_timeout(200)
            self.assertEqual(page.evaluate('window.__loop'), resting, 'the stage loop rests')
            drawn = lambda: page.locator('.idea canvas').first.evaluate('c=>c.toDataURL()')
            first = drawn()
            page.wait_for_timeout(300)
            self.assertNotEqual(drawn(), first)
            page.keyboard.press('Space')
            page.wait_for_function("document.querySelector('#ideasPlay').textContent==='Play'")
            chips = page.locator('#ideasSections button')
            self.assertGreater(chips.count(), 1)
            chips.last.click()
            self.assertGreater(playback(page)[0], 1)
            self.assertEqual(chips.last.get_attribute('aria-current'), '')
            self.assertTrue(page.is_disabled('#ideasBack'))
            strips = lambda: page.locator('.ideaStrip').evaluate_all('all=>all.map(e=>e.innerHTML)')
            opening = strips()
            at = playback(page)[0]
            page.click('#ideasMore')
            self.assertEqual(page.inner_text('#ideasRound'), 'Set 2')
            self.assertNotEqual(strips(), opening)
            self.assertEqual(playback(page)[0], at)
            page.click('#ideasBack')
            self.assertEqual(page.inner_text('#ideasRound'), 'Set 1')
            self.assertEqual(strips(), opening)
            page.locator('.idea canvas').first.click()
            self.assertTrue(page.is_visible('#ideasDialog'))

            # Every way out leaves the song and the edit as they were.
            for leave in (lambda: page.keyboard.press('Escape'), lambda: page.click('#closeIdeas')):
                if not page.is_visible('#ideasDialog'):
                    page.click('#smartCreate')
                    page.wait_for_selector('#ideasDialog[open]')
                leave()
                page.wait_for_selector('#ideasDialog', state='hidden')
                page.wait_for_function("async()=>{const {audio}=await import('./js/audio.js'); return audio.paused}")
                self.assertAlmostEqual(playback(page)[0], 10, delta=.05)
                self.assertEqual(edit_state(page), before)
                self.assert_one_loop(page)

            page.click('#playBtn')
            page.click('#smartCreate')
            use_idea(page, 2)
            page.wait_for_timeout(200)
            position, paused = playback(page)
            self.assertFalse(paused, 'choosing leaves a playing song playing')
            self.assertTrue(10 <= position < 14, position)
            self.assert_one_loop(page)

            # Another track while it is analysing: nothing opens.
            page.evaluate("""async()=>{
              const {loadFile}=await import('./js/audio.js');
              const file=await (await fetch('demo/track.wav')).blob();
              document.querySelector('#smartCreate').click();
              loadFile(new File([file],'other.wav'));
            }""")
            page.wait_for_selector('#smartCreate:enabled')
            self.assertFalse(page.is_visible('#ideasDialog'))

    def test_ideas_apply(self):
        with studio() as page:
            load_sample(page, 0)
            page.click('#timelineToggle')
            page.evaluate("""()=>{
              const set=(id,value,type='input')=>{const e=document.getElementById(id);
                if(e.type==='checkbox') e.checked=value; else e.value=value;
                e.dispatchEvent(new Event(type,{bubbles:true}));};
              document.querySelector('[data-theme=custom]').click();
              set('cc0','#123456'); set('cc1','#654321'); set('cc2','#abcdef'); set('ccBg','#010203');
              set('typeSource','artist','change'); set('shakeInt',17); set('lyrSize',91);
              set('director',false,'change');
            }""")
            before = edit_state(page)
            page.click('#smartCreate')
            use_idea(page, 1)
            page.wait_for_selector('#smartUndo')
            draft = edit_state(page)
            self.assertNotEqual(draft['style'], before['style'])
            self.assertTrue(draft['director'])
            self.assertEqual(draft['lines'], before['lines'])
            self.assertEqual(page.inner_text('#smartStatus'), f"Kinetic · {len(draft['cuts']) + 1} scenes")
            self.assertEqual(page.inner_text('#activeLook'), 'Base · Kinetic')

            # A scene keeps a built-in's name with its own settings.
            cut = draft['cuts'][0]
            page.locator('#sceneLane button').nth(1).click()
            self.assertEqual(page.inner_text('#activeLook'), 'Scene · ' + cut['name'])
            card = page.get_by_role('button', name=cut['name'], exact=True).and_(page.locator('.lookPick'))
            self.assertEqual(card.get_attribute('aria-pressed'), 'true')
            page.select_option('#transition', 'roll' if cut['transition'] != 'roll' else 'dive')
            self.assertEqual(edit_state(page)['cuts'][0]['style'], cut['style'])
            page.locator('#sceneLane button').nth(1).press('ArrowRight')
            moved = edit_state(page)['cuts'][0]
            self.assertNotEqual(moved['time'], cut['time'])
            self.assertEqual(moved['style'], cut['style'])
            page.evaluate("async t=>{(await import('./js/audio.js')).audio.currentTime=t}", moved['time'] + .3)
            page.wait_for_function("name=>document.querySelector('#activeLook').textContent==='Scene · '+name",
                                   arg=cut['name'])
            page.click('#compareBtn')
            self.assertIn(cut['name'], page.inner_text('#compareHint'))
            page.keyboard.press('Escape')
            page.click('#undoCut')
            page.click('#undoCut')

            page.click('#smartUndo')
            self.assertEqual(edit_state(page), before)
            page.click('#redoCut')
            self.assertEqual(edit_state(page), draft)
            page.locator('#sceneLane button').first.click()
            self.assertEqual(page.inner_text('#activeLook'), 'Base · Kinetic')

    def test_section_lane(self):
        with studio() as page:
            load_sample(page, 0)
            page.click('#timelineToggle')
            blocks = page.locator('#sectionLane button')
            blocks.nth(1).wait_for()
            self.assertTrue(page.is_visible('#sectionLabel'))
            self.assertEqual(blocks.first.get_attribute('aria-current'), '')
            blocks.nth(1).click()
            start = page.evaluate("""async()=>{
              const {prepareStructure}=await import('./js/structure.js');
              const {state}=await import('./js/state.js');
              const {songLines}=await import('./js/sections.js');
              return (await prepareStructure(state.audioFile,songLines())).sections[1].start;
            }""")
            self.assertAlmostEqual(playback(page)[0], start, delta=.05)
            page.wait_for_selector('#sectionLane button:nth-child(2).active')

    def test_project_backup(self):
        routes = {'/': ROOT / 'index.html', '/demo/track.wav': ROOT / 'demo/track.wav',
                  '/demo/sample.lrc': ROOT / 'demo/sample.lrc'}
        with server(routes) as origin, sync_playwright() as pw:
            browser = pw.chromium.launch(headless=True, channel=os.getenv('PIPELINE_BROWSER_CHANNEL'),
                                         executable_path=os.getenv('PIPELINE_BROWSER_PATH'))
            try:
                page = browser.new_page()
                page.route('https://**/*', lambda route: route.abort())
                page.goto(origin + '/?demo=0')
                page.fill('#projectName', 'Nočné mesto')
                page.click('[data-launch=smart]')
                page.click('#startSample')
                use_idea(page)
                page.wait_for_selector('#smartUndo')
                page.click('#projectsBtn')
                page.click('#saveVersion')
                page.wait_for_selector('#projectList button:has-text("History")')
                with page.expect_download() as download:
                    page.click('button:has-text("Export .vbproject")')
                self.assertEqual(download.value.suggested_filename, 'Nočné mesto.vbproject')
                data = download.value.path().read_bytes()
                page.close()

                # browser.new_page creates an isolated storage context.
                page = browser.new_page()
                page.route('https://**/*', lambda route: route.abort())
                page.goto(origin + '/?demo=0')
                page.click('#projectsBtn')
                page.wait_for_selector('#projectList p')

                def upload(payload):
                    page.set_input_files('#projectFile', {'name': 'backup.vbproject',
                                         'mimeType': 'application/octet-stream', 'buffer': payload})

                upload(data[:-1] + bytes([data[-1] ^ 1]))
                page.wait_for_selector('#libraryStatus:has-text("damaged")')
                self.assertEqual(page.locator('#projectList article').count(), 0)
                upload(data)
                page.wait_for_selector('#player.loaded')
                self.assertEqual(page.input_value('#projectName'), 'Nočné mesto')
                self.assertGreater(page.locator('#sceneLane button').count(), 1)
                self.assertGreater(page.locator('#lyricLane button').count(), 0)
                page.click('#projectsBtn')
                page.wait_for_selector('#projectList button:has-text("History")')
                upload(data)
                page.wait_for_function("document.querySelector('#projectName').value.endsWith('imported')")
                page.wait_for_selector('#player.loaded')
                page.click('#projectsBtn')
                page.wait_for_selector('#projectList article:nth-child(2)')
                self.assertEqual(page.locator('#projectList article').count(), 2)
            finally:
                browser.close()

    def test_projects(self):
        routes = {'/': ROOT / 'index.html', '/demo/track.wav': ROOT / 'demo/track.wav',
                  '/demo/sample.lrc': ROOT / 'demo/sample.lrc'}
        with server(routes) as origin, sync_playwright() as pw:
            browser = pw.chromium.launch(headless=True, channel=os.getenv('PIPELINE_BROWSER_CHANNEL'),
                                         executable_path=os.getenv('PIPELINE_BROWSER_PATH'))
            try:
                context = browser.new_context()
                context.route('https://**/*', lambda route: route.abort())
                page = context.new_page()
                page.goto(origin + '/?demo=0')
                page.fill('#projectName', 'Original')
                page.click('[data-launch=smart]')
                page.click('#startSample')
                use_idea(page)
                page.wait_for_selector('#smartUndo')
                page.evaluate("""async()=>{
                    const {audio}=await import('./js/audio.js');
                    audio.pause(); audio.currentTime=12.96;
                }""")
                page.click('#projectsBtn')
                page.click('#saveVersion')
                page.wait_for_selector('#projectList button:has-text("History")')
                page.click('#closeProjects')
                page.fill('#projectName', 'Revised')
                page.wait_for_selector('#saveState:has-text("Saved locally")')
                page.close()

                page = context.new_page()
                page.goto(origin + '/?demo=0')
                page.click('#resumeProject:has-text("Revised")')
                page.wait_for_selector('#player.loaded')
                self.assertEqual(page.input_value('#projectName'), 'Revised')
                self.assertGreater(page.locator('#sceneLane button').count(), 1)
                self.assertGreater(page.locator('#lyricLane button').count(), 0)
                position = page.evaluate("async()=> (await import('./js/audio.js')).audio.currentTime")
                self.assertAlmostEqual(position, 12.96, delta=0.02)
                page.click('#projectsBtn')
                page.click('#projectList button:has-text("History")')
                page.click('button:has-text("Restore as copy")')
                page.wait_for_function("document.querySelector('#projectName').value.startsWith('Original')")
                page.wait_for_selector('#player.loaded')
                page.click('#projectsBtn')
                page.wait_for_selector('#projectList h3:has-text("Revised")')
                self.assertEqual(page.locator('#projectList article').count(), 2)
            finally:
                browser.close()

    def test_studio_layout(self):
        routes = {'/': ROOT / 'index.html', '/demo/track.wav': ROOT / 'demo/track.wav',
                  '/demo/sample.lrc': ROOT / 'demo/sample.lrc'}
        with server(routes) as origin, sync_playwright() as pw:
            browser = pw.chromium.launch(headless=True, channel=os.getenv('PIPELINE_BROWSER_CHANNEL'),
                                         executable_path=os.getenv('PIPELINE_BROWSER_PATH'))
            try:
                page = browser.new_page(viewport={'width': 1280, 'height': 820})
                errors = []
                page.on('pageerror', lambda error: errors.append(str(error)))
                page.route('https://**/*', lambda route: route.abort())
                page.goto(origin + '/?demo=0', wait_until='domcontentloaded')
                page.fill('#projectName', 'My edit')
                page.click('[data-launch=smart]')
                page.click('#startSample')
                use_idea(page)
                page.wait_for_selector('#smartUndo')
                page.evaluate("async()=>{(await import('./js/audio.js')).audio.pause()}")
                page.click('#timelineToggle')
                self.assertEqual(page.locator('#player').bounding_box()['width'], 1280)
                self.assertEqual(page.input_value('#projectName'), 'My edit')
                self.assertNotEqual(page.input_value('#titleInput'), 'My edit')
                page.locator('#lyricLane button').first.click()
                before = page.inner_text('#lineTime')
                page.click('#lineLater')
                self.assertNotEqual(before, page.inner_text('#lineTime'))
                page.click('#undoCut')
                self.assertEqual(before, page.inner_text('#lineTime'))
                page.locator('#sceneLane button').nth(1).click()
                self.assertTrue(page.is_visible('#cutSettings'))
                page.click('[data-tool=track]')
                self.assertTrue(page.is_visible('#dropzone'))
                page.click('#openExport')
                self.assertTrue(page.is_visible('#mp4Btn'))
                self.assertFalse(errors, errors)
            finally:
                browser.close()

    def test_first_run(self):
        routes = {'/': ROOT / 'index.html', '/demo/track.wav': ROOT / 'demo/track.wav',
                  '/demo/sample.lrc': ROOT / 'demo/sample.lrc'}
        with server(routes) as origin, sync_playwright() as pw:
            browser = pw.chromium.launch(headless=True, channel=os.getenv('PIPELINE_BROWSER_CHANNEL'),
                                         executable_path=os.getenv('PIPELINE_BROWSER_PATH'))
            try:
                page = browser.new_page(viewport={'width': 375, 'height': 800})
                errors = []
                page.on('pageerror', lambda error: errors.append(str(error)))
                page.route('https://**/*', lambda route: route.abort())
                page.goto(origin + '/?demo=0', wait_until='domcontentloaded')
                page.click('[data-tool=export]')
                self.assertTrue(page.is_visible('#exportPick'))
                self.assertTrue(page.is_disabled('#mp4Btn'))
                page.click('#startSample')
                page.wait_for_selector('#player.loaded')
                self.assertFalse(page.is_visible('#welcome'))
                self.assertEqual(page.inner_text('#lyricJump'), 'Play first line')
                page.click('#lyricJump')
                start = page.evaluate("async()=> (await import('./js/audio.js')).audio.currentTime")
                self.assertGreaterEqual(start, 5)
                self.assertLess(start, 7)
                page.click('#shortClip')
                self.assertIn('0:10', page.inner_text('#exportSummary'))
                page.click('#fullSong')
                self.assertFalse(page.is_visible('#recRangeRow'))
                page.click('#shortClip')
                with page.expect_file_chooser() as picker:
                    page.click('#replaceSample')
                picker.value.set_files(ROOT / 'demo/track.wav')
                page.wait_for_selector('#replaceSample', state='hidden')
                self.assertEqual(page.inner_text('#lyricJump'), 'Add lyrics')
                self.assertIn('Full song', page.inner_text('#exportSummary'))
                page.click('#lyricJump')
                self.assertTrue(page.is_visible('#lrcPasteBtn'))
                self.assertFalse(errors, errors)
            finally:
                browser.close()

    def test_workspace_controls(self):
        with server({'/': ROOT / 'index.html'}) as origin, sync_playwright() as pw:
            browser = pw.chromium.launch(headless=True, channel=os.getenv('PIPELINE_BROWSER_CHANNEL'),
                                         executable_path=os.getenv('PIPELINE_BROWSER_PATH'))
            try:
                page = browser.new_page()
                errors = []
                page.on('pageerror', lambda error: errors.append(str(error)))
                page.route('https://**/*', lambda route: route.abort())
                page.goto(origin + '/?demo=0', wait_until='domcontentloaded')
                page.set_input_files('#fileInput', ROOT / 'demo/track.wav')
                page.wait_for_selector('#player.loaded')
                page.evaluate("async()=>{(await import('./js/audio.js')).audio.pause()}")
                page.set_input_files('#lrcInput', ROOT / 'demo/track.lrc')
                page.wait_for_selector('#lyricLane button', state='attached')
                self.assertFalse(page.is_visible('#cutTools'))
                page.select_option('#styleFilter', 'art')
                self.assertEqual(page.locator('#lookGrid .lookPick:visible').count(), 4)
                page.get_by_role('button', name='Afterglow', exact=True).click()
                page.click('#timelineToggle')
                page.evaluate("async()=>{(await import('./js/audio.js')).audio.currentTime=6}")
                page.select_option('#nextLook', label='Crystal')
                page.click('#addCut')
                page.click('#zoomIn')
                page.click('[data-tool=edit]')
                page.click('[data-space=quick]')
                self.assertFalse(page.is_visible('#sceneLane'))
                self.assertEqual(page.locator('#trackContent').evaluate('el=>el.style.width'), '100%')
                self.assertIn('Crystal', page.inner_text('#activeLook'))
                page.click('#cleanBtn')
                page.wait_for_selector('body.clean')
                page.keyboard.press('Escape')
                page.click('[data-space=studio]')
                self.assertEqual(page.locator('#sceneLane button').count(), 2)
                self.assertTrue(page.is_visible('#lyricLane button'))
                page.click('#undoCut')
                self.assertIn('Afterglow', page.inner_text('#activeLook'))
                page.click('#redoCut')
                # One undo restores both the previous manual cut and base,
                # including a custom setting that isn't part of a preset.
                page.evaluate("""() => {
                    const input=document.getElementById('lyrSize');
                    input.value=91;
                    input.dispatchEvent(new Event('input',{bubbles:true}));
                }""")
                def snapshot():
                    return page.evaluate("""async()=>{
                      const {state}=await import('./js/state.js');
                      const {sequence}=await import('./js/looks.js');
                      const {lyr}=await import('./js/lyrics.js');
                      return {cuts:sequence.cuts,mode:state.mode,theme:state.theme,
                              size:state.lyrSize,animation:state.lyrAnim,director:state.director,
                              lines:lyr.lines};
                    }""")
                manual = snapshot()
                page.click('#smartCreate')
                # The kinetic edit of this short track has two cuts.
                use_idea(page, 1)
                page.wait_for_selector('#smartUndo')
                draft = snapshot()
                self.assertGreater(len(draft['cuts']), 1)
                self.assertEqual(draft['lines'], manual['lines'])
                page.click('#smartUndo')
                self.assertEqual(snapshot(), manual)
                page.click('#redoCut')
                self.assertEqual(snapshot(), draft)
                page.click('#smartUndo')
                page.reload()
                page.wait_for_selector('[data-space=studio][aria-pressed=true]')
                page.set_input_files('#fileInput', ROOT / 'demo/track.wav')
                page.wait_for_selector('#sceneLane button:nth-child(2)')
                for width in [375, 320, 1024]:
                    page.set_viewport_size({'width': width, 'height': 750})
                    self.assertLessEqual(page.evaluate('document.body.scrollWidth'), width)
                    self.assertTrue(page.is_visible('#cutTools'))
                self.assertFalse(errors, errors)
            finally:
                browser.close()

    def test_favorite_styles(self):
        with studio() as page:
            cards = page.locator('#lookGrid .lookPick:visible')
            page.select_option('#styleFilter', 'favorites')
            self.assertEqual(cards.count(), 0)
            self.assertEqual(page.inner_text('#styleEmpty'), 'Star a style to keep it here.')
            page.select_option('#styleFilter', 'all')
            page.get_by_role('button', name='Add Afterglow to favorites').click()
            page.reload()
            page.select_option('#styleFilter', 'favorites')
            self.assertEqual(cards.count(), 1)
            self.assertEqual(cards.inner_text(), 'Afterglow')
            star = page.get_by_role('button', name='Remove Afterglow from favorites')
            self.assertEqual(star.get_attribute('aria-pressed'), 'true')
            star.click()
            self.assertEqual(cards.count(), 0)
            self.assertTrue(page.is_visible('#styleEmpty'))

    def test_own_presets(self):
        with studio() as page:
            load_sample(page, 10)
            own = page.locator('.lookCard.user')
            page.get_by_role('button', name='Crystal', exact=True).click()
            page.click('#saveLook')
            page.keyboard.press('Escape')
            self.assertFalse(page.is_visible('#saveForm'))
            page.click('#saveLook')
            page.fill('#saveName', 'Glass')
            page.keyboard.press('Enter')
            self.assertEqual(own.locator('.lookPick').get_attribute('aria-pressed'), 'true')
            self.assertEqual(page.inner_text('#activeLook'), 'Base · Glass')
            own.locator('.lookMore').click()
            page.click('#lookMenu [data-action=rename]')
            page.fill('.lookRename', 'Night glass')
            page.keyboard.press('Enter')
            self.assertEqual(own.locator('.lookPick').inner_text(), 'Night glass')
            own.locator('.lookMore').click()
            page.click('#lookMenu [data-action=delete]')
            self.assertEqual(own.count(), 0)
            page.click('#styleNotice button:has-text("Undo")')
            self.assertEqual(own.count(), 1)

            page.get_by_role('button', name='Pulse', exact=True).click()
            self.assertEqual(app_state(page)['mode'], 'ring')
            own.locator('.lookPick').click()
            self.assertEqual(app_state(page)['mode'], 'crystal')
            self.assertEqual(page.input_value('#lyrAnim'), 'editorial')

            page.get_by_role('button', name='Pulse', exact=True).click()
            page.click('#timelineToggle')
            page.select_option('#nextLook', label='Night glass')
            page.click('#addCut')
            cut = app_state(page)['cuts'][0]
            self.assertEqual((cut['name'], cut['style']['mode']), ('Night glass', 'crystal'))
            self.assertEqual(page.inner_text('#activeLook'), 'Scene · Night glass')
            self.assertEqual(own.locator('.lookPick').get_attribute('aria-pressed'), 'true')
            page.click('#undoCut')
            self.assertEqual(app_state(page)['cuts'], [])
            page.click('#redoCut')
            self.assertEqual(app_state(page)['cuts'], [cut])

            # The scene keeps its copy without the preset, also in a backup.
            own.locator('.lookMore').click()
            page.click('#lookMenu [data-action=delete]')
            page.wait_for_selector('#saveState:has-text("Saved locally")')
            page.reload()
            page.click('#resumeProject')
            page.wait_for_selector('#sceneLane button:nth-child(2)', state='attached')
            self.assertEqual(app_state(page)['cuts'], [cut])
            page.click('#projectsBtn')
            page.wait_for_selector('#projectList button:has-text("Export .vbproject")')
            with page.expect_download() as download:
                page.click('button:has-text("Export .vbproject")')
            page.set_input_files('#projectFile', download.value.path())
            page.wait_for_function("document.querySelector('#projectName').value.endsWith('imported')")
            page.wait_for_selector('#sceneLane button:nth-child(2)', state='attached')
            self.assertEqual(app_state(page)['cuts'], [cut])

    def test_preview_tiles(self):
        with studio() as page:
            load_sample(page, 10)
            page.click('[data-tool=lyrics]')
            tiles = page.locator('#sec-lyrics [role=radio]')
            tile = lambda name: page.locator(f'#sec-lyrics [role=radio][data-value={name}]')
            self.assertEqual(tiles.count(), 16)
            tile('roll').click()
            self.assertEqual(app_state(page)['anim'], 'roll')
            self.assertEqual(page.input_value('#lyrAnim'), 'roll')
            page.select_option('#lyrAnim', 'stamp')
            self.assertEqual(tile('stamp').get_attribute('aria-checked'), 'true')
            self.assertEqual(tile('roll').get_attribute('aria-checked'), 'false')
            tile('stamp').focus()
            page.keyboard.press('ArrowRight')
            self.assertEqual(page.input_value('#lyrAnim'), 'mirror')

            moving = page.locator('[data-animating]')
            tile('poster').hover()
            page.wait_for_selector('[data-value=poster][data-animating]')
            pixels = lambda: tile('poster').locator('canvas').evaluate('c=>c.toDataURL()')
            first = pixels()
            page.wait_for_timeout(300)
            self.assertNotEqual(pixels(), first)
            tile('phrase').hover()
            page.wait_for_selector('[data-value=phrase][data-animating]')
            self.assertEqual(moving.count(), 1)
            page.mouse.move(900, 100)
            self.assertEqual(moving.count(), 0)
            tile('phrase').hover()
            page.wait_for_selector('[data-value=phrase][data-animating]')
            page.evaluate("document.querySelector('#projectsDialog').showModal()")
            page.wait_for_function("!document.querySelector('[data-animating]')")
            page.keyboard.press('Escape')

            page.click('[data-tool=style]')
            page.click('#timelineToggle')
            page.select_option('#nextLook', label='Crystal')
            page.click('#addCut')
            move = lambda name: page.locator(f'#cutSettings [role=radio][data-value={name}]')
            self.assertEqual(move('auto').get_attribute('aria-checked'), 'true')
            page.wait_for_function("""document.querySelector('#cutSettings [data-value=auto]')
                .innerText.includes('Auto · ')""")
            move('split').click()
            self.assertEqual(app_state(page)['cuts'][0]['transition'], 'split')
            self.assertEqual(page.input_value('#transition'), 'split')
            page.click('#undoCut')
            self.assertEqual(move('auto').get_attribute('aria-checked'), 'true')

    def test_compare_styles(self):
        with studio() as page:
            stage = lambda: page.locator('#cv').evaluate('c=>c.toDataURL()')

            def stage_moves():
                before = stage()
                page.wait_for_timeout(300)
                return stage() != before

            self.assertTrue(stage_moves())
            for leave in (lambda: page.click('#closeCompare'), lambda: page.keyboard.press('Escape')):
                page.click('#compareBtn')
                self.assertTrue(page.is_visible('#compareDialog'))
                self.assertFalse(stage_moves(), 'the stage loop rests while comparing')
                leave()
                page.wait_for_selector('#compareDialog', state='hidden')
                self.assertTrue(stage_moves(), 'the stage loop runs again')

            load_sample(page, 10)
            page.click('#compareBtn')
            self.assertEqual(page.input_value('#compareA'), 'current')
            page.select_option('#compareB', 'builtin:Pulse')
            page.click('#compareSwap')
            self.assertEqual(page.input_value('#compareA'), 'builtin:Pulse')
            page.click('#compareSwap')
            page.keyboard.press('Escape')
            page.click('#compareBtn')
            page.keyboard.press('Space')
            page.wait_for_function("document.querySelector('#comparePlay').textContent==='Pause'")
            page.keyboard.press('Escape')
            page.wait_for_selector('#compareDialog', state='hidden')
            page.click('#compareBtn')
            page.select_option('#compareB', 'builtin:Pulse')
            page.click('#useB')
            page.wait_for_selector('#compareDialog', state='hidden')
            self.assertEqual(app_state(page)['mode'], 'ring')
            self.assertEqual(page.inner_text('#activeLook'), 'Base · Pulse')

    def test_existing_suite(self):
        with server({'/test.html': ROOT / 'test.html'}) as origin, sync_playwright() as pw:
            browser = pw.chromium.launch(headless=True, channel=os.getenv('PIPELINE_BROWSER_CHANNEL'))
            try:
                page = browser.new_page()
                page.route('https://**/*', lambda route: route.abort())
                errors = []
                page.on('pageerror', lambda error: errors.append(str(error)))
                page.add_init_script("window.addEventListener('error', e => window.__testError=e.message)")
                page.goto(origin + '/test.html', wait_until='domcontentloaded')
                try:
                    # The effect tests deliberately replace requestAnimationFrame.
                    page.wait_for_function('!!window.__testResults || !!window.__testError',
                                           polling=100, timeout=180000)
                except Exception:
                    self.fail(f"Browser tests stalled: {errors}; last groups: {page.locator('.grp').all_text_contents()[-2:]}")
                self.assertFalse(errors, errors)
                result = page.evaluate('window.__testResults')
                self.assertEqual(result['fail'], 0, page.locator('.fail').all_text_contents())
                self.assertFalse(errors, errors)
                print(f"Browser suite: {result['pass']} passing")
            finally:
                browser.close()

    def test_offline_render_is_deterministic(self):
        inputs = {'/input/song.wav': ROOT / 'demo/track.wav', '/input/lyrics.lrc': ROOT / 'demo/track.lrc'}
        track = {'song': '/input/song.wav', 'name': 'track.wav', 'lyrics': '/input/lyrics.lrc'}
        settings = {'theme': 'neon', 'lyrFont': 'system', 'lyrAnim': 'pop', 'lyrics': True,
                    'particles': True, 'shake': True, 'flash': True, 'safe': False,
                    'fxTrails': 40, 'fxZoom': 30, 'fxGrain': 40, 'fxGlitch': 80, 'sensV': 100}
        with server(inputs) as origin, sync_playwright() as pw:
            browser = pw.chromium.launch(headless=True, channel=os.getenv('PIPELINE_BROWSER_CHANNEL'))
            try:
                page = browser.new_page()
                page.route('https://**/*', lambda route: route.abort())
                errors = []
                page.on('pageerror', lambda error: errors.append(str(error)))

                def fresh():
                    page.goto(origin + '/automation.html', wait_until='domcontentloaded')
                    page.wait_for_function('!!window.pipeline')
                    load_track(page, track)
                    page.evaluate('s => pipeline.settings(s)', settings)

                def render(mode='bars', seed=7):
                    page.evaluate('s => pipeline.settings(s)', {'mode': mode})
                    return page.evaluate('''seed => pipeline.renderOffline(
                        {from:12, to:14, seed, hashFrames:true, encode:false})''', seed)['hashes']

                fresh()
                first = render()
                self.assertEqual(len(first), 60)
                self.assertGreater(len(set(first)), 50, 'frames should be animating')
                self.assertEqual(render(), first, 'same seed, same page')
                self.assertNotEqual(render(seed=8), first, 'a different seed changes the grain')
                # The scrolling waveform is the mode with the most history.
                wave = render('wave')
                # Let the live loop run in between: it must not leak into a take.
                page.evaluate('() => new Promise(r => setTimeout(r, 300))')
                self.assertEqual(render('wave'), wave)
                fresh()
                self.assertEqual(render(), first, 'same seed after a reload')
                self.assertTrue(page.evaluate('''async () =>
                    (await import('./js/audio.js')).audio.paused'''), 'offline must not play audio')
                self.assertFalse(errors, errors)
            finally:
                browser.close()

    def test_styles_fonts_and_warmup(self):
        inputs = {'/input/song.wav': ROOT / 'demo/track.wav', '/input/lyrics.lrc': ROOT / 'demo/track.lrc',
                  '/input/cover.png': ROOT / 'og.png'}
        track = {'song': '/input/song.wav', 'name': 'track.wav', 'lyrics': '/input/lyrics.lrc',
                 'cover': '/input/cover.png', 'title': 'Ľúčť'}
        with server(inputs) as origin, sync_playwright() as pw:
            # The GPU canvas differs by a byte or so between identical takes.
            browser = pw.chromium.launch(headless=True, channel=os.getenv('PIPELINE_BROWSER_CHANNEL'),
                                         args=['--disable-accelerated-2d-canvas'])
            try:
                page = browser.new_page()
                page.route('https://**/*', lambda route: route.abort())
                errors = []
                page.on('pageerror', lambda error: errors.append(str(error)))

                def fresh():
                    page.goto(origin + '/automation.html', wait_until='domcontentloaded')
                    page.wait_for_function('!!window.pipeline')
                    load_track(page, track)

                def render(**span):
                    return page.evaluate('p => pipeline.renderOffline(p)',
                                         dict({'hashFrames': True, 'encode': False}, **span))

                def take(name):
                    page.evaluate('s => pipeline.settings(s)', styles.settings(name, 0.8, True))
                    return render(**{'from': 12, 'to': 12.4, 'warmup': 0.5})

                fresh()
                for name in styles.STYLES:           # the app accepts every style as it is
                    for level in (0, 1):
                        for cover in (False, True):
                            page.evaluate('s => pipeline.settings(s)',
                                          styles.settings(name, level, cover))
                together = {}
                for name in styles.STYLES:
                    stats = take(name)
                    self.assertTrue(stats['font']['loaded'], (name, stats['font']))
                    together[name] = stats['hashes']
                self.assertTrue(page.evaluate('''() => [...document.fonts].some(f =>
                    f.status === 'loaded' && f.unicodeRange.startsWith('U+100'))'''),
                    'latin-ext is loaded for Slovak text')
                for name in ('wave', 'minimal', 'impact'):
                    fresh()
                    self.assertEqual(take(name)['hashes'], together[name],
                                     f'{name} after other styles differs from {name} alone')

                # A take warmed up from 11 s is the 11 s take from its second second on.
                page.evaluate('s => pipeline.settings(s)', styles.settings('wave', 0.8, True))
                long = render(**{'from': 11, 'to': 13})['hashes']
                warmed = render(**{'from': 12, 'to': 13, 'warmup': 1})
                self.assertEqual((warmed['frames'], warmed['warmupFrames']), (30, 30))
                self.assertEqual(warmed['hashes'], long[30:])
                cold = render(**{'from': 12, 'to': 13})
                self.assertEqual(cold['warmupFrames'], 0)
                self.assertEqual(render(**{'from': 12, 'to': 13, 'warmup': 0})['hashes'], cold['hashes'])
                self.assertNotEqual(cold['hashes'][0], warmed['hashes'][0])
                clamped = render(**{'from': 0.5, 'to': 1, 'warmup': 9})
                self.assertEqual((clamped['frames'], clamped['warmupFrames']), (15, 15))

                page.route('**/space-grotesk-*.woff2', lambda route: route.abort())
                fresh()
                self.assertEqual(take('impact')['font']['missing'], ['Space Grotesk'])
                page.route('**/*.woff2', lambda route: route.abort())
                fresh()
                self.assertFalse(take('impact')['font']['loaded'], 'a missing font is reported')
                self.assertFalse(errors, errors)
            finally:
                browser.close()


if __name__ == '__main__':
    unittest.main()
