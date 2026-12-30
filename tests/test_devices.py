"""Browsers that can't encode everything, and phones: python -m unittest tests.test_devices."""
import unittest
from contextlib import contextmanager

from .test_browser import RECORDS, ROOT, load_sample, studio
from .test_camera import HAS_PATH, ROLLED, detail
from .test_photo import get

NO_AAC = 'AudioEncoder.isConfigSupported=async config=>({supported:false,config})'
NO_CODECS = 'delete window.VideoEncoder; delete window.AudioEncoder; delete window.VideoFrame'
BROKEN_AAC = "AudioEncoder.isConfigSupported=()=>Promise.reject(new TypeError('no'))"
NO_60 = """const ask=VideoEncoder.isConfigSupported.bind(VideoEncoder);
    VideoEncoder.isConfigSupported=async c=>c.codec==='avc1.64002A'?{supported:false,config:c}:ask(c);"""
WEBM_ONLY = "MediaRecorder.isTypeSupported=type=>type.startsWith('video/webm')"

IPHONE = ('Mozilla/5.0 (iPhone; CPU iPhone OS 18_6 like Mac OS X) AppleWebKit/605.1.15 '
          '(KHTML, like Gecko) Version/26.0 Mobile/15E148 Safari/604.1')

# The part of iPhone WebKit that Chromium lacks, for audio elements. Nothing is
# loaded past the metadata until a "player item" exists, made by play(), or by a
# seek while preload is below auto (SEEK_CREATES). A seek to another time with no
# item never ends: that time is reported for good and nothing moves again.
# window.engine.position() is where the sound really is.
IPHONE_AUDIO = """(()=>{
  Object.defineProperty(navigator,'userAgent',{configurable:true,get:()=>AGENT});
  const proto=HTMLMediaElement.prototype, of=name=>Object.getOwnPropertyDescriptor(proto,name);
  const time=of('currentTime'), ready=of('readyState'), source=of('src'), play=proto.play;
  const players=new WeakMap();
  const player=el=>players.get(el)||players.set(el,{item:false,data:false,stuck:null}).get(el);
  const sound=el=>el instanceof HTMLAudioElement;
  const create=el=>{
    const p=player(el);
    if(p.item) return;
    p.item=true;
    // The data arrives later. Had Chromium got it by then, its events were swallowed.
    setTimeout(()=>{
      p.data=true;
      if(ready.get.call(el)>=2) for(const type of ['loadeddata','canplay']) el.dispatchEvent(new Event(type));
    },50);
  };
  const Native=window.Audio;
  window.Audio=function(){
    const el=new Native();
    for(const type of ['loadeddata','canplay','canplaythrough'])
      el.addEventListener(type,e=>{ if(!player(el).data) e.stopImmediatePropagation(); });
    window.engine={position:()=>time.get.call(el),item:()=>player(el).item};
    return el;
  };
  Object.defineProperty(proto,'src',{...source,set(url){ players.delete(this); source.set.call(this,url); }});
  Object.defineProperty(proto,'readyState',{...ready,get(){
    const state=ready.get.call(this);
    return sound(this) && !player(this).data ? Math.min(state,1) : state;
  }});
  Object.defineProperty(proto,'currentTime',{...time,
    get(){ return sound(this) && player(this).stuck!==null ? player(this).stuck : time.get.call(this); },
    set(to){
      if(!sound(this)) return time.set.call(this,to);
      const p=player(this);
      if(p.stuck!==null) return;
      if(SEEK_CREATES && this.preload!=='auto' && ready.get.call(this)) create(this);
      if(!p.item && ready.get.call(this) && to!==time.get.call(this)){ p.stuck=to; return; }
      time.set.call(this,to);
    }});
  proto.play=function(){ if(sound(this)) create(this); return play.call(this); };
})()"""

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


def iphone_audio(seek_creates):
    return IPHONE_AUDIO.replace('AGENT', repr(IPHONE)).replace('SEEK_CREATES', str(seek_creates).lower())


