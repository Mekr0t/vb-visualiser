"""Browsers that can't encode everything, and phones: python -m unittest pipeline.test_devices."""
import unittest
from contextlib import contextmanager

from .test_browser import ROOT, load_sample, studio

NO_AAC = 'AudioEncoder.isConfigSupported=async config=>({supported:false,config})'
BROKEN_AAC = "AudioEncoder.isConfigSupported=()=>Promise.reject(new TypeError('no'))"
NO_60 = """const ask=VideoEncoder.isConfigSupported.bind(VideoEncoder);
    VideoEncoder.isConfigSupported=async c=>c.codec==='avc1.64002A'?{supported:false,config:c}:ask(c);"""
WEBM_ONLY = "MediaRecorder.isTypeSupported=type=>type.startsWith('video/webm')"

LANDSCAPE = ((839, 412), (915, 412), (667, 375), (740, 360))

BOXES = """()=>Object.fromEntries(['stage','phone','tools','console','player'].map(id=>{
    const b=document.getElementById(id).getBoundingClientRect();
    return [id,{left:b.left,right:b.right,top:b.top,bottom:b.bottom,width:b.width,height:b.height}]}))"""

OVERFLOW = """()=>Math.max(document.documentElement.scrollWidth-innerWidth,
    ...['app','console','studioBar'].map(id=>{const e=document.getElementById(id);
      return e.scrollWidth-e.clientWidth}))"""


@contextmanager
def altered(script):
    """The app with the browser changed before any of it runs."""
    with studio() as page:
        page.add_init_script(script)
        page.reload()
        load_sample(page, 2)
        page.click('[data-tool=export]')
        yield page


@contextmanager
def touch(page, width, height):
    """The same app on a touch screen of its own."""
    context = page.context.browser.new_context(viewport={'width': width, 'height': height},
                                                has_touch=True, is_mobile=True)
    try:
        context.route('https://**/*', lambda route: route.abort())
        errors = []
        context.on('weberror', lambda error: errors.append(str(error.error)))
        phone = context.new_page()
        phone.goto(page.url, wait_until='domcontentloaded')
        yield phone
        assert not errors, errors
    finally:
        context.close()


