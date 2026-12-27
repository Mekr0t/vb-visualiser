"""Stored work stays readable, run with python -m unittest tests.test_migration.

tests/fixtures/v1/ is what v1.0 stored. The next version is simulated by serving
patched copies of the modules: one more style key, one more setting, one more
project option. How many versions there are already is read from the code, so
these tests stay as they are when a setting is added.
"""
import base64
import copy
import json
import os
import re
import unittest
import zlib
from contextlib import contextmanager
from pathlib import Path

from playwright.sync_api import sync_playwright

from pipeline.run import ROOT, server
from tests.test_browser import project_action

FIXTURES = ROOT / 'tests/fixtures/v1'
read = lambda name: json.loads((FIXTURES / name).read_text(encoding='utf-8'))
RECORD, LIBRARY, CUTS = read('record.json'), read('library.json'), read('cuts.json')
BACKUP = (FIXTURES / 'project.vbproject').read_bytes()

# What v1.0 stored. These are history: a later setting goes into ADDED in
# js/core/schema.js, not here.
V1_STYLE = ('mode theme visualiser flash particles shake card lyrCaps lyrThemeColor lyrColor lyrAnim '
            'lyrFont lyrSize lyrPos lyrOutline fxTrails fxZoom fxGlitch fxVignette fxGrain typeSource '
            'shakeIntensity customAccents customBgColor').split()
V1_LETTERING = 'lyrCaps lyrThemeColor lyrColor lyrAnim lyrFont lyrSize lyrPos lyrOutline'.split()
V1_PREFS = ('format mode theme visualiser flash particles shake card artBg wm safe lyrics sensV '
            'bgDarkness shakeIntensity wmText recFps panelW safeZone multiExport exportVertical '
            'exportWide fxTrails fxZoom fxGlitch fxVignette fxGrain typeSource lyrFont lyrSize lyrPos '
            'lyrOutline lyrColor lyrThemeColor lyrCaps lyrAnim customAccents customBgColor openSections '
            'estimateMode director studio').split()
V1_OPTIONS = ('title artist recRange recFrom recTo customBg useCustomArt videoBg vidRate bgFit bgZoom '
              'bgX bgY coverFit coverZoom coverX coverY vidFit vidZoom vidX vidY').split()


def unpack(data):
    """A backup as (manifest, {key: bytes})."""
    length = int.from_bytes(data[4:8], 'little')
    manifest = json.loads(data[12:12 + length])
    media, offset = {}, 12 + length
    for item in manifest['files']:
        media[item['key']] = data[offset:offset + item['size']]
        offset += item['size']
    return manifest, media


def pack(manifest, media):
    text = json.dumps(manifest).encode()
    return (b'VBP1' + len(text).to_bytes(4, 'little') + zlib.crc32(text).to_bytes(4, 'little') + text +
            b''.join(media[item['key']] for item in manifest['files']))


MANIFEST, MEDIA = unpack(BACKUP)
SONG = {'name': 'fixture-song.wav', 'mimeType': 'audio/wav',
        'buffer': MEDIA[RECORD['current']['files']['audio']]}


# What the simulated next version adds.
NEXT = {'settings': {'fxNew': 10, 'newSetting': 'old'}, 'style': ['fxNew'], 'options': {'newOption': 'old'}}


def patched(name):
    """The module as the next version would have it."""
    source = (ROOT / name).read_text(encoding='utf-8')
    for old, new in {
        'js/core/state.js': [(r'recFps:30,', "fxNew:70, newSetting:'mine', newOption:'mine', recFps:30,")],
        'js/core/prefs.js': [(r'export const KEYS=\[', "export const KEYS=['fxNew','newSetting',"),
                             (r'const VALID=\{', 'const VALID={fxNew:v=>v>=0&&v<=100,')],
        'js/edit/looks.js': [(r"'typeSource',", "'fxNew','typeSource',")],
        'js/projects/projects.js': [(r'export const extras=\[', "export const extras=['newOption',")],
        'js/core/schema.js': [(r'export const SCHEMA=', f'ADDED.push({json.dumps(NEXT)});\nexport const SCHEMA=')],
    }[name]:
        source, count = re.subn(old, lambda _: new, source)
        assert count == 1, (name, old)
    return source


PATCHED = ['js/core/state.js', 'js/core/prefs.js', 'js/edit/looks.js', 'js/projects/projects.js',
           'js/core/schema.js']


