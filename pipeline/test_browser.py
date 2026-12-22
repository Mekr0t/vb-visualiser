"""Existing browser regressions, run with python -m unittest pipeline.test_browser."""
import unittest
import os

from playwright.sync_api import sync_playwright

from . import styles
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
