"""When the live app draws and when it rests: python -m unittest tests.test_performance."""
import unittest

from .test_browser import load_sample, studio

# Counts the frames drawn on each canvas, by the one call every frame begins with,
# and keeps the WebGL contexts to lose one later.
COUNT = """(()=>{ window.__draws={}; window.__gl=[];
  const fill=CanvasRenderingContext2D.prototype.fillRect;
  CanvasRenderingContext2D.prototype.fillRect=function(x,y,w,h){
    if(x===-80 && y===-80 && w===1240 && h===2080) __draws[this.canvas.id||'other']=(__draws[this.canvas.id||'other']||0)+1;
    return fill.call(this,x,y,w,h); };
  const get=HTMLCanvasElement.prototype.getContext;
  HTMLCanvasElement.prototype.getContext=function(kind,...rest){
    const context=get.call(this,kind,...rest); if(kind==='webgl' && context) __gl.push(context); return context; };
})()"""


class PerformanceTests(unittest.TestCase):
    def draws(self, page, canvas='cv', ms=300):
        count = "id=>__draws[id]||0"
        before = page.evaluate(count, canvas)
        page.wait_for_timeout(ms)
        return page.evaluate(count, canvas) - before

    def rest(self, page, canvas='cv'):
        for _ in range(40):
            if not self.draws(page, canvas):
                return
        self.fail(canvas + ' keeps being drawn')

    def picture(self, page, canvas='cv'):
        return page.evaluate('id=>document.getElementById(id).toDataURL()', canvas)

    def assert_wakes(self, page, name, act, canvas='cv'):
        """Shown within moments, then still again."""
        before = self.picture(page, canvas)
        act()
        page.wait_for_timeout(150)
        self.assertNotEqual(self.picture(page, canvas), before, name)
        self.rest(page, canvas)

    def open(self, page):
        page.add_init_script(COUNT)
        page.reload()

    def set(self, page, module, code):
        page.evaluate("async()=>{const m=await import('./js/%s.js'); %s}" % (module, code))

    def test_paused_stage_rests(self):
        with studio() as page:
            self.open(page)
            page.wait_for_function('__draws.cv>20')
            self.assertGreater(self.draws(page), 3, 'the idle stage moves')
            load_sample(page, 10)
            self.rest(page)
            wakes = lambda *args: self.assert_wakes(page, *args)
            wakes('a seek', lambda: self.set(page, 'audio/audio', 'm.audio.currentTime=14'))
            wakes('a style', lambda: page.get_by_role('button', name='Crystal', exact=True).click())
            wakes('a lost WebGL surface', lambda: page.evaluate("""async()=>{
                const lost=window.__lost=__gl.map(gl=>gl.getExtension('WEBGL_lose_context'));
                const {audio}=await import('./js/audio/audio.js');
                lost.forEach(e=>e.loseContext()); await new Promise(r=>setTimeout(r,50));
                audio.currentTime+=.3; await new Promise(r=>setTimeout(r,3500)); }"""))
            fallback = self.picture(page)
            page.evaluate("__lost.forEach(e=>e.restoreContext())")
            page.wait_for_timeout(300)
            self.assertNotEqual(self.picture(page), fallback, 'the surface is back without any input')
            self.rest(page)
            page.click('[data-tool=lyrics]')
            wakes('the lyric height', lambda: page.locator('#lyrPos').evaluate(
                "e=>{ e.value=70; e.dispatchEvent(new Event('input',{bubbles:true})) }"))
            page.click('[data-tool=style]')
            page.get_by_role('button', name='Shatter', exact=True).hover()
            page.wait_for_selector('[data-animating]')
            self.assertEqual(self.draws(page), 0, 'a moving preview leaves the stage alone')
            page.mouse.move(900, 5)
            page.click('#playBtn')
            # Without a graphics card a WebGL style draws only a few frames a second.
            self.assertGreater(self.draws(page, ms=1500), 3, 'playing')
            page.click('#playBtn')
            self.rest(page)

    def test_paused_views_rest(self):
        with studio() as page:
            self.open(page)
            load_sample(page, 10)
            page.click('#compareBtn')
            page.select_option('#compareB', 'builtin:Studio')
            self.rest(page, 'canvasB')
            stage = page.evaluate('__draws.cv')
            seek = "document.querySelector('#compareSeek')"
            self.assert_wakes(page, 'seeking', lambda: page.evaluate(
                f"{seek}.value={seek}.max*.4; {seek}.dispatchEvent(new Event('input'))"), 'canvasB')
            self.assert_wakes(page, 'another style', lambda: page.select_option('#compareB', 'builtin:Silk'), 'canvasB')
            page.keyboard.press('Space')
            page.wait_for_timeout(100)
            self.assertGreater(self.draws(page, 'canvasB'), 3)
            page.keyboard.press('Space')
            self.assertEqual(page.evaluate('__draws.cv'), stage)
            page.keyboard.press('Escape')
            page.wait_for_selector('#compareDialog', state='hidden')
            self.assertGreater(self.draws(page), 0, 'the stage is drawn when it comes back')

            page.click('#smartCreate')
            page.wait_for_selector('#ideasDialog[open]')
            page.evaluate("document.querySelectorAll('.idea canvas').forEach((c,i)=>{c.id='idea'+i})")
            page.wait_for_function('__draws.idea1>3')
            page.keyboard.press('Space')
            self.rest(page, 'idea1')
            self.assert_wakes(page, 'other ideas', lambda: page.click('#ideasMore'), 'idea1')
            self.assert_wakes(page, 'a jump to a section',
                              lambda: page.locator('#ideasSections button').first.click(), 'idea1')

    def test_rests_before_the_song_was_heard(self):
        with studio() as page:
            self.open(page)
            load_sample(page, 10)
            page.wait_for_selector('#saveState:has-text("Saved locally")')
            page.reload()
            page.click('#resumeProject')
            page.wait_for_selector('#player.loaded')
            self.rest(page)
            self.assert_wakes(page, 'a style', lambda: page.get_by_role('button', name='Pulse', exact=True).click())
            # An export hands the stage back with nothing heard either.
            self.set(page, 'core/state', 'Object.assign(m.state,{recRange:true,recFrom:12,recTo:12.5})')
            with page.expect_download(timeout=60000) as saved:
                page.wait_for_selector('#mp4Btn:enabled', state='attached')
                page.evaluate("document.getElementById('mp4Btn').click()")
            self.assertTrue(saved.value.suggested_filename.endswith('.mp4'))
            page.wait_for_function("!document.getElementById('exportDialog').open")
            self.rest(page)

    def test_recording_takes_every_frame(self):
        with studio() as page:
            self.open(page)
            load_sample(page, 10)
            self.rest(page)
            self.set(page, 'export/recorder', """const {state}=await import('./js/core/state.js');
                Object.assign(state,{recRange:true,recFrom:1,recTo:20}); m.startRecording(60);""")
            page.wait_for_function("document.querySelector('#recBtn').classList.contains('recording')")
            share = """()=>new Promise(done=>{ let n=0; const from=__draws.cv;
                const tick=()=>++n<60 ? requestAnimationFrame(tick) : done((__draws.cv-from)/n);
                requestAnimationFrame(tick); })"""
            self.assertGreater(page.evaluate(share), .9)
            self.assertEqual(page.evaluate("[cv.width,cv.height].join()"), '1080,1920')
            self.set(page, 'audio/audio', 'm.audio.pause()')
            page.wait_for_timeout(3500)
            self.assertGreater(page.evaluate(share), .9, 'also while the song is paused')
            with page.expect_download() as saved:
                self.set(page, 'export/recorder', 'm.stopRecording()')
            self.assertTrue(saved.value.suggested_filename)
            self.rest(page)


if __name__ == '__main__':
    unittest.main()
