"""Existing browser regressions, run with python -m unittest pipeline.test_browser."""
import unittest
import os

from playwright.sync_api import sync_playwright

from .run import ROOT, server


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


if __name__ == '__main__':
    unittest.main()
