"""Composing around the background photo: python -m unittest tests.test_photo."""
import json
import struct
import unittest

from playwright.sync_api import sync_playwright

from pipeline.run import server

from .browser import launch
from .test_browser import (RECORDS, ROOT, load_sample, names, project_action, studio,
                           wait_for_versions)


# A picture of two colours, the second over the left part.
PICTURE = """async([w,h,back,front,type])=>{
  const c=document.createElement('canvas'); c.width=w; c.height=h; const x=c.getContext('2d');
  x.fillStyle=back; x.fillRect(0,0,w,h); x.fillStyle=front; x.fillRect(0,0,w/3,h);
  const blob=await new Promise(r=>c.toBlob(r,type,.95));
  return [...new Uint8Array(await blob.arrayBuffer())];
}"""


def picture(page, back, front, w=400, h=300, type='image/png'):
    return bytes(page.evaluate(PICTURE, [w, h, back, front, type]))


def rotated(jpeg):
    """The same JPEG, tagged to be shown turned a quarter clockwise."""
    tiff = b'MM\0*' + struct.pack('>IHHHIHHI', 8, 1, 0x0112, 3, 1, 6, 0, 0)
    exif = b'Exif\0\0' + tiff
    return jpeg[:2] + b'\xff\xe1' + struct.pack('>H', len(exif) + 2) + exif + jpeg[2:]


def upload(page, data, name='photo.png', input='bgInput'):
    was = page.evaluate("async()=>(await import('./js/core/state.js')).state.customBgImage?.src??''")
    cover = input != 'bgInput'
    title = page.get_attribute('#undoBtn', 'title')
    page.set_input_files('#' + input, {'name': name, 'mimeType': 'image/jpeg' if name.endswith('jpg') else 'image/png',
                                       'buffer': data})
    if cover:
        page.wait_for_function("was=>document.querySelector('#undoBtn').title!==was", arg=title)
    else:
        page.wait_for_function("""async was=>{const {state}=await import('./js/core/state.js');
            return state.customBgImage && state.customBgImage.src!==was}""", arg=was)


def get(page, *keys):
    return page.evaluate("""async keys=>{const {state}=await import('./js/core/state.js');
        return keys.map(k=>state[k])}""", list(keys))


def colours(page, theme):
    return page.evaluate("""async t=>{const {THEMES}=await import('./js/core/config.js');
        return [THEMES[t].bg,...THEMES[t].accents]}""", theme)


LAYOUT = ('focus', 'focusSize', 'textVertical', 'textWide', 'shadeVertical', 'shadeWide',
          'bgX', 'bgY', 'imagePalette')
BACKGROUND = "async()=>(await import('./js/core/state.js')).state.customBgCanvas?.toDataURL()??null"


def panel(page):
    page.click('#timelineToggle')
    page.click('[data-tool=edit]')
    page.evaluate("document.querySelectorAll('#console details').forEach(d=>{d.open=true})")


def switch_format(page, name):
    page.click('[data-tool=export]')
    page.click(f'#formatSeg [data-format={name}]')
    page.click('[data-tool=edit]')


def press(page, place):
    page.click(f'#textSeg [data-place={place}]')


