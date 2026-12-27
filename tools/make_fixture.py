"""
Stored data as the running app writes it, for the migration tests.
Run from the repo root: python tools/make_fixture.py <folder>

It drives the real app in a browser (set PIPELINE_BROWSER_CHANNEL to use an
installed one), so the folder holds what this version of the app stores. It
never overwrites: tests/fixtures/v1/ was made by v1.0 and must stay as it is.
"""
import io
import json
import math
import random
import struct
import sys
import wave
import zlib
from pathlib import Path

ROOT = Path(__file__).resolve().parents[1]
sys.path.insert(0, str(ROOT))

from tests.test_browser import project_action, studio, use_idea  # noqa: E402

RATE = 8000
SONG = 'fixture-song.wav'
LYRICS = '''[00:03.00]Paper boats along the river
[00:08.00]Carry every word we said
[00:13.00]Light it up and let it burn
[00:18.00]We were louder than the city
[00:25.00]Quiet now the water settles
[00:31.00]Hold the morning in your hand
[00:36.00]Light it up and let it burn
[00:40.00]We were louder than the city
[00:43.00]
'''


def song():
    """44 s in four parts that differ in loudness and pitch, 8-bit mono."""
    random.seed(7)
    parts = [(0, 220, .12, False), (11, 440, .75, True), (24, 262, .15, False), (34, 440, .9, True)]
    samples = bytearray()
    for i in range(44 * RATE):
        t = i / RATE
        _, pitch, level, drums = next(p for p in reversed(parts) if t >= p[0])
        value = math.sin(2 * math.pi * pitch * t) * .35 + math.sin(2 * math.pi * pitch * 1.5 * t) * .15
        beat = t % .5
        if drums:
            value += math.sin(2 * math.pi * 60 * beat) * math.exp(-18 * beat) * .8
            value += random.uniform(-.3, .3) * math.exp(-30 * ((t + .25) % .5))
        samples.append(int(128 + 120 * max(-1, min(1, value * level))))
    out = io.BytesIO()
    with wave.open(out, 'wb') as w:
        w.setnchannels(1)
        w.setsampwidth(1)
        w.setframerate(RATE)
        w.writeframes(bytes(samples))
    return out.getvalue()