@contextmanager
def refreshed(seek_creates):
    """An iPhone with the sample left at 5 s, after a page refresh."""
    with studio() as page:
        page.add_init_script(iphone_audio(seek_creates))
        page.reload()
        load_sample(page, 5)
        # Saved with that position, then the refresh.
        for _ in range(100):
            if [round(doc['current']['position'], 1) for doc in page.evaluate(RECORDS)] == [5]:
                break
            page.wait_for_timeout(100)
        page.wait_for_selector('#saveState:has-text("Saved locally")', state='attached')
        page.reload()
        if 'project=' not in page.url:
            page.click('#resumeProject')
        page.wait_for_selector('#player.loaded')
        page.wait_for_function("document.querySelector('#timeLabel').textContent.startsWith('0:05')")
        yield page


def position(page):
    return page.evaluate('engine.position()')


def scrub(page, seconds):
    """Drags the timeline there, as a finger would: past other places on the way."""
    page.evaluate("""async t=>{const {audio}=await import('./js/audio/audio.js');
        const seek=document.getElementById('seek');
        for(const [type,at] of [['input',t-5],['change',t]]){
          seek.value=at/audio.duration*seek.max;
          seek.dispatchEvent(new Event(type,{bubbles:true}));
        }}""", seconds)
    page.wait_for_function(f"document.querySelector('#timeLabel').textContent.startsWith('0:{seconds:02}')")


