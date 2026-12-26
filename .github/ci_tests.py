"""CI helper, run from the repository root.

  ci_tests.py check-browser                  can this browser do what the tests need?
  ci_tests.py fast                           every test that needs no browser
  ci_tests.py browser --shard I --shards N   one share of the browser tests (I from 0)
  ci_tests.py plan --shards N                print and verify the split, run nothing
"""
import argparse
import inspect
import os
import re
import sys
import unittest
from pathlib import Path

ROOT = Path(__file__).resolve().parents[1]
sys.path.insert(0, str(ROOT))

# A module that imports either of these goes to the browser shards.
# A wrong guess only changes which job runs it: both jobs have the browser.
NEEDS_BROWSER = re.compile(r'^\s*(from|import)\s.*(playwright|test_browser)', re.M)
# Rough relative durations, only for balance; anything not listed counts as 1.
WEIGHTS = {'test_existing_suite': 4}


def discover():
    """Every test under tests/, as (fast, browser) lists."""
    loader = unittest.TestLoader()
    found = loader.discover(str(ROOT / 'tests'), top_level_dir=str(ROOT))
    if loader.errors:
        sys.exit('Test discovery failed:\n' + '\n'.join(loader.errors))

    def flatten(suite):
        for item in suite:
            yield from flatten(item) if isinstance(item, unittest.TestSuite) else [item]

    tests = sorted(flatten(found), key=lambda test: test.id())
    ids = [test.id() for test in tests]
    if len(ids) != len(set(ids)):
        sys.exit('The same test was discovered twice')
    fast, browser = [], []
    for test in tests:
        source = inspect.getsource(sys.modules[type(test).__module__])
        (browser if NEEDS_BROWSER.search(source) else fast).append(test)
    return fast, browser


def split(tests, count):
    """Heaviest first, each into the lightest shard so far."""
    shards, loads = [[] for _ in range(count)], [0] * count
    weight = lambda test: WEIGHTS.get(test.id().rsplit('.', 1)[-1], 1)
    for test in sorted(tests, key=lambda test: (-weight(test), test.id())):
        lightest = loads.index(min(loads))
        shards[lightest].append(test)
        loads[lightest] += weight(test)
    if sorted(t.id() for s in shards for t in s) != sorted(t.id() for t in tests):
        sys.exit('The shards do not add up to the discovered tests')
    if not all(shards):
        sys.exit(f'Empty shard: {len(tests)} tests in {count} shards')
    return shards


def run(tests):
    if not tests:
        sys.exit('No tests selected')
    result = unittest.TextTestRunner(verbosity=2, durations=0).run(unittest.TestSuite(tests))
    if result.skipped:
        sys.exit(f'Skipped tests are not allowed in CI: {[t.id() for t, _ in result.skipped]}')
    if result.testsRun != len(tests):
        sys.exit(f'Selected {len(tests)} tests but ran {result.testsRun}')
    sys.exit(not result.wasSuccessful())


# Encodes a little of each format the app exports, as isConfigSupported alone can be optimistic.
PROBE = """async()=>{
  const report={};
  const attempt=async(name,work)=>{
    try{ await work(); report[name]='ok'; }catch(e){ report[name]='MISSING: '+e.message; }
  };
  const encode=async(Encoder,config,feed)=>{
    if(!(await Encoder.isConfigSupported(config)).supported) throw Error('unsupported config');
    let chunks=0, failure=null;
    const encoder=new Encoder({output:()=>chunks++,error:e=>{failure=e}});
    encoder.configure(config); feed(encoder); await encoder.flush(); encoder.close();
    if(failure) throw failure;
    if(!chunks) throw Error('no output');
  };
  const picture=(width,height)=>encoder=>{
    const canvas=new OffscreenCanvas(width,height); canvas.getContext('2d').fillRect(0,0,9,9);
    const frame=new VideoFrame(canvas,{timestamp:0,duration:33333});
    encoder.encode(frame,{keyFrame:true}); frame.close();
  };
  for(const [codec,framerate] of [['avc1.640028',30],['avc1.64002A',60]])
    for(const [width,height] of [[1080,1920],[1920,1080]])
      await attempt(`H.264 ${width}x${height} ${framerate} fps`,()=>encode(VideoEncoder,
        {codec,width,height,framerate,bitrate:8e6,avc:{format:'avc'},latencyMode:'realtime'},picture(width,height)));
  for(const sampleRate of [44100,48000])
    await attempt(`AAC ${sampleRate} Hz`,()=>encode(AudioEncoder,
      {codec:'mp4a.40.2',numberOfChannels:2,sampleRate,bitrate:160000},encoder=>{
        const data=new AudioData({format:'f32-planar',sampleRate,numberOfChannels:2,numberOfFrames:4096,
          timestamp:0,data:new Float32Array(8192)});
        encoder.encode(data); data.close();
      }));
  await attempt('VP9',()=>encode(VideoEncoder,
    {codec:'vp09.00.10.08',width:160,height:288,bitrate:1e5},picture(160,288)));
  await attempt('WebGL',()=>{
    const gl=document.createElement('canvas').getContext('webgl');
    if(!gl) throw Error('no context');
    const info=gl.getExtension('WEBGL_debug_renderer_info');
    report.renderer=gl.getParameter(info?info.UNMASKED_RENDERER_WEBGL:gl.RENDERER);
  });
  await attempt('MediaRecorder',async()=>{
    const {isSupported,bestMime}=await import('./js/export/recorder.js');
    if(!isSupported()) throw Error('unsupported');
    report.recording=bestMime();
  });
  return report;
}"""


def check_browser():
    from playwright.sync_api import sync_playwright

    from pipeline.run import server

    with server({}) as origin, sync_playwright() as pw:
        browser = pw.chromium.launch(headless=True, channel=os.getenv('PIPELINE_BROWSER_CHANNEL'),
                                     executable_path=os.getenv('PIPELINE_BROWSER_PATH'))
        try:
            print('Browser', os.getenv('PIPELINE_BROWSER_CHANNEL') or 'chromium', browser.version)
            page = browser.new_page()
            page.goto(origin + '/automation.html', wait_until='domcontentloaded')
            report = page.evaluate(PROBE)
        finally:
            browser.close()
    for name, value in report.items():
        print(f'  {name}: {value}')
    missing = [name for name, value in report.items() if str(value).startswith('MISSING')]
    if missing:
        sys.exit('This browser cannot run the export tests, missing: ' + ', '.join(missing))


def main():
    parser = argparse.ArgumentParser()
    parser.add_argument('command', choices=('check-browser', 'fast', 'browser', 'plan'))
    parser.add_argument('--shard', type=int)
    parser.add_argument('--shards', type=int)
    args = parser.parse_args()
    if args.command == 'check-browser':
        return check_browser()
    fast, browser = discover()
    if args.command == 'fast':
        return run(fast)
    if not args.shards or args.shards < 1:
        parser.error('--shards is required')
    shards = split(browser, args.shards)
    if args.command == 'plan':
        print(f'{len(fast)} fast tests, {len(browser)} browser tests')
        for index, shard in enumerate(shards):
            print(f'shard {index}: {len(shard)} tests')
            for test in shard:
                print('  ' + test.id())
        return
    if args.shard is None or not 0 <= args.shard < args.shards:
        parser.error('--shard must be from 0 to --shards - 1')
    run(shards[args.shard])


if __name__ == '__main__':
    main()
