"""
What an MP4 export costs, with the photo animation and without it: time, and the
memory of all processes of the browser that makes it. Windows only.
Run from the repo root, with nothing else running: python tools/measure_export.py

  --seconds N    stretch of the song to export (default 45; 300 is all of it)
  --both         9:16 and 16:9, as Export several files does (default 9:16 alone)
  --cancel       stop halfway instead
  --only on|off  one variant instead of off, on; `image` is Animate Image

The scene is the same in every variant: a synthesised song of five minutes, a
photo of 12 megapixels, Bars, lyrics, and a cut every 14 s. `on` adds Image +
Visualizer: the camera and a photo transition at every cut. Each run gets a
browser of its own.
"""
import argparse
import ctypes
import io
import sys
import tempfile
import time
import wave
from ctypes import wintypes
from pathlib import Path

import numpy as np
from playwright.sync_api import sync_playwright

ROOT = Path(__file__).resolve().parents[1]
sys.path.insert(0, str(ROOT))

from pipeline.run import server  # noqa: E402
from tests.browser import launch  # noqa: E402

LENGTH, RATE = 300, 44100
WORDS = 'velora tamine osk lumeri dareth ponu silvane orrik maleta uvenn'.split()

SCENE = """async([variant,seconds,both,lyrics])=>{
  const c=document.createElement('canvas'); c.width=3000; c.height=4000;
  const x=c.getContext('2d'), g=x.createLinearGradient(0,0,3000,4000);
  g.addColorStop(0,'#16365c'); g.addColorStop(.6,'#c9804a'); g.addColorStop(1,'#2a1c22');
  x.fillStyle=g; x.fillRect(0,0,3000,4000);
  for(let i=0;i<9000;i++){
    const n=k=>Math.abs(Math.sin(i*k)*43758.5)%1;
    x.fillStyle=`hsla(${n(1.7)*360},50%,${20+n(2.3)*60}%,.35)`;
    x.fillRect(n(3.1)*3000,n(4.7)*4000,10+n(5.9)*90,10+n(6.1)*60);
  }
  const {state}=await import('./js/core/state.js'), {sequence,captureCurrentStyle}=await import('./js/edit/looks.js');
  const {buildCustomBg}=await import('./js/render/assets.js'), {applyImagePalette}=await import('./js/render/palette.js');
  const {ingestLyricsText}=await import('./js/lyrics/lyrics.js');
  const photo=new Image(); photo.src=c.toDataURL('image/jpeg',.9); await photo.decode();
  buildCustomBg(photo); applyImagePalette(photo,true);
  ingestLyricsText(lyrics,'measured');
  const on=variant!=='off';
  Object.assign(state,{customBg:true,theme:'image',mode:'bars',visualiser:true,lyrics:true,recFps:60,
    photoMode:variant==='on'?'both':variant,photoMove:on,photoAmount:60,focus:[.62,.4],
    recRange:seconds<300,recFrom:100,recTo:100+seconds,multiExport:both,exportVertical:'range',exportWide:'range'});
  if(seconds>200) state.recFrom=0, state.recTo=seconds;
  sequence.file=state.audioFile;
  sequence.cuts=Array.from({length:20},(_,i)=>({time:14*(i+1),name:'Own '+i,transition:'cut',
    photo:['sweep','focus','pulse'][i%3],style:{...captureCurrentStyle()}}));
  document.dispatchEvent(new Event('vb:range'));
}"""


class Counters(ctypes.Structure):
    _fields_ = [('cb', wintypes.DWORD), ('faults', wintypes.DWORD),
                *[(name, ctypes.c_size_t) for name in ('peak_set', 'set', 'a', 'b', 'c', 'd', 'pagefile', 'peak', 'private')]]


KERNEL = ctypes.WinDLL('kernel32')
KERNEL.OpenProcess.restype = wintypes.HANDLE
KERNEL.CloseHandle.argtypes = [wintypes.HANDLE]
KERNEL.K32GetProcessMemoryInfo.argtypes = [wintypes.HANDLE, ctypes.c_void_p, wintypes.DWORD]


def private(pid):
    """Bytes of memory that belong to one process alone."""
    handle = KERNEL.OpenProcess(0x1000, False, pid)       # PROCESS_QUERY_LIMITED_INFORMATION
    if not handle:
        return 0
    try:
        found = Counters(cb=ctypes.sizeof(Counters))
        KERNEL.K32GetProcessMemoryInfo(handle, ctypes.byref(found), found.cb)
        return found.private
    finally:
        KERNEL.CloseHandle(handle)