class DeviceTests(unittest.TestCase):
    def opened(self, page):
        return page.evaluate("document.querySelector('#otherWays').open")

    def plays_from(self, page, seconds):
        page.click('#playBtn')
        page.wait_for_function('engine.position()>.3')
        self.assertGreater(position(page), seconds - .1)
        self.assertLess(position(page), seconds + 3)

    def seeks_to(self, page, seconds, playing):
        scrub(page, seconds)
        # Soon: playing from somewhere earlier would get there in the end.
        page.wait_for_function(f'engine.position()>{seconds}-.1 && engine.position()<{seconds}+{3 if playing else .1}',
                               timeout=3000)

    def test_iphone_timeline_after_a_refresh(self):
        with refreshed(True) as page:
            self.plays_from(page, 5)
            self.seeks_to(page, 20, playing=True)
            page.click('#playBtn')
            self.seeks_to(page, 12, playing=False)
            self.plays_from(page, 12)

    def test_iphone_timeline_before_there_is_a_player(self):
        """Should the seek not make one, the position waits for play."""
        with refreshed(False) as page:
            self.assertFalse(page.evaluate('engine.item()'))
            scrub(page, 20)
            scrub(page, 12)
            self.plays_from(page, 12)
            self.seeks_to(page, 25, playing=True)
            page.click('#playBtn')
            self.seeks_to(page, 8, playing=False)

    def test_iphone_position_stays_with_its_song(self):
        with refreshed(False) as page:
            self.assertFalse(page.evaluate('engine.item()'))
            page.set_input_files('#fileInput', ROOT / 'demo/track.wav')
            page.wait_for_function('engine.item() && engine.position()>.3')
            self.assertLess(position(page), 3)

    def test_desktop_audio_is_untouched(self):
        with studio() as page:
            load_sample(page, 2)
            # The iPhone workaround is off: nothing held back, the position is the element's own.
            self.assertEqual(page.evaluate("""async()=>{const {audio}=await import('./js/audio/audio.js');
                const own=Object.getOwnPropertyDescriptor(HTMLMediaElement.prototype,'currentTime');
                return [own.get.call(audio),audio.currentTime,audio.preload]}"""), [2, 2, 'auto'])

    def test_iphone_can_pick_every_file(self):
        """Its Safari greys out songs when asked for audio, so it isn't asked."""
        agents = {'iPhone': (IPHONE, 5, None),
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
                                 "MP4 needs AAC sound, which this browser can't encode. "
                                 'Try Edge or Chrome on Windows or Mac, or record in real time below.')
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

    def test_a_photo_on_a_phone(self):
        """Picked, animated, its point dragged, the phone turned, saved and made into a video."""
        with studio() as desktop, touch(desktop, 390, 844) as page:
            load_sample(page, 10)
            page.tap('[data-space=studio]')
            page.tap('[data-tool=edit]')
            page.tap('#sec-bg summary')
            with page.expect_file_chooser() as chooser:
                page.tap('#bgBtn')
            chooser.value.set_files({'name': 'IMG_0001.jpg', 'mimeType': 'image/png', 'buffer': detail(page, 900, 1200)})
            page.wait_for_selector('#photoCtl:visible')
            page.tap('#photoSeg [data-photo=image]')
            page.wait_for_function(HAS_PATH)
            finger = page.context.new_cdp_session(page)

            def drag(start, end):
                """A finger over the pad, both ends as shares of it."""
                pad = page.locator('#focusPad')
                pad.scroll_into_view_if_needed()
                scrolled = page.evaluate("document.querySelector('#console').scrollTop")
                box = pad.bounding_box()
                for i in range(6):
                    x, y = (a + (b - a) * i / 5 for a, b in zip(start, end))
                    finger.send('Input.dispatchTouchEvent', {'type': 'touchMove' if i else 'touchStart', 'touchPoints': [
                        {'x': box['x'] + box['width'] * x, 'y': box['y'] + box['height'] * y}]})
                finger.send('Input.dispatchTouchEvent', {'type': 'touchEnd', 'touchPoints': []})
                focus, = get(page, 'focus')
                for value, wanted in zip(focus, end, strict=True):
                    self.assertAlmostEqual(value, wanted, delta=.03)
                self.assertEqual(page.evaluate("document.querySelector('#console').scrollTop"), scrolled, 'the panel stays')
                return focus

            focus = drag((.3, .8), (.7, .2))
            self.assertEqual(page.get_attribute('#undoBtn', 'aria-label'), 'Undo Focus point')
            for size in ((844, 390), (390, 844)):
                page.set_viewport_size({'width': size[0], 'height': size[1]})
                page.wait_for_timeout(300)
                self.assertEqual(get(page, 'focus', 'photoMode'), [focus, 'image'])
                self.assertLessEqual(page.evaluate(OVERFLOW), 0, size)
                page.locator('#focusPad').scroll_into_view_if_needed()
                pad, console = page.locator('#focusPad').bounding_box(), page.evaluate(BOXES)['console']
                self.assertAlmostEqual(pad['width'] / pad['height'], .75, delta=.02)
                self.assertGreaterEqual(pad['x'], console['left'])
                self.assertLessEqual(pad['x'] + pad['width'], console['right'] + 1)
                focus = drag((.2, .4), (.4 if size[0] > size[1] else .65, .3))

            page.wait_for_timeout(600)
            page.wait_for_selector('#saveState:has-text("Saved locally")', state='attached')
            page.reload()
            if 'project=' not in page.url:
                page.tap('#resumeProject')
            page.wait_for_selector('#player.loaded')
            page.wait_for_function("!document.querySelector('#photoCtl').hidden")
            self.assertEqual(get(page, 'focus', 'photoMode', 'photoMove'), [focus, 'image', True])
            page.tap('#openExport')
            page.tap('#shortClip')
            page.wait_for_selector('#mp4Btn:enabled')
            with page.expect_download(timeout=60000) as download:
                page.tap('#mp4Btn')
            self.assertTrue(download.value.suggested_filename.endswith('.mp4'))

    def test_a_photo_without_mp4(self):
        """No WebCodecs: the animated photo can still be recorded, along the same path."""
        with altered(NO_CODECS) as page:
            page.wait_for_function("document.querySelector('#otherWays').open")
            self.assertTrue(page.is_disabled('#mp4Btn'))
            self.assertEqual(page.inner_text('#exportSummary'),
                             "This browser can't encode MP4 video. "
                             'Try Edge or Chrome on Windows or Mac, or record in real time below.')
            page.set_input_files('#bgInput', {'name': 'photo.png', 'mimeType': 'image/png', 'buffer': detail(page, 900, 1200)})
            page.wait_for_selector('#photoCtl', state='attached')
            page.evaluate("document.querySelector('#photoSeg [data-photo=image]').click()")
            page.click('#recBtn')
            page.wait_for_function(ROLLED)
            path, = get(page, 'photoPath')
            self.assertFalse(path.get('even'))
            with page.expect_download() as download:
                page.click('#recBtn')
            self.assertGreater(download.value.path().stat().st_size, 10000)
            self.assertEqual(get(page, 'photoPath'), [path])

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