class App:
    """A server and a browser; profile() is a new one with empty storage."""

    def __init__(self, origin, browser):
        self.origin, self.browser, self.errors, self.next = origin, browser, [], False
        page = browser.new_page()
        page.goto(origin + '/js/core/schema.js')
        self.now = page.evaluate("""async()=>{
          const {SCHEMA,ADDED}=await import('/js/core/schema.js'); return {SCHEMA,ADDED}}""")
        page.close()

    @property
    def schema(self):
        """The version of the app being served."""
        return self.now['SCHEMA'] + self.next

    @property
    def added(self):
        return self.now['ADDED'] + [NEXT] * self.next

    # What that app makes of v1 work: the same, with the fixed values of all keys since.

    def style(self, was):
        return {**{key: part['settings'][key] for part in self.added for key in part.get('style', [])}, **was}

    def cuts(self, was):
        return [{**cut, 'style': self.style(cut['style'])} if 'style' in cut else cut for cut in was]

    def presets(self, was):
        return [{**preset, 'style': self.style(preset['style'])} for preset in was]

    def entry(self, was):
        new = lambda name: {key: value for part in self.added for key, value in part.get(name, {}).items()}
        return {**was, 'prefs': {**new('settings'), **was['prefs']},
                'options': {**new('options'), **was['options']}, 'cuts': self.cuts(was['cuts'])}

    def stored_cuts(self, text):
        """The cuts in localStorage: a bare array while there is one version."""
        value = json.loads(text)
        if self.schema == 1:
            assert isinstance(value, list), value
            return value
        assert value['schema'] == self.schema, value['schema']
        return value['cuts']

    def profile(self):
        context = self.browser.new_context(viewport={'width': 1280, 'height': 900})
        context.route('https://**/*', lambda route: route.abort())
        # Routed in both versions, so that switching never meets a cached module.
        for name in PATCHED:
            context.route(f'{self.origin}/{name}', self.serve(name))
        context.on('weberror', lambda error: self.errors.append(str(error.error)))
        page = context.new_page()
        self.open(page)
        return page

    def serve(self, name):
        def handle(route):
            if self.next:
                route.fulfill(body=patched(name), content_type='text/javascript')
            else:
                route.continue_()
        return handle

    def open(self, page, project=None):
        page.goto(self.origin + '/?demo=0' + (f'&project={project}' if project else ''))
        if project:
            # The start screen goes once the project is in, and stays with a reason if it isn't.
            page.wait_for_function("""()=>document.querySelector('#player.loaded') ||
                !document.querySelector('#storageHint').textContent.startsWith('Projects and media autosave')""")
        else:
            page.wait_for_selector('#startSample')


@contextmanager
def app():
    with server({'/': ROOT / 'index.html'}) as origin, sync_playwright() as pw:
        browser = pw.chromium.launch(headless=True, channel=os.getenv('PIPELINE_BROWSER_CHANNEL'),
                                     executable_path=os.getenv('PIPELINE_BROWSER_PATH'))
        try:
            studio = App(origin, browser)
            yield studio
            assert not studio.errors, studio.errors
        finally:
            browser.close()


DB = """const db=await new Promise((ok,no)=>{const q=indexedDB.open('vb.studio.projects',1);
  q.onupgradeneeded=()=>{q.result.createObjectStore('projects',{keyPath:'id'});q.result.createObjectStore('media')};
  q.onsuccess=()=>ok(q.result);q.onerror=()=>no(q.error)});
  const all=q=>new Promise(ok=>{q.onsuccess=()=>ok(q.result)});"""

# The stored records without their pictures, and a digest of every media file.
STORED = f"""async()=>{{{DB}
  const docs=await all(db.transaction('projects').objectStore('projects').getAll());
  const keys=await all(db.transaction('media').objectStore('media').getAllKeys());
  const media={{}};
  for(const key of keys){{
    const blob=await all(db.transaction('media').objectStore('media').get(key));
    const hash=await crypto.subtle.digest('SHA-256',await blob.arrayBuffer());
    media[key]=[...new Uint8Array(hash)].join();
  }}
  db.close();
  return {{docs:docs.map(({{thumb,...doc}})=>doc).sort((a,b)=>a.created-b.created),media}};
}}"""