def song():
    """Verses and choruses of 20 s that differ in loudness, with drums and a held chord."""
    t = np.arange(LENGTH * RATE) / RATE
    loud = np.where((t // 20) % 2 == 1, 1, .3)
    beat, back = t % .5, (t + .5) % 1
    chord = sum(np.sin(2 * np.pi * f * t) for f in (220, 277.2, 329.6)) * .08
    kick = np.sin(2 * np.pi * 55 * beat) * np.exp(-16 * beat) * .6
    snare = np.random.default_rng(7).uniform(-.3, .3, len(t)) * np.exp(-24 * back)
    data = io.BytesIO()
    with wave.open(data, 'wb') as out:
        out.setparams((2, 2, RATE, 0, 'NONE', ''))
        mono = np.clip((chord + kick + snare) * loud, -1, 1) * 32000
        out.writeframes(np.repeat(mono.astype('<i2'), 2).tobytes())
    return data.getvalue()


def lyrics():
    lines = [f'[{s // 60:02}:{s % 60:02}.00]' + ' '.join(WORDS[(s + 3 * k) % 10] for k in range(5))
             for s in range(4, LENGTH - 4, 4)]
    return '\n'.join(lines)


def measure(track, variant, args, folder):
    with server({'/': ROOT / 'index.html'}) as origin, sync_playwright() as pw:
        browser = launch(pw)
        try:
            context = browser.new_context(viewport={'width': 1280, 'height': 900})
            context.route('https://**/*', lambda route: route.abort())
            page = context.new_page()
            page.goto(origin + '/?demo=0', wait_until='domcontentloaded')
            page.set_input_files('#fileInput', track)
            page.wait_for_selector('#player.loaded')
            page.evaluate("async()=>(await import('./js/audio/audio.js')).audio.pause()")
            page.evaluate(SCENE, [variant, args.seconds, args.both, lyrics()])
            # Analysed, and settled.
            page.evaluate("async()=>(await import('./js/edit/prepare.js')).prepareTake()")
            page.wait_for_timeout(5000)
            system = browser.new_browser_cdp_session()

            def memory():
                found = system.send('SystemInfo.getProcessInfo')['processInfo']
                return sum(private(process['id']) for process in found) / 2**20

            def rest(after):
                page.wait_for_timeout(after * 1000)
                return round(memory())

            status = lambda: page.evaluate("document.querySelector('#recStatus').textContent")
            done = lambda: page.evaluate("document.querySelector('#exportDialog progress').value")
            before, files, seen = rest(0), [], []
            page.on('download', lambda file: files.append(file))
            page.click('[data-tool=export]')
            page.wait_for_selector('#mp4Btn:enabled')
            started = time.monotonic()
            page.click('#mp4Btn')
            while page.evaluate("document.querySelector('#exportDialog').open"):
                seen.append(memory())
                if args.cancel and (done() or 0) >= .5:
                    page.click('#exportDialog button')
                    page.wait_for_selector('#exportDialog', state='hidden')
                    break
                page.wait_for_timeout(500)
            took = time.monotonic() - started
            said = status()
            sizes = []
            for number, file in enumerate(files):
                path = folder / f'{number}.mp4'
                file.save_as(path)
                sizes.append(round(path.stat().st_size / 2**20))
                file.delete()
                path.unlink()
            print(f'{variant:6}{took:8.1f} s   peak {max(seen):5.0f} MB   before {before:5}   '
                  f'10 s after {rest(10):5}   60 s after {rest(50):5}   files {sizes}   {said}', flush=True)
        finally:
            browser.close()


def main():
    parser = argparse.ArgumentParser(description='Measures MP4 exports.')
    parser.add_argument('--seconds', type=int, default=45)
    parser.add_argument('--both', action='store_true')
    parser.add_argument('--cancel', action='store_true')
    parser.add_argument('--only', choices=('off', 'on', 'image'))
    args = parser.parse_args()
    with tempfile.TemporaryDirectory(ignore_cleanup_errors=True) as folder:
        track = Path(folder) / 'song.wav'
        track.write_bytes(song())
        for variant in [args.only] if args.only else ('off', 'on'):
            measure(track, variant, args, Path(folder))


if __name__ == '__main__':
    main()