class PhotoTests(unittest.TestCase):
    def test_theme_follows_the_photo(self):
        with studio() as page:
            load_sample(page, 10)
            panel(page)
            hint = lambda: page.inner_text('#themeHint')
            page.click('[data-theme=image]')
            self.assertIn('until a background photo', hint())
            self.assertIn('pending', page.get_attribute('[data-theme=image]', 'class'))
            auto = colours(page, 'auto')

            upload(page, picture(page, '#c03020', '#e0a020'))
            red = colours(page, 'image')
            self.assertEqual(hint(), 'Taken from the background photo.')
            self.assertEqual(get(page, 'imagePalette')[0], red)
            self.assertEqual(colours(page, 'auto'), auto, 'Auto never follows the photo')
            upload(page, picture(page, '#20a040', '#108060'), input='coverInput')
            self.assertEqual(colours(page, 'image'), red, 'the cover leaves Image alone')
            self.assertNotEqual(colours(page, 'auto'), auto)

            upload(page, picture(page, '#2030c0', '#20a0c0'))
            blue = colours(page, 'image')
            self.assertNotEqual(blue, red)
            page.click('#undoBtn')
            self.assertEqual(colours(page, 'image'), red)
            self.assertEqual(get(page, 'imagePalette')[0], red)
            page.click('#redoBtn')
            self.assertEqual(colours(page, 'image'), blue)

            # Without the photo the project's colours stand in.
            page.evaluate("""async()=>{const {applyImagePalette}=await import('./js/render/palette.js');
                applyImagePalette(null)}""")
            self.assertIn('isn’t available', hint())
            self.assertEqual(colours(page, 'image'), blue)

            # Pipelines have no photo to offer.
            self.assertNotIn('image', page.evaluate(
                "async()=>(await import('./js/core/prefs.js')).directorSchema().properties.theme.enum"))

    def test_point_and_places(self):
        with studio() as page:
            load_sample(page, 10)
            panel(page)
            self.assertFalse(page.is_visible('#focusPad'))
            # 40x60 as stored, 60x40 as seen: the red third lies along the top.
            upload(page, rotated(picture(page, '#2030c0', '#c03020', 600, 400, 'image/jpeg')), 'turned.jpg')
            self.assertEqual(page.evaluate("""async()=>{const {state}=await import('./js/core/state.js');
                const i=state.customBgImage; return [i.naturalWidth,i.naturalHeight]}"""), [400, 600])
            pad = page.locator('#focusPad')
            pad.scroll_into_view_if_needed()
            box = pad.bounding_box()
            self.assertAlmostEqual(box['width'] / box['height'], 2 / 3, places=2)
            top = page.evaluate("""()=>{const c=document.querySelector('#focusPad');
                return [...c.getContext('2d').getImageData(c.width/2,c.height*.1,1,1).data].slice(0,3)}""")
            self.assertGreater(top[0], top[2], 'upright: red on top')

            # A drag, rests included, is one step and puts the sliders back.
            page.fill('#bgX', '40')
            pad.scroll_into_view_if_needed()       # the slider may have scrolled it away
            box = pad.bounding_box()
            at = lambda x, y: (box['x'] + box['width'] * x, box['y'] + box['height'] * y)
            page.mouse.move(*at(.2, .2))
            page.mouse.down()
            page.mouse.move(*at(.5, .6), steps=3)
            page.wait_for_timeout(1200)
            page.mouse.move(*at(.75, .1), steps=3)
            page.mouse.up()
            focus, = get(page, 'focus')
            self.assertAlmostEqual(focus[0], .75, delta=.02)
            self.assertAlmostEqual(focus[1], .1, delta=.02)
            self.assertEqual(get(page, 'bgX'), [0])
            self.assertEqual(names(page), ('Focus point', None))
            page.click('#undoBtn')
            self.assertEqual(get(page, 'focus', 'bgX'), [[], 40])
            page.click('#redoBtn')

            # By keyboard, without playing or scrolling anything.
            pad.focus()
            page.keyboard.press('Delete')
            self.assertEqual(get(page, 'focus'), [[]])
            self.assertIn('No focus point', page.text_content('#focusStatus'))
            scroll = "document.querySelector('#console').scrollTop"
            was = page.evaluate(scroll)
            page.keyboard.press('ArrowRight')
            self.assertEqual(get(page, 'focus'), [[.51, .5]])
            page.keyboard.press('Shift+ArrowUp')
            self.assertEqual(get(page, 'focus'), [[.51, .45]])
            self.assertIn('51% from the left, 45% from the top', page.text_content('#focusStatus'))
            self.assertEqual(page.evaluate(scroll), was)
            # A nudge keeps a correction by the sliders; only placing the point anew drops it.
            page.fill('#bgY', '30')
            pad.focus()
            page.keyboard.press('ArrowLeft')
            self.assertEqual(get(page, 'focus', 'bgY'), [[.5, .45], 30])
            page.locator('label:has(#tCustomBg)').click()
            self.assertIn('Turn on Custom background', page.text_content('#photoHint'))
            page.locator('label:has(#tCustomBg)').click()
            self.assertNotIn('Turn on', page.text_content('#photoHint'))
            page.fill('#bgY', '0')
            pad.focus()
            page.keyboard.press('Backspace')
            self.assertEqual(get(page, 'focus'), [[]])

            # Each format keeps its own place and shade.
            self.assertTrue(page.is_disabled('#tShade'))
            press(page, 'top')
            page.locator('label:has(#tShade)').click()
            switch_format(page, 'wide')
            self.assertEqual(page.inner_text('#textFormat'), '16:9')
            self.assertEqual(page.get_attribute('#textSeg [data-place=default]', 'aria-pressed'), 'true')
            press(page, 'left')
            self.assertEqual(get(page, 'textVertical', 'textWide', 'shadeVertical', 'shadeWide'),
                             ['top', 'left', True, False])
            # An animation laid out around the middle says so and offers one that isn't.
            page.evaluate("""()=>{const e=document.querySelector('#lyrAnim'); e.value='roll';
                e.dispatchEvent(new Event('change',{bubbles:true}))}""")
            self.assertIn('stays in the middle', page.inner_text('#photoHint'))
            page.click('#usePhrase')
            self.assertEqual(get(page, 'lyrAnim'), ['phrase'])
            self.assertFalse(page.is_visible('#usePhrase'))
            page.click('#undoBtn')
            self.assertEqual(get(page, 'lyrAnim'), ['roll'])

            # Suggest changes both formats in one step, nothing does it by itself.
            press(page, 'right')
            switch_format(page, 'vertical')
            press(page, 'center')
            before = get(page, *LAYOUT)
            page.fill('#bgDark', '60')
            self.assertEqual(get(page, *LAYOUT), before)
            page.click('#suggestBtn')
            after = get(page, *LAYOUT)
            self.assertEqual(names(page)[0], 'Photo layout')
            self.assertNotEqual(after[2], 'center')
            self.assertNotEqual(after[3], 'right')
            page.click('#undoBtn')
            self.assertEqual(get(page, *LAYOUT), before)

            # Reset framing keeps the point, a new photo starts over, undo restores all.
            pad.click()
            page.fill('#focusSize', '30')
            page.fill('#bgY', '20')
            page.click('#bgFrameReset')
            self.assertEqual(len(get(page, 'focus')[0]), 2)
            composed, background = get(page, *LAYOUT), page.evaluate(BACKGROUND)
            upload(page, picture(page, '#20a040', '#e0e020'))
            self.assertEqual(get(page, *LAYOUT)[:8], [[], 20, 'default', 'default', False, False, 0, 0])
            fresh = get(page, *LAYOUT)
            page.click('#undoBtn')
            self.assertEqual((get(page, *LAYOUT), page.evaluate(BACKGROUND)), (composed, background))
            page.click('#redoBtn')
            self.assertEqual(get(page, *LAYOUT), fresh)
            self.assertNotEqual(page.evaluate(BACKGROUND), background)

    def test_pictures_that_cannot_be_read_or_come_late(self):
        with studio() as page:
            load_sample(page, 10)
            panel(page)
            first = picture(page, '#c03020', '#e0a020')
            upload(page, first, 'first.png')
            shown = "async()=>(await import('./js/core/state.js')).state.customBgImage.sourceFile.name"
            for input, type in (('bgInput', 'image/heic'), ('bgInput', ''), ('coverInput', 'image/heic')):
                page.evaluate("document.querySelector('#status').textContent=''")
                page.set_input_files('#' + input, {'name': 'IMG_1.HEIC', 'mimeType': type, 'buffer': b'nothing'})
                page.wait_for_function("document.querySelector('#status').textContent.includes('IMG_1.HEIC')")
                self.assertTrue(page.is_visible('#status.warn'))
                self.assertEqual((page.evaluate(shown), names(page)[0]), ('first.png', 'Background image'))
            # The first of two takes longer to load than the second.
            page.evaluate("""()=>{
              const {set,get}=Object.getOwnPropertyDescriptor(HTMLImageElement.prototype,'src'); let n=0;
              Object.defineProperty(HTMLImageElement.prototype,'src',{configurable:true,get,set(url){
                n++ ? set.call(this,url) : setTimeout(()=>set.call(this,url),700); }});
            }""")
            for name in ('slow.png', 'quick.png'):
                page.set_input_files('#bgInput', {'name': name, 'mimeType': 'image/png', 'buffer': first})
            page.wait_for_function("async()=>(await import('./js/core/state.js')).state.customBgImage.sourceFile.name==='quick.png'")
            page.wait_for_timeout(1200)
            self.assertEqual(page.evaluate(shown), 'quick.png')
            self.assertEqual(page.inner_text('#status'), '')

    def test_touch(self):
        routes = {'/': ROOT / 'index.html', '/demo/track.wav': ROOT / 'demo/track.wav',
                  '/demo/sample.lrc': ROOT / 'demo/sample.lrc'}
        with server(routes) as origin, sync_playwright() as pw:
            browser = launch(pw)
            try:
                context = browser.new_context(viewport={'width': 390, 'height': 800}, has_touch=True,
                                              is_mobile=True)
                page = context.new_page()
                page.route('https://**/*', lambda route: route.abort())
                page.goto(origin + '/?demo=0')
                load_sample(page, 10)
                page.click('#timelineToggle')
                page.click('[data-tool=edit]')
                page.evaluate("document.querySelector('#sec-bg').open=true")
                upload(page, picture(page, '#2030c0', '#c03020', 1200, 200))
                pad = page.locator('#focusPad')
                pad.scroll_into_view_if_needed()
                box = pad.bounding_box()
                self.assertAlmostEqual(box['width'] / box['height'], 6, delta=.1)
                page.touchscreen.tap(box['x'] + box['width'] * .9, box['y'] + box['height'] / 2)
                self.assertAlmostEqual(get(page, 'focus')[0][0], .9, delta=.02)
                self.assertLessEqual(page.evaluate('document.documentElement.scrollWidth'), 390)
                # Only the panel scrolls, whatever is hidden inside it.
                self.assertEqual(page.evaluate("""()=>{
                  document.querySelector('#suggestBtn').scrollIntoView();
                  const moved=[];
                  for(let el=document.querySelector('#console').parentElement;el;el=el.parentElement)
                    if(el.scrollTop) moved.push(el.id||el.tagName);
                  return moved;
                }"""), [])
            finally:
                browser.close()

    def test_damaged_composition_is_refused(self):
        record = json.loads((ROOT / 'tests/fixtures/v1/record.json').read_text(encoding='utf-8'))
        with studio() as page:
            found = page.evaluate("""async was=>{
              const {readEntry}=await import('./js/projects/project-file.js');
              const good={focus:[0,1],focusSize:50,textVertical:'left',textWide:'top',shadeWide:true,
                imagePalette:['#000000','#ffffff','#AAAAAA','#123456']};
              const bad=[['focus',[.5]],['focus',[.5,1.1]],['focus',['a',0]],['focus',null],['focusSize',4],
                ['focusSize','20'],['textVertical','middle'],['textWide',null],['shadeVertical',1],
                ['imagePalette',['#000000']],['imagePalette',['red','#ffffff','#ffffff','#ffffff']]];
              const now=readEntry(was);
              const read=patch=>{
                try{ readEntry({...now,options:{...now.options,...patch}}); return ''; }
                catch(error){ return error.message; }
              };
              return {old:now.options,good:read(good),bad:bad.map(([key,value])=>read({[key]:value}))};
            }""", record['current'])
            for key, value in {'focus': [], 'textVertical': 'default', 'textWide': 'default',
                               'shadeVertical': False, 'shadeWide': False, 'imagePalette': []}.items():
                self.assertEqual(found['old'][key], value)
            self.assertEqual(found['good'], '')
            for message in found['bad']:
                self.assertIn('composition of its photo', message)

    def test_projects_keep_their_composition(self):
        routes = {'/': ROOT / 'index.html', '/demo/track.wav': ROOT / 'demo/track.wav',
                  '/demo/sample.lrc': ROOT / 'demo/sample.lrc'}
        with server(routes) as origin, sync_playwright() as pw:
            browser = launch(pw)
            try:
                errors = []
                page = browser.new_page()
                page.on('pageerror', lambda error: errors.append(str(error)))
                page.route('https://**/*', lambda route: route.abort())
                page.goto(origin + '/?demo=0')
                load_sample(page, 10)
                panel(page)
                upload(page, picture(page, '#c03020', '#e0a020'))
                page.click('[data-theme=image]')
                page.locator('#focusPad').click(position={'x': 20, 'y': 20})
                press(page, 'bottom')
                page.locator('label:has(#tShade)').click()
                first, red = get(page, *LAYOUT), colours(page, 'image')

                def saved():
                    page.wait_for_selector('#saveState:has-text("Saved locally")', state='attached')

                def restored():
                    page.wait_for_selector('#player.loaded')
                    page.wait_for_selector('#photoCtl', state='attached')
                    page.wait_for_function("!document.querySelector('#photoCtl').hidden")

                page.wait_for_timeout(500)
                saved()
                page.reload()
                if 'project=' not in page.url:
                    page.click('#resumeProject')
                restored()
                self.assertEqual(get(page, *LAYOUT), first)
                self.assertEqual(colours(page, 'image'), red)

                page.click('#projectsBtn')
                page.click('#saveVersion')
                wait_for_versions(page)
                with page.expect_download() as download:
                    project_action(page, 'Export .vbproject')
                backup = download.value.path().read_bytes()
                page.set_input_files('#projectFile', {'name': 'backup.vbproject',
                                     'mimeType': 'application/octet-stream', 'buffer': backup})
                page.wait_for_function("document.querySelector('#projectName').value.endsWith('imported')")
                restored()
                self.assertEqual(get(page, *LAYOUT), first)

                # Another project, another photo: its own colours, and each picture its own.
                page.click('#projectsBtn')
                page.click('#newProject')
                page.wait_for_selector('#startSample')
                load_sample(page, 10)
                panel(page)
                page.click('[data-theme=image]')
                self.assertEqual(get(page, 'imagePalette'), [[]])
                upload(page, picture(page, '#2030c0', '#20a0c0'))
                blue = colours(page, 'image')
                self.assertNotEqual(blue, red)
                page.wait_for_timeout(500)
                saved()
                # Draws the other project's picture from its record.
                drawn = page.evaluate("""async()=>{
                  const {storedLook,picture}=await import('./js/projects/thumbs.js');
                  const {THEMES}=await import('./js/core/config.js');
                  const db=await new Promise(r=>{const q=indexedDB.open('vb.studio.projects');q.onsuccess=()=>r(q.result)});
                  const get=(s,k)=>new Promise(r=>{const q=db.transaction(s).objectStore(s)[k===undefined?'getAll':'get'](k);
                    q.onsuccess=()=>r(q.result)});
                  const all=await get('projects');
                  const other=all.find(d=>d.current.options.textVertical==='bottom');
                  const look=await storedLook(other.current,kind=>get('media',other.current.files[kind]));
                  const c=document.createElement('canvas'); c.width=108; c.height=192;
                  look.draw(c);
                  db.close();
                  const p=c.getContext('2d').getImageData(54,20,1,1).data;
                  return {pixel:[p[0],p[1],p[2]],after:[THEMES.image.bg,...THEMES.image.accents]};
                }""")
                self.assertGreater(drawn['pixel'][0], drawn['pixel'][2], 'its own photo')
                self.assertEqual(drawn['after'], blue, 'no colours carried over')
                self.assertEqual(colours(page, 'image'), blue)
                self.assertFalse(errors, errors)
                self.assertGreaterEqual(len(page.evaluate(RECORDS)), 3)
            finally:
                browser.close()


if __name__ == '__main__':
    unittest.main()
