"""The one place that starts a headless browser for the tests."""
import os


def launch(pw, **options):
    """PIPELINE_BROWSER_CHANNEL or PIPELINE_BROWSER_PATH pick an installed browser."""
    channel, path = os.getenv('PIPELINE_BROWSER_CHANNEL'), os.getenv('PIPELINE_BROWSER_PATH')
    # With neither, Playwright would start its headless shell, which draws WebGL in
    # software on every core. The full Chromium, headless too, uses the GPU.
    if not channel and not path:
        channel = 'chromium'
    return pw.chromium.launch(headless=True, channel=channel, executable_path=path, **options)