INSTALL = f"""async([record,files])=>{{{DB}
  const tx=db.transaction(['projects','media'],'readwrite');
  tx.objectStore('projects').put(record);
  for(const f of files)
    tx.objectStore('media').put(new File([Uint8Array.from(atob(f.bytes),c=>c.charCodeAt(0))],f.name,{{type:f.type}}),f.key);
  await new Promise(ok=>tx.oncomplete=ok);
  db.close();
}}"""


def install(page, record):
    page.evaluate(INSTALL, [record, [{**item, 'bytes': base64.b64encode(MEDIA[item['key']]).decode()}
                                     for item in MANIFEST['files']]])


def docs(page):
    return page.evaluate(STORED)['docs']


def media_of(stored, entry):
    return {kind: stored['media'][key] for kind, key in entry['files'].items()}


def plain(entry):
    """An entry without what a copy of it may change: file ids, the version mark,
    and which sections of the panel are open, which the app settles on opening."""
    out = {k: v for k, v in entry.items() if k not in ('files', 'schema')}
    return {**out, 'prefs': {k: v for k, v in out['prefs'].items() if k != 'openSections'}}


def upload(page, data):
    page.set_input_files('#projectFile', {'name': 'backup.vbproject',
                         'mimeType': 'application/octet-stream', 'buffer': data})


def import_backup(page, data):
    upload(page, data)
    page.wait_for_url('**project=*')
    page.wait_for_selector('#player.loaded')


def open_record(studio, page, record):
    install(page, record)
    studio.open(page, record['id'])
    page.wait_for_selector('#player.loaded')


def load_song(page):
    page.set_input_files('#fileInput', SONG)
    page.wait_for_selector('#player.loaded')


def live(page):
    """What the open app holds."""
    return page.evaluate("""async()=>{
      const {sequence}=await import('./js/edit/looks.js');
      const {lyr}=await import('./js/lyrics/lyrics.js');
      const {currentPrefs}=await import('./js/core/prefs.js');
      const {state}=await import('./js/core/state.js');
      return {cuts:sequence.cuts,lines:lyr.lines,prefs:currentPrefs(),newOption:state.newOption??null};
    }""")


def library(page):
    return page.evaluate("""async()=>{const {library}=await import('./js/edit/library.js');
      return {presets:library.presets,favorites:library.favorites,notice:library.notice}}""")


def local(page, key):
    return page.evaluate('k=>localStorage.getItem(k)', key)


def store(page, key, value):
    page.evaluate('([k,v])=>localStorage.setItem(k,v)', [key, value if isinstance(value, str) else json.dumps(value)])


def toggle_favorite(page):
    page.evaluate("async()=>{(await import('./js/edit/library.js')).toggleFavorite('builtin:Pulse')}")


def add_cut(page, time=5):
    page.evaluate("""async t=>{const {audio}=await import('./js/audio/audio.js');
        audio.pause(); audio.currentTime=t}""", time)
    if not page.is_visible('#addCut'):
        page.click('#timelineToggle')
    page.click('#addCut')


def save_version(page):
    page.click('#projectsBtn')
    page.click('#saveVersion')
    page.wait_for_selector('#libraryStatus:has-text("Version saved")')
    page.click('#closeProjects')
    page.wait_for_selector('#projectsDialog', state='hidden')


def export(page):
    page.click('#projectsBtn')
    with page.expect_download() as download:
        project_action(page, 'Export .vbproject')
    data = Path(download.value.path()).read_bytes()
    page.click('#closeProjects')
    page.wait_for_selector('#projectsDialog', state='hidden')
    return data


def changed(record, path, value=None, drop=False):
    """A copy of `record` with one thing at `path` changed or removed."""
    out = copy.deepcopy(record)
    at = out
    for step in path[:-1]:
        at = at[step]
    if drop:
        del at[path[-1]]
    else:
        at[path[-1]] = value
    return out


