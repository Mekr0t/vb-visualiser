"""Focused phase 2/3 browser checks, using existing local demo material."""
import unittest

from playwright.sync_api import sync_playwright

from pipeline.run import ROOT, load_track, server
from tests.browser import launch


class PreviewBrowserTests(unittest.TestCase):
    def test_candidate_replacement_and_real_preview(self):
        inputs = {'/input/song.wav': ROOT / 'demo/track.wav',
                  '/input/lyrics.lrc': ROOT / 'demo/track.lrc'}
        with server(inputs) as origin, sync_playwright() as pw:
            browser = launch(pw, args=['--autoplay-policy=no-user-gesture-required'])
            try:
                page = browser.new_page()
                errors = []
                page.on('pageerror', lambda error: errors.append(str(error)))
                page.route('https://**/*', lambda route: route.abort())
                page.goto(origin + '/automation.html', wait_until='domcontentloaded')
                page.wait_for_function('!!window.pipeline')
                load_track(page, {'song': '/input/song.wav', 'name': 'demo.wav',
                                 'lyrics': '/input/lyrics.lrc'})
                original = page.evaluate('''async () => {
                    const {currentPrefs}=await import('./js/core/prefs.js'); return currentPrefs();
                }''')
                page.evaluate("pipeline.settings({safe:true,wm:false,wmText:'old candidate',fxTrails:100})")
                rejected = page.evaluate('''() => {
                    try{ pipeline.settings({theme:'neon',lyrSize:999},{replace:true}); return false; }
                    catch(_){ return true; }
                }''')
                self.assertTrue(rejected)
                self.assertTrue(page.evaluate("async()=> (await import('./js/core/state.js')).state.safe"))
                page.evaluate("pipeline.settings({theme:'neon',lyrFont:'system'},{replace:true})")
                now = page.evaluate("async()=> (await import('./js/core/prefs.js')).currentPrefs()")
                for key in ('safe', 'wm', 'wmText', 'fxTrails'):
                    self.assertEqual(now[key], original[key], key)
                for target in (0.4, 0.8):
                    actual = page.evaluate('t => pipeline.preview(t,0.2)', target)
                    self.assertLess(abs(actual-target), 0.2)
                    self.assertTrue(page.evaluate("async()=> (await import('./js/audio/audio.js')).audio.paused"))
                # Nothing but the preview itself has the song analysed here.
                planned = "async()=>{const {planFor}=await import('./js/audio/director.js'); " \
                    "return !!planFor((await import('./js/core/state.js')).state.audioFile)}"
                self.assertFalse(page.evaluate(planned))
                page.evaluate("pipeline.settings({director:true},{replace:true})")
                page.evaluate('pipeline.preview(.4,.2)')
                self.assertTrue(page.evaluate(planned), 'the camera of the Director is in the picture')
                self.assertTrue(page.evaluate('''async () => {
                    try{ await pipeline.preview(Infinity); return false; }catch(_){ return true; }
                }'''))
                self.assertFalse(errors, errors)
            finally:
                browser.close()


if __name__ == '__main__':
    unittest.main()
