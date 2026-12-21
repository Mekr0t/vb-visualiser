"""Existing browser regressions, run with python -m unittest pipeline.test_browser."""
import unittest
import os

from playwright.sync_api import sync_playwright

from .run import ROOT, load_track, server


class BrowserTests(unittest.TestCase):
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


if __name__ == '__main__':
    unittest.main()