OWN = next(i for i, c in enumerate(RECORD['current']['cuts']) if 'style' in c)
PARTIAL = next(i for i, c in enumerate(RECORD['current']['cuts']) if 'lyr' in c)
# What can be wrong with an entry, as (path, value or None to remove it, what the message says).
DAMAGE = [
    (('prefs', 'mode'), None, 'a setting'),
    (('cuts', OWN, 'style', 'mode'), None, 'a scene'),
    (('prefs', 'lyrSize'), 'big', 'a setting'),
    (('prefs', 'lyrSize'), 900, 'a setting'),
    (('cuts', PARTIAL, 'lyr', 'lyrSize'), 900, 'a scene'),
    (('cuts', OWN, 'transition'), 'wipe', 'a scene'),
    (('lyrics', 'lines', 0, 'time'), 'soon', 'its lyrics'),
    (('schema',), 0, 'version can’t be read'),
    (('schema',), 'x', 'version can’t be read'),
    (('schema',), 1.5, 'version can’t be read'),
    (('schema',), 'newer', 'newer version'),
]


def damaged(studio, record, where, path, value):
    if value == 'newer':
        value = studio.schema + 1
    return changed(record, (*where, *path), value, drop=value is None)


class MigrationTests(unittest.TestCase):
    def assert_history(self, studio, history, originals, current):
        """All the original versions, in order and unchanged. An autosave may put the
        edit before it in front of them, as the newest version is over a minute old."""
        since = history[:-len(originals)]
        self.assertEqual([plain(e) for e in history[len(since):]], [plain(studio.entry(e)) for e in originals])
        for entry in since:
            self.assertEqual({k: v for k, v in plain(entry).items() if k not in ('savedAt', 'manual')},
                             plain(studio.entry(current)))

    def test_v1_work_survives_the_round_trip(self):
        with app() as studio:
            page = studio.profile()
            import_backup(page, BACKUP)
            scenes = studio.cuts(RECORD['current']['cuts'])
            self.assertEqual(live(page)['cuts'], scenes)
            stored = page.evaluate(STORED)
            doc, = stored['docs']
            self.assertEqual(plain(doc['current']), plain(studio.entry(RECORD['current'])))
            self.assert_history(studio, doc['history'], RECORD['history'], RECORD['current'])
            originals = {key: page.evaluate("""async b=>[...new Uint8Array(await crypto.subtle.digest('SHA-256',
                Uint8Array.from(atob(b),c=>c.charCodeAt(0))))].join()""", base64.b64encode(data).decode())
                         for key, data in MEDIA.items()}
            for entry, was in zip([doc['current'], *doc['history'][-len(RECORD['history']):]],
                                  [RECORD['current'], *RECORD['history']], strict=True):
                self.assertEqual(media_of(stored, entry), {k: originals[v] for k, v in was['files'].items()})

            save_version(page)
            saved, = docs(page)
            self.assertEqual(saved['current']['schema'], studio.schema)
            self.assertEqual(plain(saved['current']), plain(studio.entry(RECORD['current'])))
            self.assert_history(studio, saved['history'], RECORD['history'], RECORD['current'])
            data = export(page)

            other = studio.profile()
            import_backup(other, data)
            again = other.evaluate(STORED)
            copied, = again['docs']
            self.assertEqual(plain(copied['current']), plain(saved['current']))
            self.assert_history(studio, copied['history'], saved['history'], RECORD['current'])
            self.assertEqual(media_of(again, copied['current']), media_of(stored, doc['current']))
            self.assertEqual(live(other)['cuts'], scenes)
            self.assertEqual(live(other)['lines'], RECORD['current']['lyrics']['lines'])

            # The stored record itself, the library and the timeline's cuts.
            third = studio.profile()
            open_record(studio, third, RECORD)
            self.assertEqual(live(third)['cuts'], scenes)
            self.assertEqual(live(third)['lines'], RECORD['current']['lyrics']['lines'])
            third.wait_for_timeout(600)
            opened, = docs(third)
            # As it was, or brought up to date if an autosave came.
            was = RECORD['current']
            self.assertEqual(plain(opened['current']), plain(studio.entry(was) if 'schema' in opened['current'] else was))

            fourth = studio.profile()
            store(fourth, 'vb.library.v1', LIBRARY)
            store(fourth, CUTS['key'], CUTS['value'])
            studio.open(fourth)
            found = library(fourth)
            self.assertEqual((found['presets'], found['favorites'], found['notice']),
                             (studio.presets(LIBRARY['presets']), LIBRARY['favorites'], ''))
            load_song(fourth)
            self.assertEqual(live(fourth)['cuts'], studio.cuts(CUTS['value']))
            add_cut(fourth)
            self.assertEqual(len(studio.stored_cuts(local(fourth, CUTS['key']))), len(CUTS['value']) + 1)

    def test_next_version(self):
        with app() as studio:
            studio.next = True
            page = studio.profile()
            # The user's own settings differ from what older work must get.
            store(page, 'vb.prefs.v1', {'fxNew': 70, 'newSetting': 'mine'})
            studio.open(page)
            import_backup(page, BACKUP)
            now, scenes = live(page), studio.cuts(RECORD['current']['cuts'])
            self.assertEqual(now['cuts'], scenes)
            self.assertEqual([c['style']['fxNew'] for c in now['cuts'] if 'style' in c], [10, 10])
            self.assertEqual((now['prefs']['fxNew'], now['prefs']['newSetting'], now['newOption']), (10, 'old', 'old'))
            self.assertEqual(now['lines'], RECORD['current']['lyrics']['lines'])
            doc, = docs(page)
            self.assertEqual(plain(doc['current']), plain(studio.entry(RECORD['current'])))
            self.assert_history(studio, doc['history'], RECORD['history'], RECORD['current'])
            for entry in [doc['current'], *doc['history']]:
                self.assertEqual(entry['schema'], studio.schema)
                self.assertEqual((entry['prefs']['fxNew'], entry['prefs']['newSetting'],
                                  entry['options']['newOption']), (10, 'old', 'old'))
                for cut in entry['cuts']:
                    self.assertNotIn('fxNew', cut.get('lyr', {}))
            twice = page.evaluate("""async e=>{const {migrateEntry}=await import('./js/core/schema.js');
                const once=migrateEntry(e); return [once,migrateEntry(once)]}""", RECORD['current'])
            self.assertEqual(*twice)

            # A stored v1 record: read as it is, and stamped only when saved.
            record = {**RECORD, 'id': 'old'}
            fresh = studio.profile()
            store(fresh, 'vb.prefs.v1', {'fxNew': 70, 'newSetting': 'mine'})
            open_record(studio, fresh, record)
            self.assertEqual(live(fresh)['cuts'], scenes)
            save_version(fresh)
            saved, = docs(fresh)
            self.assertEqual((saved['current']['schema'], saved['history'][0]['schema']), (studio.schema,) * 2)
            self.assertEqual(saved['history'][-2:], RECORD['history'], 'old versions keep their stamp')

            # A restored version is brought up to date in the copy.
            fresh.click('#projectsBtn')
            project_action(fresh, 'History')
            fresh.locator('.versions li button').last.click()
            fresh.wait_for_function("document.querySelector('#projectName').value.endsWith('restored')")
            fresh.wait_for_selector('#player.loaded')
            restored = docs(fresh)[-1]['current']
            self.assertEqual((restored['schema'], restored['prefs']['fxNew']), (studio.schema, 10))
            self.assertEqual(len(restored['cuts']), len(RECORD['history'][-1]['cuts']))
            backup = export(fresh)

            # Library and timeline cuts.
            other = studio.profile()
            store(other, 'vb.prefs.v1', {'fxNew': 70})
            store(other, 'vb.library.v1', LIBRARY)
            store(other, CUTS['key'], CUTS['value'])
            studio.open(other)
            found = library(other)
            self.assertEqual([p['style']['fxNew'] for p in found['presets']], [10, 10])
            self.assertEqual((found['presets'], found['favorites']),
                             (studio.presets(LIBRARY['presets']), LIBRARY['favorites']))
            toggle_favorite(other)
            books = local(other, 'vb.library.v1')
            self.assertEqual(json.loads(books)['schema'], studio.schema)
            load_song(other)
            self.assertEqual(live(other)['cuts'], scenes)
            add_cut(other)
            cuts = local(other, CUTS['key'])
            self.assertEqual(len(studio.stored_cuts(cuts)), len(CUTS['value']) + 1)

            # Back to this version: it says so and leaves everything alone.
            studio.next = False
            studio.open(other)
            found = library(other)
            self.assertEqual(found['presets'], [])
            self.assertIn('newer version', other.inner_text('#libraryHint'))
            toggle_favorite(other)
            load_song(other)
            other.click('#timelineToggle')
            self.assertIn('newer version', other.inner_text('#editHint'))
            self.assertEqual(live(other)['cuts'], [])
            add_cut(other)
            other.wait_for_timeout(1200)
            self.assertEqual((local(other, 'vb.library.v1'), local(other, CUTS['key'])), (books, cuts))

            studio.open(fresh)          # no project open, so no autosave is due
            stored = docs(fresh)
            studio.open(fresh, stored[0]['id'])
            fresh.wait_for_selector('#storageHint:has-text("newer version")', state='attached')
            fresh.wait_for_timeout(1200)
            self.assertEqual(docs(fresh), stored)
            third = studio.profile()
            upload(third, backup)
            third.wait_for_selector('#libraryStatus:has-text("newer version")')
            self.assertEqual(docs(third), [])

    def test_refused_projects_stay_as_they_are(self):
        with app() as studio:
            page = studio.profile()
            for path, value, reason in DAMAGE:
                with self.subTest(path=path, value=value):
                    record = damaged(studio, RECORD, ('current',), path, value)
                    install(page, record)
                    studio.open(page, record['id'])
                    page.wait_for_selector(f'#storageHint:has-text("{reason}")', state='attached')
                    self.assertTrue(page.is_visible('#storageHint'))
                    page.wait_for_timeout(1200)
                    self.assertEqual(docs(page), [record])
                    self.assertIsNone(page.evaluate("""async d=>(await (await import('./js/projects/thumbs.js'))
                        .storedLook(d,async()=>null))""", record['current']))
            # A song loaded afterwards is a new project.
            load_song(page)
            page.wait_for_selector('#saveState:has-text("Saved locally")')
            found = docs(page)
            self.assertEqual(len(found), 2)
            self.assertEqual(found[0], record)

            # Duplicate, export and restore go through the same check.
            record = changed(changed(RECORD, ('current', 'prefs', 'mode'), drop=True),
                             ('history', 0, 'cuts', 0, 'name'), 'Nothing')
            other = studio.profile()
            install(other, record)
            studio.open(other)
            other.click('#projectsBtn')
            downloads = []
            other.on('download', lambda download: downloads.append(download))
            for action, reason in (('Duplicate', 'a setting'), ('Export .vbproject', 'a setting')):
                project_action(other, action)
                other.wait_for_selector(f'#libraryStatus:has-text("{reason}")')
                other.evaluate("document.querySelector('#libraryStatus').textContent=''")
            project_action(other, 'History')
            other.locator('.versions li button').first.click()
            other.wait_for_selector('#libraryStatus:has-text("a scene")')
            other.wait_for_timeout(600)
            self.assertEqual((docs(other), downloads), ([record], []))

            third = studio.profile()
            entries = [('current',), ('history', 1)]
            for i, (path, value, reason) in enumerate(DAMAGE):
                with self.subTest(imported=path, value=value):
                    manifest = damaged(studio, MANIFEST, entries[i % 2], path, value)
                    third.evaluate("document.querySelector('#libraryStatus').textContent=''")
                    upload(third, pack(manifest, MEDIA))
                    third.wait_for_selector(f'#libraryStatus:has-text("{reason}")', state='attached')
                    self.assertEqual(third.evaluate(STORED), {'docs': [], 'media': {}})

    def test_settings_from_before_the_mark(self):
        with app() as studio:
            record = copy.deepcopy(RECORD)
            late = {'format': 'vertical', 'safeZone': 'off', 'multiExport': False,
                    'exportVertical': 'range', 'exportWide': 'full'}
            for key in late:
                del record['current']['prefs'][key]
            page = studio.profile()
            store(page, 'vb.prefs.v1', {'format': 'wide', 'safeZone': 'reels', 'multiExport': True,
                                        'exportVertical': 'skip', 'exportWide': 'skip'})
            studio.open(page)
            open_record(studio, page, record)
            self.assertEqual({k: live(page)['prefs'][k] for k in late}, late)
            self.assertEqual(live(page)['cuts'], studio.cuts(RECORD['current']['cuts']))
            # Marked work was saved with all of them, so lacking one is damage.
            record['current']['schema'] = 1
            studio.open(page)           # an autosave still due would write over it
            install(page, record)
            studio.open(page, record['id'])
            page.wait_for_selector('#storageHint:has-text("a setting")', state='attached')

            # A browser that measures the song a little shorter keeps every scene.
            record = copy.deepcopy(RECORD)
            record['current']['duration'] = 44.3
            record['current']['cuts'].append({'time': 44.1, 'name': 'Studio', 'transition': 'cut'})
            open_record(studio, page, record)
            scenes = studio.cuts(record['current']['cuts'])
            self.assertEqual(live(page)['cuts'], scenes)
            save_version(page)
            studio.open(page, record['id'])
            page.wait_for_selector('#player.loaded')
            self.assertEqual(live(page)['cuts'], scenes)
            # The timeline's own copy holds only what is inside the song here, and
            # stays readable. The project keeps the late scene through an edit.
            add_cut(page)
            scenes = live(page)['cuts']
            self.assertEqual((len(scenes), scenes[-1]['time']), (len(record['current']['cuts']) + 1, 44.1))
            key = 'vb.cuts.1.vb.sync.project.' + record['id']
            self.assertEqual(studio.stored_cuts(local(page, key)), scenes[:-1])
            page.wait_for_function("t=>document.querySelector('#saveState').textContent===t", arg='Saved locally')
            page.wait_for_timeout(600)
            studio.open(page, record['id'])
            page.wait_for_selector('#player.loaded')
            self.assertNotIn('can’t be read', page.text_content('#editHint'))
            self.assertEqual(live(page)['cuts'], scenes)
            add_cut(page, 7)
            self.assertEqual(len(studio.stored_cuts(local(page, key))), len(scenes))
            studio.open(page)
            load_song(page)
            self.assertNotIn('can’t be read', page.text_content('#editHint'))

    def test_library_that_cannot_be_read(self):
        with app() as studio:
            page = studio.profile()
            damage = ['{"favorites":[],"presets":[{"id":"user:a","name":"Mine"', '', 'null', '"text"', '5', '[]',
                      '{"presets":{"a":1}}', '{"presets":null}', '{"favorites":"builtin:Silk","presets":[]}']
            damage += [json.dumps({**LIBRARY, 'schema': schema}) for schema in (0, 'x', 1.5)]
            newer = json.dumps({**LIBRARY, 'schema': studio.schema + 1})
            cases = [(books, 'can’t be read') for books in damage] + [(newer, 'newer version')]
            for books, reason in cases:
                with self.subTest(books=books[:60]):
                    store(page, 'vb.library.v1', books)
                    studio.open(page)
                    found = library(page)
                    self.assertEqual((found['presets'], found['favorites']), ([], []))
                    self.assertTrue(page.is_visible('#libraryHint'))
                    self.assertIn(reason, page.inner_text('#libraryHint'))
                    toggle_favorite(page)
                    page.wait_for_timeout(300)
                    self.assertEqual(local(page, 'vb.library.v1'), books)

            # Nothing stored, or a list that isn't there, is no damage.
            for books in (None, '{}', '{"favorites":["builtin:Silk"]}', json.dumps({'presets': LIBRARY['presets']})):
                with self.subTest(books=str(books)[:60]):
                    page.evaluate("localStorage.removeItem('vb.library.v1')")
                    if books:
                        store(page, 'vb.library.v1', books)
                    studio.open(page)
                    self.assertFalse(page.is_visible('#libraryHint'))
                    toggle_favorite(page)
                    saved, was = json.loads(local(page, 'vb.library.v1')), json.loads(books or '{}')
                    self.assertEqual(saved, {'schema': studio.schema, 'favorites': [*was.get('favorites', []), 'builtin:Pulse'],
                                             'presets': studio.presets(was.get('presets', []))})

            # One preset that can't be read is kept for whoever can.
            bad = copy.deepcopy(LIBRARY['presets'][0])
            del bad['style']['mode']
            books = {'favorites': [bad['id']], 'presets': [bad, LIBRARY['presets'][1]]}
            store(page, 'vb.library.v1', books)
            studio.open(page)
            self.assertEqual(library(page)['presets'], studio.presets([LIBRARY['presets'][1]]))
            for _ in range(2):
                toggle_favorite(page)
                saved = json.loads(local(page, 'vb.library.v1'))
                self.assertIn(bad, saved['presets'])
                self.assertIn(bad['id'], saved['favorites'])
                self.assertEqual(len(saved['presets']), 2)
                studio.open(page)

            # The same arriving from another tab, and before this one has heard of it.
            other = page.context.new_page()
            studio.open(other)
            for books, reason in cases:
                with self.subTest(other_tab=books[:60]):
                    store(page, 'vb.library.v1', LIBRARY)
                    studio.open(page)
                    store(other, 'vb.library.v1', books)
                    page.wait_for_selector(f'#libraryHint:has-text("{reason}")', state='attached')
                    self.assertEqual(library(page)['presets'], [])
                    toggle_favorite(page)
                    self.assertEqual(local(page, 'vb.library.v1'), books)

                    store(page, 'vb.library.v1', LIBRARY)
                    studio.open(page)
                    # This tab's own writes send it no event.
                    store(page, 'vb.library.v1', books)
                    toggle_favorite(page)
                    self.assertEqual(local(page, 'vb.library.v1'), books)
                    self.assertIn(reason, page.inner_text('#libraryHint'))

    def test_cuts_that_cannot_be_read(self):
        cuts = CUTS['value']
        cases = lambda newer: [
            (changed(cuts, (OWN, 'style', 'mode'), drop=True), len(cuts) - 1, 'can’t be read'),
            (changed(cuts, (PARTIAL, 'lyr', 'lyrSize'), 900), len(cuts), 'can’t be read'),
            (changed(cuts, (OWN, 'style', 'lyrSize'), 'big'), len(cuts) - 1, 'can’t be read'),
            ({'schema': 'x', 'cuts': cuts}, 0, 'can’t be read'),
            ({'schema': 1.5, 'cuts': cuts}, 0, 'can’t be read'),
            ('[{', 0, 'can’t be read'),
            ({'schema': newer, 'cuts': cuts}, 0, 'newer version'),
        ]
        with app() as studio:
            for value, readable, reason in cases(studio.schema + 1):
                with self.subTest(value=str(value)[:60]):
                    page = studio.profile()
                    text = value if isinstance(value, str) else json.dumps(value)
                    store(page, CUTS['key'], text)
                    load_song(page)
                    page.click('#timelineToggle')
                    self.assertIn(reason, page.inner_text('#editHint'))
                    self.assertEqual(len(live(page)['cuts']), readable)
                    add_cut(page)
                    page.wait_for_selector('#saveState:has-text("Saved locally")')
                    page.wait_for_timeout(600)
                    self.assertEqual(local(page, CUTS['key']), text)
                    # The project goes on being saved.
                    self.assertEqual(len(docs(page)[0]['current']['cuts']), readable + 1)
                    page.context.close()

    def test_a_long_watermark_can_be_opened_again(self):
        with app() as studio:
            page = studio.profile()
            load_song(page)
            page.wait_for_selector('#saveState:has-text("Saved locally")')
            page.click('[data-space=studio]')
            page.click('[data-tool=edit]')
            page.evaluate("document.querySelector('#sec-overlays').open=true")
            page.locator('#wmInput').fill('')
            page.locator('#wmInput').press_sequentially('w' * 45)
            page.wait_for_timeout(600)
            page.wait_for_selector('#saveState:has-text("Saved locally")')
            record = docs(page)[0]
            self.assertEqual(record['current']['prefs']['wmText'], 'w' * 40)
            studio.open(page, record['id'])
            page.wait_for_selector('#player.loaded')
            self.assertEqual(page.input_value('#wmInput'), 'w' * 40)

    def test_a_new_setting_needs_a_migration(self):
        with app() as studio:
            page = studio.profile()
            now = page.evaluate("""async()=>{
              const {STYLE_KEYS,LYRIC_KEYS}=await import('./js/edit/looks.js');
              const {KEYS}=await import('./js/core/prefs.js');
              const {extras}=await import('./js/projects/projects.js');
              const {ADDED}=await import('./js/core/schema.js');
              return {STYLE_KEYS,LYRIC_KEYS,KEYS,extras,ADDED};
            }""")
            added = lambda part: [key for entry in now['ADDED'] for key in entry.get(part, [])]
            for name, frozen, extra in (
                    ('STYLE_KEYS', V1_STYLE, added('style')),
                    ('LYRIC_KEYS', V1_LETTERING, [k for k in added('style') if k.startswith('lyr')]),
                    ('KEYS', V1_PREFS, added('settings')),
                    ('extras', V1_OPTIONS, added('options'))):
                self.assertEqual(sorted(now[name]), sorted(frozen + extra),
                                 f'{name} changed: name the new key in ADDED in js/core/schema.js, '
                                 'or older work can no longer be read')


if __name__ == '__main__':
    unittest.main()