class DeviceTests(unittest.TestCase):
    def opened(self, page):
        return page.evaluate("document.querySelector('#otherWays').open")

    def test_iphone_can_pick_every_file(self):
        """Its Safari greys out songs when asked for audio, so it isn't asked."""
        agents = {'iPhone': ('Mozilla/5.0 (iPhone; CPU iPhone OS 18_6 like Mac OS X) AppleWebKit/605.1.15 (KHTML, like Gecko) Version/26.0 Mobile/15E148 Safari/604.1', 5, None),
                  'iPad': ('Mozilla/5.0 (Macintosh; Intel Mac OS X 10_15_7) AppleWebKit/605.1.15 (KHTML, like Gecko) Version/26.0 Safari/605.1.15', 5, None),
                  'Mac': ('Mozilla/5.0 (Macintosh; Intel Mac OS X 10_15_7) AppleWebKit/605.1.15 (KHTML, like Gecko) Version/26.0 Safari/605.1.15', 0, 'audio/*')}
        with studio() as page:
            for name, (agent, touch, accept) in agents.items():
                with self.subTest(name):
                    page.add_init_script(f"""Object.defineProperty(navigator,'userAgent',{{configurable:true,get:()=>{agent!r}}});
                        Object.defineProperty(navigator,'maxTouchPoints',{{configurable:true,get:()=>{touch}}});""")
                    page.reload()
                    page.wait_for_selector('#startPanel')
                    got = page.evaluate("['fileInput','lrcInput','projectFile'].map(id=>document.getElementById(id).getAttribute('accept'))")
                    self.assertEqual(got, [None] * 3 if accept is None else ['audio/*', '.lrc,.txt,text/plain', '.vbproject'])
                    self.assertEqual(page.get_attribute('#bgInput', 'accept'), 'image/*')
                    # Anything can be picked now: the wrong thing is named, a song loads.
                    page.set_input_files('#fileInput', files=[{'name': 'notes.pdf', 'mimeType': 'application/pdf', 'buffer': b'%PDF'}])
                    self.assertIn("isn't an audio file", page.text_content('#status'))
                    page.set_input_files('#fileInput', ROOT / 'demo/track.wav')
                    page.wait_for_selector('#player.loaded')

    def test_no_aac(self):
        for script in (NO_AAC, BROKEN_AAC):
            with self.subTest(script), altered(script) as page:
                page.wait_for_function("document.querySelector('#otherWays').open")
                self.assertTrue(page.is_disabled('#mp4Btn'))
                self.assertEqual(page.inner_text('#exportSummary'),
                                 'MP4 encoding is unavailable here. Use real-time recording below.')
                self.assertTrue(page.is_visible('#recBtn'))
                self.assertTrue(page.is_enabled('#recBtn'))
                page.click('label:has(#tMulti)')
                self.assertTrue(page.is_disabled('#mp4Btn'))

    def test_no_60_fps(self):
        with altered(NO_60) as page:
            page.wait_for_selector('#mp4Btn:enabled')
            self.assertFalse(self.opened(page))
            page.click('[data-fps="60"]')
            self.assertTrue(page.is_disabled('#mp4Btn'))
            self.assertEqual(page.inner_text('#exportSummary'),
                             'MP4 at 60 fps is unavailable here. Choose 30 fps.')
            page.click('[data-fps="30"]')
            self.assertTrue(page.is_enabled('#mp4Btn'))
            self.assertIn('30 fps', page.inner_text('#exportSummary'))

    def test_supported_browser(self):
        with studio() as page:
            load_sample(page, 2)
            page.click('[data-tool=export]')
            for fps in ('60', '30'):
                page.click(f'[data-fps="{fps}"]')
                page.wait_for_selector('#mp4Btn:enabled')
                self.assertIn(fps + ' fps', page.inner_text('#exportSummary'))
            self.assertFalse(self.opened(page))
            self.assertNotIn('WebM', page.text_content('#recHint'))

    def test_webm_recording_is_named(self):
        with altered(WEBM_ONLY) as page:
            self.assertIn('WebM file here, not MP4', page.text_content('#recHint'))

    def side_by_side(self, page, size, usable=180):
        width, height = size
        box = page.evaluate(BOXES)
        stage, console, tools, phone = (box[k] for k in ('stage', 'console', 'tools', 'phone'))
        self.assertLessEqual(stage['right'], console['left'] + 1, size)
        self.assertLessEqual(tools['bottom'], console['top'] + 1, size)
        self.assertGreaterEqual(console['height'], usable, size)
        self.assertGreaterEqual(phone['left'], stage['left'] - 1, size)
        self.assertLessEqual(phone['right'], stage['right'] + 1, size)
        self.assertGreater(phone['height'], 100, size)
        self.assertLessEqual(page.evaluate(OVERFLOW), 0, size)

    def test_phone_on_its_side(self):
        with studio() as desktop:
            for size in LANDSCAPE:
                with self.subTest(size), touch(desktop, *size) as page:
                    # The start screen, then every tool.
                    self.side_by_side(page, size)
                    for button in ('#startAudio', '#startSample'):
                        self.assertTrue(page.is_visible(button))
                    load_sample(page, 6)
                    for tool in ('style', 'track', 'lyrics', 'export'):
                        page.click('#openExport' if tool == 'export' else f'[data-tool={tool}]')
                        self.side_by_side(page, size)
                    page.click('#otherWays summary')
                    page.click('#cleanBtn')
                    self.assertFalse(page.is_visible('#console'))
                    self.assertAlmostEqual(page.locator('#phone').bounding_box()['height'], size[1], delta=1)
                    page.keyboard.press('Escape')
                    page.click('[data-format=wide]')
                    page.wait_for_timeout(200)
                    self.side_by_side(page, size)
                    self.assertLessEqual(page.evaluate(BOXES)['player']['bottom'], size[1] + 1)
                    page.click('#fullscreenBtn')
                    self.assertTrue(page.is_visible('#watchControls'))
                    page.click('#watchExit')
                    for button, dialog, close in (('#projectsBtn', '#projectsDialog', '#closeProjects'),):
                        page.click(button)
                        self.assertTrue(page.is_visible(dialog))
                        page.click(close)
                    # The timeline makes the page scroll; the two stay side by side.
                    page.click('[data-space=studio]')
                    self.side_by_side(page, size)
                    page.click('[data-format=vertical]')
                    self.side_by_side(page, size)
                    page.locator('#lyricLane button').first.click()
                    page.click('[data-tool=style]')
                    page.click('#smartCreate')
                    page.wait_for_selector('#ideasDialog[open]')
                    page.locator('.ideaUse').first.click()
                    page.wait_for_selector('#ideasDialog', state='hidden')

    def test_short_desktop_window_is_unchanged(self):
        with studio() as page:
            load_sample(page, 2)
            for size in ((1280, 500), (1024, 600), (900, 420)):
                page.set_viewport_size({'width': size[0], 'height': size[1]})
                box = page.evaluate(BOXES)
                self.assertLessEqual(box['console']['right'], box['stage']['left'] + 1, size)

    def test_hit_areas(self):
        with studio() as desktop, touch(desktop, 360, 740) as page:
            load_sample(page, 2)
            page.wait_for_selector('#saveState:visible')
            page.click('[data-tool=lyrics]')
            for target in ('#workspace [data-space=quick]', '#workspace [data-space=studio]', '#saveState',
                           '#backToStyle', '#lyrOff', '#seek'):
                box = page.locator(target).bounding_box()
                self.assertGreaterEqual(min(box['width'], box['height']), 35.5, target)
            overlaps = """()=>{const all=[...document.querySelectorAll('#studioBar button,#studioBar input')]
                .filter(e=>e.offsetParent).map(e=>[e.id||e.dataset.space,e.getBoundingClientRect()]);
              return all.flatMap(([a,r],i)=>all.slice(i+1).filter(([,s])=>
                r.left<s.right-.5 && s.left<r.right-.5 && r.top<s.bottom-.5 && s.top<r.bottom-.5)
                .map(([b])=>a+' on '+b))}"""
            self.assertEqual(page.evaluate(overlaps), [])
            page.set_viewport_size({'width': 320, 'height': 700})
            self.assertLessEqual(page.evaluate(OVERFLOW), 0)


if __name__ == '__main__':
    unittest.main()