def png(width, height, colour, other):
    rows = b''.join(b'\0' + b''.join(bytes(other if x < width // 3 and y < height // 3 else colour)
                                     for x in range(width)) for y in range(height))
    def chunk(kind, data):
        return struct.pack('>I', len(data)) + kind + data + struct.pack('>I', zlib.crc32(kind + data))
    return (b'\x89PNG\r\n\x1a\n' + chunk(b'IHDR', struct.pack('>IIBBBBB', width, height, 8, 2, 0, 0, 0)) +
            chunk(b'IDAT', zlib.compress(rows, 9)) + chunk(b'IEND', b''))


def seek(page, time):
    page.evaluate("""async t=>{const {audio}=await import('./js/audio/audio.js');
        audio.pause(); audio.currentTime=t}""", time)
    page.wait_for_timeout(100)


def cuts(page):
    return page.evaluate("async()=>(await import('./js/edit/looks.js')).sequence.cuts")


def between(page, index):
    """A moment inside scene `index` of the cuts."""
    found = cuts(page)
    end = found[index + 1]['time'] if index + 1 < len(found) else 44
    return (found[index]['time'] + end) / 2


def save_version(page):
    page.click('#projectsBtn')
    page.click('#saveVersion')
    page.wait_for_selector('#libraryStatus:has-text("Version saved")')
    page.click('#closeProjects')
    page.wait_for_selector('#projectsDialog', state='hidden')


def make(page):
    page.set_input_files('#fileInput', {'name': SONG, 'mimeType': 'audio/wav', 'buffer': song()})
    page.wait_for_selector('#player.loaded')
    seek(page, 0)
    page.fill('#projectName', 'Fixture v1')
    page.click('[data-tool=lyrics]')
    page.click('#lrcPasteBtn')
    page.fill('#lrcPasteArea', LYRICS)
    page.click('#lrcApplyBtn')
    page.click('#lyrEstimateBtn')
    page.wait_for_selector('#lyrEstimateBtn:has-text("Re-estimate")')

    page.click('#timelineToggle')
    page.click('[data-tool=edit]')
    page.evaluate("document.querySelectorAll('#console details').forEach(d=>{d.open=true})")
    page.set_input_files('#coverInput', {'name': 'cover.png', 'mimeType': 'image/png',
                                         'buffer': png(64, 64, (200, 60, 90), (250, 210, 80))})
    page.set_input_files('#bgInput', {'name': 'background.png', 'mimeType': 'image/png',
                                      'buffer': png(54, 96, (30, 60, 120), (90, 190, 200))})
    page.wait_for_selector('#bgFrame', state='visible')

    page.click('[data-tool=style]')
    page.click('#smartCreate')
    use_idea(page)
    assert len(cuts(page)) >= 3, 'Smart Create gave too few scenes'

    # Two presets of one's own, and favourites of both kinds.
    for look, name in (('Crystal', 'My glass'), ('Ember', 'My fire')):
        seek(page, 0)
        page.get_by_role('button', name=look, exact=True).click()
        page.click('#saveLook')
        page.fill('#saveName', name)
        page.keyboard.press('Enter')
    for name in ('Silk', 'My glass'):
        page.get_by_role('button', name=f'Add {name} to favorites').click()

    # A built-in scene, then a scene carrying the user's own preset.
    seek(page, between(page, 0))
    page.get_by_role('button', name='Pulse', exact=True).click()
    last = len(cuts(page)) - 1
    seek(page, between(page, last))
    page.select_option('#nextLook', label='My glass')
    page.click('#addCut')

    for index, transition in enumerate(['split', 'roll', 'dive', 'cut']):
        if index < len(cuts(page)):
            seek(page, between(page, index))
            page.select_option('#transition', transition)

    # Lettering by hand reaches every scene: built-ins keep only the change.
    page.click('[data-tool=lyrics]')
    page.evaluate("""()=>{const el=document.getElementById('lyrSize'); el.value=117;
        el.dispatchEvent(new Event('input',{bubbles:true}))}""")
    page.locator('#lyricLane button').first.click()
    page.click('#lineLater')
    save_version(page)

    # A second, different version, and then the current edit differs again.
    seek(page, between(page, 1))
    page.click('[data-tool=style]')
    page.select_option('#transition', 'auto')
    page.click('[data-tool=lyrics]')
    page.locator('#lyricLane button').nth(2).click()
    page.click('#lineLater')
    save_version(page)
    seek(page, between(page, 1))
    page.click('[data-tool=style]')
    page.get_by_role('button', name='Silk', exact=True).click()
    seek(page, 12.5)
    page.wait_for_timeout(1000)
    page.wait_for_selector('#saveState:has-text("Saved locally")', state='attached')


def main():
    if len(sys.argv) != 2:
        sys.exit(__doc__)
    target = Path(sys.argv[1])
    if target.exists() and any(p.name != 'README.md' for p in target.iterdir()):
        sys.exit(f'{target} is not empty; fixtures are never overwritten.')
    with studio() as page:
        make(page)
        page.click('#projectsBtn')
        with page.expect_download() as download:
            project_action(page, 'Export .vbproject')
        backup = Path(download.value.path()).read_bytes()
        record = page.evaluate("""async()=>{
          const db=await new Promise(r=>{const q=indexedDB.open('vb.studio.projects');q.onsuccess=()=>r(q.result)});
          const all=await new Promise(r=>{const q=db.transaction('projects').objectStore('projects').getAll();q.onsuccess=()=>r(q.result)});
          db.close();
          const {thumb,...doc}=all[0];
          return doc;
        }""")
        library = page.evaluate("localStorage.getItem('vb.library.v1')")
        key = page.evaluate("Object.keys(localStorage).find(k=>k.startsWith('vb.cuts.1.'))")
        stored = page.evaluate("k=>localStorage.getItem(k)", key)
    target.mkdir(parents=True, exist_ok=True)
    (target / 'project.vbproject').write_bytes(backup)
    dump = lambda value: (json.dumps(value, ensure_ascii=False, indent=1) + '\n').encode()
    (target / 'record.json').write_bytes(dump(record))
    (target / 'library.json').write_bytes(dump(json.loads(library)))
    (target / 'cuts.json').write_bytes(dump({'key': key, 'value': json.loads(stored)}))
    for file in sorted(target.iterdir()):
        print(f'{file.name}: {file.stat().st_size} bytes')


if __name__ == '__main__':
    main()
