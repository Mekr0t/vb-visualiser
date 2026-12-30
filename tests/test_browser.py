"""Existing browser regressions, run with python -m unittest tests.test_browser."""
import json
import tempfile
import unittest
import zlib
from contextlib import contextmanager
from pathlib import Path

from playwright.sync_api import sync_playwright

from pipeline import styles
from pipeline.run import ROOT, load_track, server
from tests.browser import launch


@contextmanager
def studio():
    """The app in an empty browser profile, failing on any page error."""
    routes = {'/': ROOT / 'index.html', '/demo/track.wav': ROOT / 'demo/track.wav',
              '/demo/sample.lrc': ROOT / 'demo/sample.lrc'}
    with server(routes) as origin, sync_playwright() as pw:
        browser = launch(pw)
        try:
            context = browser.new_context(viewport={'width': 1280, 'height': 900})
            context.route('https://**/*', lambda route: route.abort())
            errors = []
            context.on('weberror', lambda error: errors.append(str(error.error)))
            page = context.new_page()
            page.goto(origin + '/?demo=0', wait_until='domcontentloaded')
            yield page
            assert not errors, errors
        finally:
            browser.close()


def app_state(page):
    return page.evaluate("""async()=>{
      const {state}=await import('./js/core/state.js');
      const {sequence}=await import('./js/edit/looks.js');
      return {mode:state.mode,theme:state.theme,anim:state.lyrAnim,cuts:sequence.cuts};
    }""")


def load_sample(page, time=None):
    page.click('#startSample')
    page.wait_for_selector('#player.loaded')
    page.evaluate("""async t=>{const {audio}=await import('./js/audio/audio.js');
        audio.pause(); if(t!==null) audio.currentTime=t}""", time)


def use_idea(page, index=0):
    """Smart Create proposes three edits; take one."""
    page.wait_for_selector('#ideasDialog[open]')
    page.locator('.ideaUse').nth(index).click()
    page.wait_for_selector('#ideasDialog', state='hidden')


def other_ways(page):
    """Opens the folded ways to record, as a user would before using them."""
    if not page.evaluate("document.querySelector('#otherWays').open"):
        page.click('#otherWays summary')


def pressed_lengths(page):
    """Which choices of length look pressed; there should always be one."""
    return page.evaluate("""[...document.querySelectorAll('#rangeShortcuts button,#bestSeg button')]
        .filter(b=>b.getAttribute('aria-pressed')==='true').map(b=>b.id||b.dataset.best)""")


def project_action(page, action, card=None):
    """An item of a project card's ⋯ menu, on the first card unless given one."""
    card = card or page.locator('#projectList article').first
    card.locator('.projectMore').click()
    card.get_by_role('menuitem', name=action).click()


def wait_for_versions(page):
    page.wait_for_selector('#projectList [role=menuitem]:has-text("History")', state='attached')


# Every stored project record, its thumbnail as a size.
RECORDS = """async()=>{
  const db=await new Promise(r=>{const q=indexedDB.open('vb.studio.projects');q.onsuccess=()=>r(q.result)});
  const all=await new Promise(r=>{const q=db.transaction('projects').objectStore('projects').getAll();q.onsuccess=()=>r(q.result)});
  db.close();
  return all.map(({thumb,...doc})=>({...doc,thumb:thumb?thumb.blob.size:null}));
}"""


# Copies of the only project under other names, older and without a thumbnail,
# as an earlier version of the app left them.
SEED = """async names=>{
  const db=await new Promise(r=>{const q=indexedDB.open('vb.studio.projects');q.onsuccess=()=>r(q.result)});
  const base=(await new Promise(r=>{const q=db.transaction('projects').objectStore('projects').getAll();q.onsuccess=()=>r(q.result)}))[0];
  const tx=db.transaction('projects','readwrite');
  names.forEach((name,i)=>{
    const doc=structuredClone(base);
    delete doc.thumb;
    Object.assign(doc,{id:'seed-'+i,created:base.created+(i+1)*1000,updated:base.updated-(i+1)*3600000});
    doc.current.name=name;
    doc.current.prefs.mode=['orbit','ring','wave','galaxy'][i%4];
    doc.current.prefs.theme='neon';
    doc.history=[{...doc.current,savedAt:doc.updated,manual:true}];
    tx.objectStore('projects').put(doc);
  });
  await new Promise(r=>tx.oncomplete=r);
  db.close();
}"""


# How many clearly different colours a picture has, and a small copy of it.
PICTURE = """async img=>{
  await img.decode();
  const c=document.createElement('canvas'); c.width=27; c.height=48;
  const x=c.getContext('2d'); x.drawImage(img,0,0,27,48);
  const data=x.getImageData(0,0,27,48).data, colours=new Set();
  for(let i=0;i<data.length;i+=4) colours.add((data[i]>>4)+','+(data[i+1]>>4)+','+(data[i+2]>>4));
  return {colours:colours.size,pixels:c.toDataURL(),width:img.naturalWidth};
}"""


def watching(page):
    return tuple(page.evaluate("[document.body.classList.contains('watch'),!!document.fullscreenElement]"))


# The stage as an export would draw it, a few frames into `t`.
STAGE_FRAME = """async t=>{
  const {beginOffline}=await import('./js/export/offline.js');
  const take=await beginOffline({from:t,fps:30});
  try{ for(let i=0;i<=6;i++) await take.frame(i); return document.querySelector('#cv').toDataURL(); }
  finally{ take.end(); }
}"""


# The whole style, custom colours included, with the director and the cuts.
def edit_state(page):
    return page.evaluate("""async()=>{
      const {captureCurrentStyle,sequence}=await import('./js/edit/looks.js');
      const {state}=await import('./js/core/state.js');
      const {lyr}=await import('./js/lyrics/lyrics.js');
      const style=captureCurrentStyle();
      style.lyrColor=style.lyrColor.toLowerCase();   // a colour input lowercases it
      return {style,director:state.director,cuts:sequence.cuts,lines:lyr.lines};
    }""")


def playback(page):
    return page.evaluate("async()=>{const {audio}=await import('./js/audio/audio.js'); return [audio.currentTime,audio.paused]}")


# Counts the stage's own frame loop: one request a frame, neither none nor two.
COUNT_LOOP = """const raf=window.requestAnimationFrame.bind(window); window.__loop=0;
    window.requestAnimationFrame=cb=>{ if(String(cb).includes('renderFrame(')) window.__loop++; return raf(cb); };"""


# What an undo has to bring back: the state behind the video and everything the
# panel says about it, prerendered backgrounds included.
SNAPSHOT = """async()=>{
  const {state}=await import('./js/core/state.js'), {THEMES}=await import('./js/core/config.js');
  const {currentPrefs}=await import('./js/core/prefs.js'), {lyr}=await import('./js/lyrics/lyrics.js');
  const {sequence}=await import('./js/edit/looks.js'), {video}=await import('./js/render/videobg.js');
  const prefs=currentPrefs(), ui={};
  delete prefs.openSections;
  const framing={};
  for(const p of ['bg','cover','vid']) for(const k of ['Fit','Zoom','X','Y']) framing[p+k]=state[p+k];
  for(const el of document.querySelectorAll('#console *, #timeLabel, #lyricJump, #sceneLane button, #lyricLane button')){
    if(el.closest('svg,#lookMenu,#smartResult,#sec-export,#direction') || el.tagName==='CANVAS') continue;
    const name=el.id||el.closest('[id]').id+' '+(el.dataset.mode||el.dataset.theme||el.dataset.fit||el.dataset.rate||
      el.dataset.value||el.dataset.id||'')+' '+el.tagName+[...el.parentNode.children].indexOf(el);
    ui[name]=[el.value,el.checked,el.disabled,el.hidden,el.classList.contains('on'),el.classList.contains('warn'),
      el.classList.contains('inert'),el.getAttribute('aria-pressed'),el.getAttribute('aria-checked'),
      el.matches('#lookGrid *')?'':el.style.left+el.style.background,
      el.children.length||el.matches('option')?'':el.textContent].join('|');
  }
  const picture=c=>c&&c.toDataURL('image/jpeg',.3);
  const size=f=>f&&f.name+f.size;
  return {prefs,framing,ui,title:state.title,artist:state.artist,offset:lyr.offsetMs,
    lyrics:[lyr.plain,lyr.source,lyr.lines],cuts:sequence.cuts,custom:THEMES.custom,
    auto:THEMES.auto.ready&&THEMES.auto,image:THEMES.image.ready&&THEMES.image,
    photo:[state.focus,state.focusSize,state.textVertical,state.textWide,state.shadeVertical,
      state.shadeWide,state.imagePalette],
    camera:[state.photoMode,state.photoMove,state.photoAmount],
    on:[state.customBg,state.useCustomArt,state.videoBg,state.vidRate,video.playbackRate],
    media:[size(state.customBgImage?.sourceFile),size(state.customArt?.sourceFile),size(video.sourceFile),!!video.src,!!state.art],
    background:picture(state.customBgCanvas),art:picture(state.artBgCanvas)};
}"""


def names(page):
    """What the two buttons would undo and redo, None for nothing."""
    return tuple(page.evaluate("""()=>['undoBtn','redoBtn'].map(id=>{const b=document.getElementById(id);
        return b.disabled?null:b.getAttribute('aria-label').replace(/^(Undo|Redo) /,'')})"""))


def difference(a, b, at=''):
    if isinstance(a, dict) and isinstance(b, dict):
        return [d for k in a.keys() | b.keys() for d in difference(a.get(k), b.get(k), f'{at}.{k}')]
    return [] if a == b else [(at, str(a)[:90], str(b)[:90])]


# A second of video for the background, encoded by the browser itself.
CLIP = """async color=>{
  const {Muxer,ArrayBufferTarget}=await import('./js/vendor/mp4-muxer.js');
  const target=new ArrayBufferTarget();
  const muxer=new Muxer({target,video:{codec:'vp9',width:160,height:288},fastStart:'in-memory'});
  const encoder=new VideoEncoder({output:(c,m)=>muxer.addVideoChunk(c,m),error:e=>{throw e}});
  encoder.configure({codec:'vp09.00.10.08',width:160,height:288,bitrate:1e5});
  const c=new OffscreenCanvas(160,288), x=c.getContext('2d');
  x.fillStyle=color; x.fillRect(0,0,160,288);
  for(let i=0;i<10;i++){
    const frame=new VideoFrame(c,{timestamp:i*1e5,duration:1e5});
    encoder.encode(frame); frame.close();
  }
  await encoder.flush();
  muxer.finalize();
  return [...new Uint8Array(target.buffer)];
}"""


def image(page, color):
    return bytes(page.evaluate("""async color=>{
      const c=document.createElement('canvas'); c.width=60; c.height=90; const x=c.getContext('2d');
      x.fillStyle=color; x.fillRect(0,0,60,90); x.fillStyle='#fff'; x.fillRect(5,5,20,30);
      const blob=await new Promise(r=>c.toBlob(r)); return [...new Uint8Array(await blob.arrayBuffer())];
    }""", color))


# Firefox dies on a seek to certain MP3 frames; Chromium doesn't, so the failure
# is acted out. `seen` is what listeners added after the app's own are told.
DECODE_ERROR = """async()=>{
  const {audio}=await import('./js/audio/audio.js');
  window.audio=audio; window.seen=[];
  for(const type of ['error','abort','emptied','loadstart','durationchange','loadedmetadata','play','pause'])
    audio.addEventListener(type,()=>seen.push(type));
  window.fail=(code=3,meanwhile)=>{
    Object.defineProperty(audio,'error',{configurable:true,get:()=>({code})});
    meanwhile?.();
    audio.dispatchEvent(new Event('error'));
    delete audio.error;
  };
  // A wait for what never comes must fail the test, not hang it.
  window.next=type=>new Promise((resolve,reject)=>{
    const late=setTimeout(()=>reject(Error('no '+type)),5000);
    audio.addEventListener(type,()=>{ clearTimeout(late); resolve(); },{once:true});
  });
  window.seek=async t=>{ const done=next('seeked'); audio.currentTime=t; await done; };
}"""
REFUSED = 'Cannot play this file. Try another MP3 or WAV.'


class BrowserTests(unittest.TestCase):
    def assert_shows(self, page, expected, message=''):
        """The snapshot, once the panel's own short timers have run."""
        for _ in range(25):
            found = page.evaluate(SNAPSHOT)
            if found == expected:
                return
            page.wait_for_timeout(100)
        self.fail(f'{message}: {difference(expected, found)[:6]}')

    def settled(self, page):
        page.wait_for_timeout(200)
        return page.evaluate(SNAPSHOT)

    def test_undo_every_control(self):
        with studio() as page:
            load_sample(page, 10)
            page.click('#timelineToggle')
            page.click('[data-tool=edit]')
            page.evaluate("document.querySelectorAll('#console details').forEach(d=>{d.open=true})")
            self.assertEqual(names(page), (None, None), 'loading a song leaves nothing to undo')

            driven = {'lyrAnim'}          # through its tiles

            def slider(id, value):
                driven.add(id)
                return lambda: page.fill('#' + id, str(value))

            def toggle(id):
                driven.add(id)
                return lambda: page.locator(f'label:has(#{id})').click()

            def select(id, value):
                driven.add(id)
                return lambda: page.select_option('#' + id, value)

            # The path arrives by itself, and the panel says so until then.
            def camera(selector):
                page.locator(selector).click()
                page.wait_for_function("""async()=>{const {state}=await import('./js/core/state.js');
                    const {analysing}=await import('./js/edit/route.js');
                    return !!state.photoPath && !analysing()}""")

            def click(selector):
                return lambda: page.click(selector)

            def upload(id, name, mime, data):
                def change():
                    was = page.get_attribute('#undoBtn', 'title')
                    page.set_input_files('#' + id, {'name': name, 'mimeType': mime, 'buffer': data})
                    page.wait_for_function("was=>document.querySelector('#undoBtn').title!==was", arg=was)
                return change

            # A mode that also shows the field for it, uploads before what frames them.
            red, blue = image(page, '#c03020'), image(page, '#2030c0')
            clip = bytes(page.evaluate(CLIP, '#205030'))
            tools = {'edit': [
                ('Visual mode', click('[data-mode=type]')), ('Type shows', select('typeSource', 'artist')),
                ('Show visualiser', toggle('tVisualiser')), ('Theme', click('[data-theme=custom]')),
                ('Custom colours', slider('cc1', '#123456')), ('Custom colours', slider('ccBg', '#102030')),
                ('Beat flash', toggle('tFlash')), ('Particles', toggle('tParticles')),
                ('Screen shake', toggle('tShake')), ('Shake intensity', slider('shakeInt', 12)),
                ('Beat sensitivity', slider('sens', 81)),
                ('Trails', slider('fxTrails', 31)), ('Beat zoom', slider('fxZoom', 32)),
                ('Glitch on beat', slider('fxGlitch', 33)), ('Vignette', slider('fxVignette', 34)),
                ('Film grain', slider('fxGrain', 35)),
                ('Song card', toggle('tCard')), ('Watermark', toggle('tWm')),
                ('Watermark text', slider('wmInput', '@me')),
                ('Album-art background', toggle('tArtBg')), ('Background darkness', slider('bgDark', 77)),
                ('Background image', upload('bgInput', 'red.png', 'image/png', red)),
                ('Background zoom', slider('bgZoom', 180)), ('Background position', slider('bgX', 40)),
                ('Background position', slider('bgY', -30)), ('Background fit', click('#bgFitSeg [data-fit=contain]')),
                ('Reset framing', click('#bgFrameReset')), ('Background zoom', slider('bgZoom', 150)),
                ('Background image', upload('bgInput', 'blue.png', 'image/png', blue)),
                ('Theme', click('[data-theme=image]')), ('Focus point', click('#focusPad')),
                ('Protected area', slider('focusSize', 35)),
                ('Text position', click('#textSeg [data-place=top]')),
                ('Shade behind text', toggle('tShade')), ('Focus point', click('#focusClear')),
                ('Photo layout', click('#suggestBtn')),
                ('Photo animation', lambda: camera('#photoSeg [data-photo=image]')),
                ('Photo animation', click('#photoSeg [data-photo=both]')),
                ('Camera movement', lambda: camera('label:has(#tMove)')), ('Camera movement', toggle('tMove')),
                ('Movement amount', slider('photoAmount', 70)), ('Show lyrics', toggle('tPhotoLyrics')),
                ('Custom background', toggle('tCustomBg')),
                ('Cover art', upload('coverInput', 'red.png', 'image/png', red)),
                ('Cover zoom', slider('coverZoom', 170)), ('Cover position', slider('coverX', 20)),
                ('Cover position', slider('coverY', 25)), ('Cover fit', click('#coverFitSeg [data-fit=contain]')),
                ('Theme', click('[data-theme=auto]')),
                ('Cover art', upload('coverInput', 'blue.png', 'image/png', blue)),
                ('Theme', click('[data-theme=custom]')), ('Custom colours', click('#ccFromArt')),
                ('Custom cover', toggle('tCoverArt')),
                ('Background video', upload('vidInput', 'clip.mp4', 'video/mp4', clip)),
                ('Video zoom', slider('vidZoom', 140)), ('Video position', slider('vidX', 10)),
                ('Video position', slider('vidY', 15)), ('Video fit', click('#vidFitSeg [data-fit=contain]')),
                ('Video speed', click('#vidRateSeg [data-rate="0.5"]')), ('Video background', toggle('tVideoBg')),
            ], 'lyrics': [
                ('Show lyrics', toggle('tLyrics')), ('Sync offset', slider('lyrOff', 450)),
                ('Lyric animation', click('#sec-lyrics [data-value=roll]')),
                ('Word timing method', click('#estModeSeg [data-mode=syllables]')),
                ('Font', select('lyrFont', 'serif')), ('Lyrics size', slider('lyrSize', 90)),
                ('Lyrics height', slider('lyrPos', 20)), ('Lyrics outline', slider('lyrOutline', 10)),
                ('Lyrics colour', slider('lyrColor', '#ff8800')), ('Match theme accent', toggle('tLyrThemeColor')),
                ('All caps', toggle('tLyrCaps')),
            ], 'track': [('Title', slider('titleInput', 'Renamed')), ('Artist', slider('artistInput', 'Someone'))],
                'style': [('Director', toggle('director')),
                          ('Style Crystal', click('[data-id="builtin:Crystal"] .lookPick'))]}
            history = []
            for tool, controls in tools.items():
                page.click(f'button[data-tool={tool}]')
                before = self.settled(page)
                for name, change in controls:
                    change()
                    self.assertEqual(names(page), (name, None))
                    after = self.settled(page)
                    self.assertNotEqual(before, after, name)
                    page.click('#undoBtn')
                    self.assertEqual(names(page)[1], name)
                    self.assertEqual(page.inner_text('#undoNotice'), 'Undone: ' + name)
                    self.assert_shows(page, before, 'undo ' + name)
                    page.click('#redoBtn')
                    self.assert_shows(page, after, 'redo ' + name)
                    history.append((name, after))
                    before = after
            controls = page.evaluate("""()=>[...document.querySelectorAll('#console input,#console select')]
                .filter(e=>!e.closest('#sec-export') && e.type!=='file').map(e=>e.id)""")
            self.assertEqual(set(controls) - driven, {
                'saveName', 'styleFilter', 'tSafe',     # not part of the video
                'transition',                           # test_undo_mixed_order
                'photoTransition',                      # test_photo_cuts
                'cc0', 'cc2',                           # wired like cc1
            }, 'a new control needs a line in this test')

            # All the way back in one go, and forward again.
            for _ in history:
                page.keyboard.press('Control+z')
            self.assertEqual(names(page)[0], None)
            page.evaluate("async()=>{const {redo}=await import('./js/edit/history.js'); for(let i=0;i<99;i++) redo()}")
            page.click('button[data-tool=style]')
            self.assert_shows(page, history[-1][1], 'everything redone')

    def test_undo_bursts_and_shortcuts(self):
        with studio() as page:
            # Before a song as well.
            page.get_by_role('button', name='Pulse', exact=True).click()
            self.assertEqual(names(page), ('Style Pulse', None))
            page.keyboard.press('Control+z')
            self.assertEqual(app_state(page)['mode'], 'bars')
            load_sample(page, 10)
            self.assertEqual(names(page), (None, None), 'a song starts its own history')
            state = lambda key: page.evaluate("async k=>(await import('./js/core/state.js')).state[k]", key)
            page.click('#timelineToggle')
            page.click('[data-tool=edit]')
            page.evaluate("document.querySelectorAll('#console details').forEach(d=>{d.open=true})")

            # One drag, rest included, is one step. The next drag is the next.
            grain = page.locator('#fxGrain')
            grain.scroll_into_view_if_needed()

            def drag(*stops):
                box = grain.bounding_box()
                at = lambda f: (box['x'] + box['width'] * f, box['y'] + box['height'] / 2)
                page.mouse.move(*at(stops[0]))
                page.mouse.down()
                for f in stops[1:]:
                    page.mouse.move(*at(f), steps=4)
                    page.wait_for_timeout(120)
                page.wait_for_timeout(1100)
                page.mouse.move(*at(stops[-1] + .02))
                page.mouse.up()
            drag(.1, .3, .5)
            first = state('fxGrain')
            drag(.5, .8)
            self.assertNotEqual(state('fxGrain'), first)
            # The focused slider doesn't keep the shortcut to itself.
            self.assertEqual(page.evaluate('document.activeElement.id'), 'fxGrain')
            page.keyboard.press('Control+z')
            self.assertEqual(state('fxGrain'), first)
            page.keyboard.press('Control+z')
            self.assertEqual((state('fxGrain'), names(page)), (0, (None, 'Film grain')))
            page.keyboard.press('Control+Shift+z')
            page.keyboard.press('Control+y')
            self.assertGreater(state('fxGrain'), first)
            page.keyboard.press('Control+z')

            # Away and back again is nothing, and keeps what could be redone.
            page.evaluate("""v=>{const e=document.querySelector('#fxGrain'), set=x=>{e.value=x;
                e.dispatchEvent(new Event('input',{bubbles:true}))}; set(90); set(v);
                e.dispatchEvent(new Event('change',{bubbles:true}))}""", first)
            self.assertEqual(names(page), ('Film grain', 'Film grain'))
            # A new edit does not.
            page.locator('label:has(#tFlash)').click()
            self.assertEqual(names(page), ('Beat flash', None))
            page.locator('#tFlash').focus()
            page.keyboard.press('Control+z')
            self.assertEqual(state('flash'), True)

            # Quick repeats of a key are one step, another key is another.
            page.evaluate('document.activeElement.blur()')
            modes = [state('mode')]
            for _ in range(3):
                page.keyboard.press('m')
            page.keyboard.press('t')
            page.keyboard.press('l')
            page.keyboard.press(']')
            page.keyboard.press(']')
            self.assertEqual(names(page)[0], 'Sync offset')
            self.assertEqual(page.input_value('#lyrOff'), '200')
            for name in ('Sync offset', 'Show lyrics', 'Theme', 'Visual mode'):
                page.keyboard.press('Control+z')
                self.assertEqual(names(page)[1], name)
            self.assertEqual([state('mode')], modes)
            self.assertEqual(page.input_value('#lyrOff'), '0')
            page.keyboard.press('m')
            page.wait_for_timeout(900)
            page.keyboard.press('m')
            page.keyboard.press('Control+z')
            self.assertEqual(names(page), ('Visual mode', 'Visual mode'))

            # Typing: a burst is a step, and the field keeps its own undo.
            page.click('[data-tool=track]')
            page.click('#trackInfo summary') if not page.is_visible('#titleInput') else None
            title = page.input_value('#titleInput')
            page.fill('#titleInput', '')
            page.locator('#titleInput').press_sequentially('Night')
            page.keyboard.press('Control+z')
            self.assertEqual(state('theme'), 'studio')
            self.assertEqual(page.input_value('#titleInput'), state('title'))
            self.assertEqual(page.inner_text('#undoNotice'), 'Undone: Visual mode', 'not ours')
            page.fill('#titleInput', 'Night')
            page.click('#undoBtn')
            self.assertEqual((page.input_value('#titleInput'), state('title')), (title, title))

            # It stands down under dialogs, the editor and while recording.
            page.click('#redoBtn')
            top = names(page)
            for opened, close in (('#compareBtn', '#closeCompare'), ('#lyrEditBtn', '#lyrEdClose')):
                page.click('[data-tool=lyrics]' if 'lyr' in opened else '[data-tool=style]')
                page.click(opened)
                page.wait_for_function("document.querySelector('#undoBtn').disabled")
                page.keyboard.press('Control+z')
                page.click(close)
                page.wait_for_function("!document.querySelector('#undoBtn').disabled")
                self.assertEqual(names(page), top)
            page.click('#openExport')
            other_ways(page)
            page.click('#recBtn')
            page.wait_for_function("document.querySelector('#undoBtn').disabled")
            page.keyboard.press('Control+z')
            self.assertEqual(state('title'), 'Night')
            with page.expect_download():
                page.click('#recBtn')
            page.wait_for_function("!document.querySelector('#undoBtn').disabled")

            # Not part of the edit.
            page.click('[data-fps="60"]')
            page.click('[data-space=quick]')
            page.fill('#projectName', 'Named')
            page.keyboard.press('Enter')
            self.assertEqual(names(page), top)
            for width in (375, 320):
                page.set_viewport_size({'width': width, 'height': 750})
                self.assertLessEqual(page.evaluate("document.querySelector('#studioBar').scrollWidth"), width)
            page.click('#undoBtn')
            self.assertEqual(state('title'), title)

    def test_undo_mixed_order(self):
        with studio() as page:
            load_sample(page, 10)
            page.click('#timelineToggle')
            shots = [self.settled(page)]
            page.click('[data-tool=lyrics]')

            def step(change):
                change()
                shots.append(self.settled(page))

            step(lambda: page.fill('#lyrOff', '300'))
            page.click('[data-tool=style]')
            step(lambda: page.click('#addCut'))
            step(lambda: page.click('#cutSettings [data-value=roll]'))
            step(lambda: page.get_by_role('button', name='Silk', exact=True).click())
            page.locator('#lyricLane button').first.click()
            step(lambda: page.click('#lineLater'))
            step(lambda: page.locator('#sceneLane button').nth(1).press('ArrowLeft'))
            page.click('[data-tool=style]')
            step(lambda: (page.click('#smartCreate'), use_idea(page, 1)))
            self.assertTrue(page.is_visible('#smartUndo'))
            page.keyboard.press('v')
            self.assertFalse(page.is_visible('#smartUndo'), 'only while Smart Create is the latest step')
            page.keyboard.press('Control+z')
            self.assertTrue(page.is_visible('#smartUndo'))
            order = ['Smart Create', 'Move cut', 'Move line', 'Change scene', 'Transition', 'Add cut', 'Sync offset']

            # The panel also describes the scene at the playhead, so that stays put.
            def strip(shot):
                return {key: shot[key] for key in ('prefs', 'offset', 'lyrics', 'cuts', 'title')}
            for i, name in enumerate(order):
                self.assertEqual(names(page)[0], name)
                page.click('#undoBtn' if i else '#smartUndo')
                self.assertEqual(difference(strip(page.evaluate(SNAPSHOT)), strip(shots[-2 - i])), [], name)
            stored = "Object.entries(localStorage).filter(([k])=>k.startsWith('vb.cuts')).map(([,v])=>v)"
            self.assertEqual([json.loads(v)['cuts'] for v in page.evaluate(stored)], [[]])
            self.assertEqual(page.evaluate("Object.keys(localStorage).filter(k=>k.startsWith('vb.sync'))"), [],
                             'an undone edit is not kept for the next load')
            for i in range(len(order)):
                page.click('#redoBtn')
                self.assertEqual(difference(strip(page.evaluate(SNAPSHOT)), strip(shots[i + 1])), [])

            # Compare's Use is a step like any other.
            page.locator('#sceneLane button').first.click()
            page.click('#compareBtn')
            page.select_option('#compareB', 'builtin:Pulse')
            page.click('#useB')
            self.assertEqual(names(page), ('Style Pulse', None))
            page.click('#undoBtn')
            self.assertEqual(app_state(page)['mode'], shots[-1]['prefs']['mode'])

            # No more than a hundred steps, the oldest go first.
            page.evaluate("""()=>{const e=document.querySelector('#fxGrain');
              for(let i=0;i<130;i++){ e.value=1+i%90; for(const t of ['input','change'])
                e.dispatchEvent(new Event(t,{bubbles:true})); }}""")
            count = 0
            while names(page)[0] and count < 200:
                page.evaluate("async()=>(await import('./js/edit/history.js')).undo()")
                count += 1
            self.assertEqual(count, 100)

    def test_remove_all_scenes(self):
        with studio() as page:
            load_sample(page, 2)
            page.click('#timelineToggle')
            button = page.locator('#clearCuts')
            self.assertTrue(button.is_disabled())
            for time, name in ((6, 'Crystal'), (12, 'Silk'), (18, 'Pulse')):
                page.evaluate("async t=>{(await import('./js/audio/audio.js')).audio.currentTime=t}", time)
                page.select_option('#nextLook', label=name)
                page.click('#addCut')
            cuts = app_state(page)['cuts']
            self.assertEqual(len(cuts), 3)
            # Before the first scene there is nothing for − Cut, all of them are still there.
            page.evaluate("async()=>{(await import('./js/audio/audio.js')).audio.currentTime=2}")
            page.wait_for_selector('#removeCut[disabled]')
            self.assertTrue(button.is_enabled())
            button.click()
            self.assertEqual(app_state(page)['cuts'], [])
            self.assertEqual(page.inner_text('#editHint'), 'Removed 3 scenes · Undo brings them back')
            self.assertTrue(button.is_disabled())
            self.assertEqual(names(page), ('Remove all scenes', None))
            page.click('#undoBtn')
            self.assertEqual(app_state(page)['cuts'], cuts)
            self.assertTrue(button.is_enabled())
            page.click('#redoBtn')
            self.assertEqual(app_state(page)['cuts'], [])
            self.assertTrue(button.is_disabled())

    def test_undo_lyrics(self):
        lines = lambda page: page.evaluate("async()=>(await import('./js/lyrics/lyrics.js')).lyr.lines")
        with studio() as page:
            page.set_input_files('#fileInput', ROOT / 'demo/track.wav')
            page.wait_for_selector('#player.loaded')
            page.evaluate("async()=>{(await import('./js/audio/audio.js')).audio.pause()}")
            page.wait_for_timeout(300)
            self.assertEqual(names(page), (None, None))
            page.click('#timelineToggle')
            page.click('[data-tool=lyrics]')
            page.wait_for_selector('#lyrStatus.warn')      # the network is blocked
            blank, offline = self.settled(page), page.inner_text('#lyrStatus')
            page.click('#lrcPasteBtn')
            page.fill('#lrcPasteArea', '[00:02.00] First words here\n[00:06.00] Second words here')
            page.click('#lrcApplyBtn')
            self.assertEqual(names(page), ('Load lyrics', None))
            pasted = lines(page)

            # The audio pass lands later, in the step it belongs to.
            page.evaluate("document.querySelector('#lyrEstimateBtn').click()")
            page.wait_for_function("document.querySelector('#lyrEstimateBtn').textContent.startsWith('Re-est')")
            timed = lines(page)
            self.assertTrue(timed[0]['wordsEst'])
            self.assertEqual(names(page), ('Word timings', None))
            page.keyboard.press('Control+z')
            self.assertEqual(lines(page), pasted)
            page.keyboard.press('Control+y')
            self.assertEqual(lines(page), timed)
            # Undone while still listening: it has nothing left to refine.
            page.evaluate("""async()=>{
              const {clearOnsetCache}=await import('./js/audio/onsets.js'); clearOnsetCache();
              const {undo}=await import('./js/edit/history.js');
              undo(); document.querySelector('#lyrEstimateBtn').click(); undo();}""")
            page.wait_for_function("!document.querySelector('#lyrEstimateBtn').textContent.startsWith('Analysing')")
            page.wait_for_timeout(200)
            self.assertEqual((lines(page), names(page)), (pasted, ('Load lyrics', 'Word timings')))

            # A session in the editor is one step, however many taps; none is none.
            page.click('#lyrEditBtn')
            page.click('#lyrEdGrain [data-grain=word]')
            page.click('#lyrEdClose')
            self.assertEqual(names(page), ('Load lyrics', 'Word timings'))
            page.click('#lyrEditBtn')
            page.click('#lyrEdGrain [data-grain=line]')
            page.locator('.led-text').first.fill('Changed words')
            page.locator('.led-row').nth(1).locator('.led-nudge button').last.click()
            page.click('#lyrEdAdd')
            page.click('#lyrEdClose')
            edited = lines(page)
            self.assertEqual(names(page), ('Edit lyrics', None))
            self.assertEqual(len(edited), 3)
            page.keyboard.press('Control+z')
            self.assertEqual([[l['text'], l['time']] for l in lines(page)],
                             [[l['text'], l['time']] for l in pasted])
            page.keyboard.press('Control+z')
            self.assert_shows(page, {**blank, 'ui': page.evaluate(SNAPSHOT)['ui']}, 'no lyrics again')
            self.assertEqual(page.inner_text('#lyrStatus'), offline)
            page.keyboard.press('Control+y')
            page.keyboard.press('Control+y')
            self.assertEqual([l['text'] for l in lines(page)], [l['text'] for l in edited])

            # Lyrics that arrive by themselves are not a step. Older ones let go
            # of the lyrics they knew and keep everything else.
            page.keyboard.press('Control+z')
            page.keyboard.press('v')
            page.evaluate("""async()=>{
              const {applyRecord}=await import('./js/lyrics/lyrics.js');
              await applyRecord({syncedLyrics:'[00:01.00] Found line\\n[00:03.00] Another'},true)}""")
            self.assertEqual(names(page), ('Show visualiser', None))
            page.keyboard.press('Control+z')
            self.assertEqual(names(page), (None, 'Show visualiser'))
            self.assertEqual(lines(page)[0]['text'], 'Found line')
            # One picked by hand is.
            page.evaluate("""async()=>{
              const {applyRecord}=await import('./js/lyrics/lyrics.js');
              await applyRecord({syncedLyrics:'[00:01.00] Picked line'})}""")
            self.assertEqual(names(page), ('Load lyrics', None))
            page.keyboard.press('Control+z')
            self.assertEqual(lines(page)[0]['text'], 'Found line')

            page.set_input_files('#fileInput', ROOT / 'demo/track.wav')
            page.wait_for_function("document.querySelector('#redoBtn').disabled")
            page.wait_for_timeout(300)
            self.assertEqual(names(page), (None, None), 'another song starts over')

    def test_undo_media_in_project(self):
        with studio() as page:
            load_sample(page, 10)
            page.click('#timelineToggle')
            page.click('[data-tool=edit]')
            for name, color in (('red.png', '#c03020'), ('blue.png', '#2030c0')):
                page.set_input_files('#bgInput', {'name': name, 'mimeType': 'image/png', 'buffer': image(page, color)})
                page.wait_for_function("""async n=>(await import('./js/core/state.js')).state.customBgImage?.sourceFile.name===n""", arg=name)
            clip = bytes(page.evaluate(CLIP, '#205030'))
            page.set_input_files('#vidInput', {'name': 'clip.mp4', 'mimeType': 'video/mp4', 'buffer': clip})
            page.wait_for_function("document.querySelector('#tVideoBg').checked")

            # A file that won't decode leaves the video that was there.
            page.set_input_files('#vidInput', {'name': 'bad.webm', 'mimeType': 'video/webm', 'buffer': b'nothing'})
            page.wait_for_selector('#vidStatus.warn', state='attached')
            page.wait_for_function("async()=>(await import('./js/render/videobg.js')).videoReady()")
            self.assertEqual(names(page)[0], 'Background video')
            self.assertIn('bad.webm', page.text_content('#vidStatus'))

            media = """async()=>{
              const {state}=await import('./js/core/state.js'), {video}=await import('./js/render/videobg.js');
              return [state.customBgImage?.sourceFile.name??null,video.sourceFile?.name??null,state.videoBg]}"""

            def reopened():
                # The save is debounced, and drops media the project no longer uses.
                page.wait_for_timeout(700)
                page.wait_for_selector('#saveState:has-text("Saved locally")', state='attached')
                page.reload()
                if 'project=' not in page.url:
                    page.click('#resumeProject')
                page.wait_for_selector('#player.loaded')
                page.wait_for_timeout(300)
                self.assertEqual(names(page), (None, None))
                return page.evaluate(media)
            page.wait_for_timeout(700)
            page.click('#undoBtn')
            page.click('#undoBtn')
            self.assertEqual(page.evaluate(media), ['red.png', None, False])
            page.wait_for_timeout(700)
            page.click('#redoBtn')
            page.click('#redoBtn')
            self.assertEqual(page.evaluate(media), ['blue.png', 'clip.mp4', True])
            page.wait_for_function("async()=>(await import('./js/render/videobg.js')).videoReady()")
            page.wait_for_timeout(700)
            page.click('#undoBtn')
            page.click('#undoBtn')
            self.assertEqual(reopened(), ['red.png', None, False])

            # The stored picture is gone from the project, then wanted again.
            page.set_input_files('#bgInput', {'name': 'new.png', 'mimeType': 'image/png',
                                              'buffer': image(page, '#20c030')})
            page.wait_for_function("!document.querySelector('#undoBtn').disabled")
            page.wait_for_timeout(700)
            page.click('#undoBtn')
            self.assertEqual(reopened(), ['red.png', None, False])

    def assert_one_loop(self, page):
        page.wait_for_timeout(100)
        requests = page.evaluate("""()=>new Promise(done=>{
          let frames=0; const from=window.__loop;
          const tick=()=>++frames<12 ? requestAnimationFrame(tick) : done(window.__loop-from);
          requestAnimationFrame(tick);})""")
        self.assertTrue(10 <= requests <= 14, requests)

    def test_ideas_dialog(self):
        with studio() as page:
            page.add_init_script(COUNT_LOOP)
            page.reload()
            load_sample(page, 10)
            self.assert_one_loop(page)
            before = edit_state(page)
            page.click('#smartCreate')
            page.wait_for_selector('#ideasDialog[open]')
            self.assertEqual(page.locator('.idea h3').all_inner_texts(), ['Cinematic', 'Kinetic', 'Graphic'])
            self.assertEqual(page.evaluate('document.activeElement.id'), 'ideasPlay')
            page.wait_for_function("document.querySelector('#ideasPlay').textContent==='Pause'")
            page.wait_for_timeout(100)
            resting = page.evaluate('window.__loop')
            page.wait_for_timeout(200)
            self.assertEqual(page.evaluate('window.__loop'), resting, 'the stage loop rests')
            drawn = lambda: page.locator('.idea canvas').first.evaluate('c=>c.toDataURL()')
            first = drawn()
            page.wait_for_timeout(300)
            self.assertNotEqual(drawn(), first)
            page.keyboard.press('Space')
            page.wait_for_function("document.querySelector('#ideasPlay').textContent==='Play'")
            chips = page.locator('#ideasSections button')
            self.assertGreater(chips.count(), 1)
            chips.last.click()
            self.assertGreater(playback(page)[0], 1)
            self.assertEqual(chips.last.get_attribute('aria-current'), '')
            self.assertTrue(page.is_disabled('#ideasBack'))
            strips = lambda: page.locator('.ideaStrip').evaluate_all('all=>all.map(e=>e.innerHTML)')
            opening = strips()
            at = playback(page)[0]
            page.click('#ideasMore')
            self.assertEqual(page.inner_text('#ideasRound'), 'Set 2')
            self.assertNotEqual(strips(), opening)
            self.assertEqual(playback(page)[0], at)
            page.click('#ideasBack')
            self.assertEqual(page.inner_text('#ideasRound'), 'Set 1')
            self.assertEqual(strips(), opening)
            page.locator('.idea canvas').first.click()
            self.assertTrue(page.is_visible('#ideasDialog'))

            # Every way out leaves the song and the edit as they were.
            for leave in (lambda: page.keyboard.press('Escape'), lambda: page.click('#closeIdeas')):
                if not page.is_visible('#ideasDialog'):
                    page.click('#smartCreate')
                    page.wait_for_selector('#ideasDialog[open]')
                leave()
                page.wait_for_selector('#ideasDialog', state='hidden')
                page.wait_for_function("async()=>{const {audio}=await import('./js/audio/audio.js'); return audio.paused}")
                self.assertAlmostEqual(playback(page)[0], 10, delta=.05)
                self.assertEqual(edit_state(page), before)
                self.assert_one_loop(page)

            page.click('#playBtn')
            page.click('#smartCreate')
            use_idea(page, 2)
            page.wait_for_timeout(200)
            position, paused = playback(page)
            self.assertFalse(paused, 'choosing leaves a playing song playing')
            self.assertTrue(10 <= position < 14, position)
            self.assert_one_loop(page)

            # Another track while it is analysing: nothing opens.
            page.evaluate("""async()=>{
              const {loadFile}=await import('./js/audio/audio.js');
              const file=await (await fetch('demo/track.wav')).blob();
              document.querySelector('#smartCreate').click();
              loadFile(new File([file],'other.wav'));
            }""")
            page.wait_for_selector('#smartCreate:enabled')
            self.assertFalse(page.is_visible('#ideasDialog'))

    def test_ideas_apply(self):
        with studio() as page:
            load_sample(page, 0)
            page.click('#timelineToggle')
            page.evaluate("""()=>{
              const set=(id,value,type='input')=>{const e=document.getElementById(id);
                if(e.type==='checkbox') e.checked=value; else e.value=value;
                e.dispatchEvent(new Event(type,{bubbles:true}));};
              document.querySelector('[data-theme=custom]').click();
              set('cc0','#123456'); set('cc1','#654321'); set('cc2','#abcdef'); set('ccBg','#010203');
              set('typeSource','artist','change'); set('shakeInt',17); set('lyrSize',91);
              set('director',false,'change');
            }""")
            before = edit_state(page)
            page.click('#smartCreate')
            use_idea(page, 1)
            page.wait_for_selector('#smartUndo')
            draft = edit_state(page)
            self.assertNotEqual(draft['style'], before['style'])
            self.assertTrue(draft['director'])
            self.assertEqual(draft['lines'], before['lines'])
            self.assertEqual(page.inner_text('#smartStatus'), f"Kinetic · {len(draft['cuts']) + 1} scenes")
            self.assertEqual(page.inner_text('#activeLook'), 'Base · Kinetic')

            # A scene keeps a built-in's name with its own settings.
            cut = draft['cuts'][0]
            page.locator('#sceneLane button').nth(1).click()
            self.assertEqual(page.inner_text('#activeLook'), 'Scene · ' + cut['name'])
            card = page.get_by_role('button', name=cut['name'], exact=True).and_(page.locator('.lookPick'))
            self.assertEqual(card.get_attribute('aria-pressed'), 'true')
            page.select_option('#transition', 'roll' if cut['transition'] != 'roll' else 'dive')
            self.assertEqual(edit_state(page)['cuts'][0]['style'], cut['style'])
            page.locator('#sceneLane button').nth(1).press('ArrowRight')
            moved = edit_state(page)['cuts'][0]
            self.assertNotEqual(moved['time'], cut['time'])
            self.assertEqual(moved['style'], cut['style'])
            page.evaluate("async t=>{(await import('./js/audio/audio.js')).audio.currentTime=t}", moved['time'] + .3)
            page.wait_for_function("name=>document.querySelector('#activeLook').textContent==='Scene · '+name",
                                   arg=cut['name'])
            page.click('#compareBtn')
            self.assertIn(cut['name'], page.inner_text('#compareHint'))
            page.keyboard.press('Escape')
            page.click('#undoBtn')
            page.click('#undoBtn')

            page.click('#smartUndo')
            self.assertEqual(edit_state(page), before)
            page.click('#redoBtn')
            self.assertEqual(edit_state(page), draft)
            page.locator('#sceneLane button').first.click()
            self.assertEqual(page.inner_text('#activeLook'), 'Base · Kinetic')

    def test_section_lane(self):
        with studio() as page:
            load_sample(page, 0)
            page.click('#timelineToggle')
            blocks = page.locator('#sectionLane button')
            blocks.nth(1).wait_for()
            self.assertTrue(page.is_visible('#sectionLabel'))
            self.assertEqual(blocks.first.get_attribute('aria-current'), '')
            blocks.nth(1).click()
            start = page.evaluate("""async()=>{
              const {prepareStructure}=await import('./js/audio/structure.js');
              const {state}=await import('./js/core/state.js');
              const {songLines}=await import('./js/ui/sections.js');
              return (await prepareStructure(state.audioFile,songLines())).sections[1].start;
            }""")
            self.assertAlmostEqual(playback(page)[0], start, delta=.05)
            page.wait_for_selector('#sectionLane button:nth-child(2).active')

    def test_project_backup(self):
        routes = {'/': ROOT / 'index.html', '/demo/track.wav': ROOT / 'demo/track.wav',
                  '/demo/sample.lrc': ROOT / 'demo/sample.lrc'}
        with server(routes) as origin, sync_playwright() as pw:
            browser = launch(pw)
            try:
                page = browser.new_page()
                page.route('https://**/*', lambda route: route.abort())
                page.goto(origin + '/?demo=0')
                page.fill('#projectName', 'Nočné mesto')
                page.click('[data-launch=smart]')
                page.click('#startSample')
                use_idea(page)
                page.wait_for_selector('#smartUndo')
                page.click('#projectsBtn')
                page.click('#saveVersion')
                wait_for_versions(page)
                with page.expect_download() as download:
                    project_action(page, 'Export .vbproject')
                self.assertEqual(download.value.suggested_filename, 'Nočné mesto.vbproject')
                data = download.value.path().read_bytes()
                page.close()

                # browser.new_page creates an isolated storage context.
                page = browser.new_page()
                page.route('https://**/*', lambda route: route.abort())
                page.goto(origin + '/?demo=0')
                page.click('#projectsBtn')
                page.wait_for_selector('#projectList .projectEmpty')

                def upload(payload):
                    page.set_input_files('#projectFile', {'name': 'backup.vbproject',
                                         'mimeType': 'application/octet-stream', 'buffer': payload})

                upload(data[:-1] + bytes([data[-1] ^ 1]))
                page.wait_for_selector('#libraryStatus:has-text("damaged")')
                self.assertEqual(page.locator('#projectList article').count(), 0)
                upload(data)
                page.wait_for_selector('#player.loaded')
                self.assertEqual(page.input_value('#projectName'), 'Nočné mesto')
                self.assertGreater(page.locator('#sceneLane button').count(), 1)
                self.assertGreater(page.locator('#lyricLane button').count(), 0)
                page.click('#projectsBtn')
                wait_for_versions(page)
                upload(data)
                page.wait_for_function("document.querySelector('#projectName').value.endsWith('imported')")
                page.wait_for_selector('#player.loaded')
                page.click('#projectsBtn')
                page.wait_for_selector('#projectList article:nth-child(2)')
                self.assertEqual(page.locator('#projectList article').count(), 2)
            finally:
                browser.close()

    def test_projects(self):
        routes = {'/': ROOT / 'index.html', '/demo/track.wav': ROOT / 'demo/track.wav',
                  '/demo/sample.lrc': ROOT / 'demo/sample.lrc'}
        with server(routes) as origin, sync_playwright() as pw:
            browser = launch(pw)
            try:
                context = browser.new_context()
                context.route('https://**/*', lambda route: route.abort())
                page = context.new_page()
                page.goto(origin + '/?demo=0')
                page.fill('#projectName', 'Original')
                page.click('[data-launch=smart]')
                page.click('#startSample')
                use_idea(page)
                page.wait_for_selector('#smartUndo')
                page.evaluate("""async()=>{
                    const {audio}=await import('./js/audio/audio.js');
                    audio.pause(); audio.currentTime=12.96;
                }""")
                page.click('#projectsBtn')
                page.click('#saveVersion')
                wait_for_versions(page)
                page.click('#closeProjects')
                page.fill('#projectName', 'Revised')
                page.wait_for_selector('#saveState:has-text("Saved locally")')
                page.close()

                page = context.new_page()
                page.goto(origin + '/?demo=0')
                page.click('#resumeProject:has-text("Revised")')
                page.wait_for_selector('#player.loaded')
                self.assertEqual(page.input_value('#projectName'), 'Revised')
                self.assertGreater(page.locator('#sceneLane button').count(), 1)
                self.assertGreater(page.locator('#lyricLane button').count(), 0)
                position = page.evaluate("async()=> (await import('./js/audio/audio.js')).audio.currentTime")
                self.assertAlmostEqual(position, 12.96, delta=0.02)
                page.click('#projectsBtn')
                project_action(page, 'History')
                page.click('button:has-text("Restore as copy")')
                page.wait_for_function("document.querySelector('#projectName').value.startsWith('Original')")
                page.wait_for_selector('#player.loaded')
                page.click('#projectsBtn')
                page.wait_for_selector('#projectList h3:has-text("Revised")')
                self.assertEqual(page.locator('#projectList article').count(), 2)
            finally:
                browser.close()

    def test_studio_layout(self):
        routes = {'/': ROOT / 'index.html', '/demo/track.wav': ROOT / 'demo/track.wav',
                  '/demo/sample.lrc': ROOT / 'demo/sample.lrc'}
        with server(routes) as origin, sync_playwright() as pw:
            browser = launch(pw)
            try:
                page = browser.new_page(viewport={'width': 1280, 'height': 820})
                errors = []
                page.on('pageerror', lambda error: errors.append(str(error)))
                page.route('https://**/*', lambda route: route.abort())
                page.goto(origin + '/?demo=0', wait_until='domcontentloaded')
                page.fill('#projectName', 'My edit')
                page.click('[data-launch=smart]')
                page.click('#startSample')
                use_idea(page)
                page.wait_for_selector('#smartUndo')
                page.evaluate("async()=>{(await import('./js/audio/audio.js')).audio.pause()}")
                page.click('#timelineToggle')
                self.assertEqual(page.locator('#player').bounding_box()['width'], 1280)
                self.assertEqual(page.input_value('#projectName'), 'My edit')
                self.assertNotEqual(page.input_value('#titleInput'), 'My edit')
                page.locator('#lyricLane button').first.click()
                before = page.inner_text('#lineTime')
                page.click('#lineLater')
                self.assertNotEqual(before, page.inner_text('#lineTime'))
                page.click('#undoBtn')
                self.assertEqual(before, page.inner_text('#lineTime'))
                page.locator('#sceneLane button').nth(1).click()
                self.assertTrue(page.is_visible('#cutSettings'))
                page.click('[data-tool=track]')
                self.assertTrue(page.is_visible('#dropzone'))
                page.click('#openExport')
                self.assertTrue(page.is_visible('#mp4Btn'))
                self.assertFalse(errors, errors)
            finally:
                browser.close()

    def test_first_run(self):
        routes = {'/': ROOT / 'index.html', '/demo/track.wav': ROOT / 'demo/track.wav',
                  '/demo/sample.lrc': ROOT / 'demo/sample.lrc'}
        with server(routes) as origin, sync_playwright() as pw:
            browser = launch(pw)
            try:
                page = browser.new_page(viewport={'width': 375, 'height': 800})
                errors = []
                page.on('pageerror', lambda error: errors.append(str(error)))
                page.route('https://**/*', lambda route: route.abort())
                page.goto(origin + '/?demo=0', wait_until='domcontentloaded')
                page.click('[data-tool=export]')
                self.assertTrue(page.is_visible('#exportPick'))
                self.assertTrue(page.is_disabled('#mp4Btn'))
                page.click('#startSample')
                page.wait_for_selector('#player.loaded')
                self.assertFalse(page.is_visible('#welcome'))
                self.assertEqual(page.inner_text('#lyricJump'), 'Play first line')
                page.click('#lyricJump')
                start = page.evaluate("async()=> (await import('./js/audio/audio.js')).audio.currentTime")
                self.assertGreaterEqual(start, 5)
                self.assertLess(start, 7)
                page.click('#shortClip')
                self.assertIn('0:10', page.inner_text('#exportSummary'))
                page.click('#fullSong')
                self.assertFalse(page.is_visible('#recRangeRow'))
                page.click('#shortClip')
                with page.expect_file_chooser() as picker:
                    page.click('#replaceSample')
                picker.value.set_files(ROOT / 'demo/track.wav')
                page.wait_for_selector('#replaceSample', state='hidden')
                self.assertEqual(page.inner_text('#lyricJump'), 'Add lyrics')
                self.assertIn('Full song', page.inner_text('#exportSummary'))
                page.click('#lyricJump')
                self.assertTrue(page.is_visible('#lrcPasteBtn'))
                self.assertFalse(errors, errors)
            finally:
                browser.close()

    def test_recovers_from_an_old_module(self):
        """A module left over from before an update stops the app: it fetches new ones, once."""
        for broken, loads in ((1, 2), (99, 2)):
            with self.subTest(broken=broken), server({'/': ROOT / 'index.html'}) as origin, sync_playwright() as pw:
                browser = launch(pw)
                try:
                    page = browser.new_page()
                    page.route('https://**/*', lambda route: route.abort())
                    asked, opened = [], []
                    page.on('load', lambda: opened.append(1))

                    def old(route):
                        asked.append(1)
                        if len(asked) <= broken:
                            route.fulfill(content_type='text/javascript', body='export const gone=1;')
                        else:
                            route.continue_()
                    page.route('**/js/core/utils.js', old)
                    page.goto(origin + '/?demo=0')
                    if broken == 1:
                        page.wait_for_selector('#startPanel', timeout=15000)
                        page.set_input_files('#fileInput', ROOT / 'demo/track.wav')
                        page.wait_for_selector('#player.loaded')
                    page.wait_for_timeout(2500)
                    self.assertEqual(len(opened), loads, 'opened again once and no more')
                    self.assertEqual(page.evaluate("sessionStorage.getItem('vb.refetched')"),
                                     None if broken == 1 else '1')
                finally:
                    browser.close()

        # An old main.js names files that are gone, which only its <script> element hears of.
        # A picture or a sound that fails to load must not start anything.
        media = b'<body><img src="gone.png"><audio src="gone.wav"></audio><video src="gone.webm"></video>'
        for old_main, loads in ((True, 2), (False, 1)):
            with self.subTest(old_main=old_main), tempfile.TemporaryDirectory() as temp:
                index = ROOT / 'index.html'
                if not old_main:
                    index = Path(temp) / 'index.html'
                    index.write_bytes((ROOT / 'index.html').read_bytes().replace(b'<body>', media, 1))
                with server({'/': index}) as origin, sync_playwright() as pw:
                    browser = launch(pw)
                    try:
                        page = browser.new_page()
                        page.route('https://**/*', lambda route: route.abort())
                        asked, opened = [], []
                        page.on('load', lambda: opened.append(1))

                        def main(route):
                            asked.append(1)
                            if old_main and len(asked) == 1:
                                route.fulfill(content_type='text/javascript', body="import './state.js';")
                            else:
                                route.continue_()
                        page.route('**/js/main.js', main)
                        page.goto(origin + '/?demo=0')
                        page.wait_for_timeout(2500)
                        self.assertEqual(len(opened), loads, 'opened again only for a lost module')
                        page.set_input_files('#fileInput', ROOT / 'demo/track.wav')
                        page.wait_for_selector('#player.loaded')
                    finally:
                        browser.close()

    def test_workspace_controls(self):
        with server({'/': ROOT / 'index.html'}) as origin, sync_playwright() as pw:
            browser = launch(pw)
            try:
                page = browser.new_page()
                errors = []
                page.on('pageerror', lambda error: errors.append(str(error)))
                page.route('https://**/*', lambda route: route.abort())
                page.goto(origin + '/?demo=0', wait_until='domcontentloaded')
                page.set_input_files('#fileInput', ROOT / 'demo/track.wav')
                page.wait_for_selector('#player.loaded')
                page.evaluate("async()=>{(await import('./js/audio/audio.js')).audio.pause()}")
                page.set_input_files('#lrcInput', ROOT / 'demo/track.lrc')
                page.wait_for_selector('#lyricLane button', state='attached')
                self.assertFalse(page.is_visible('#cutTools'))
                page.select_option('#styleFilter', 'art')
                self.assertEqual(page.locator('#lookGrid .lookPick:visible').count(), 4)
                page.get_by_role('button', name='Afterglow', exact=True).click()
                page.click('#timelineToggle')
                page.evaluate("async()=>{(await import('./js/audio/audio.js')).audio.currentTime=6}")
                page.select_option('#nextLook', label='Crystal')
                page.click('#addCut')
                page.click('#zoomIn')
                page.click('[data-tool=edit]')
                page.click('[data-space=quick]')
                self.assertFalse(page.is_visible('#sceneLane'))
                self.assertEqual(page.locator('#trackContent').evaluate('el=>el.style.width'), '100%')
                self.assertIn('Crystal', page.inner_text('#activeLook'))
                page.click('[data-tool=export]')
                other_ways(page)
                page.click('#cleanBtn')
                page.wait_for_selector('body.clean')
                self.assertFalse(page.is_visible('#watchBar'), 'clean screen has no controls')
                page.keyboard.press('Escape')
                page.click('[data-tool=style]')
                page.click('[data-space=studio]')
                self.assertEqual(page.locator('#sceneLane button').count(), 2)
                self.assertTrue(page.is_visible('#lyricLane button'))
                page.click('#undoBtn')
                self.assertIn('Afterglow', page.inner_text('#activeLook'))
                page.click('#redoBtn')
                # One undo restores both the previous manual cut and base,
                # including a custom setting that isn't part of a preset.
                page.evaluate("""() => {
                    const input=document.getElementById('lyrSize');
                    input.value=91;
                    input.dispatchEvent(new Event('input',{bubbles:true}));
                }""")
                def snapshot():
                    return page.evaluate("""async()=>{
                      const {state}=await import('./js/core/state.js');
                      const {sequence}=await import('./js/edit/looks.js');
                      const {lyr}=await import('./js/lyrics/lyrics.js');
                      return {cuts:sequence.cuts,mode:state.mode,theme:state.theme,
                              size:state.lyrSize,animation:state.lyrAnim,director:state.director,
                              lines:lyr.lines};
                    }""")
                manual = snapshot()
                page.click('#smartCreate')
                # The kinetic edit of this short track has two cuts.
                use_idea(page, 1)
                page.wait_for_selector('#smartUndo')
                draft = snapshot()
                self.assertGreater(len(draft['cuts']), 1)
                self.assertEqual(draft['lines'], manual['lines'])
                page.click('#smartUndo')
                self.assertEqual(snapshot(), manual)
                page.click('#redoBtn')
                self.assertEqual(snapshot(), draft)
                page.click('#smartUndo')
                page.reload()
                page.wait_for_selector('[data-space=studio][aria-pressed=true]')
                page.set_input_files('#fileInput', ROOT / 'demo/track.wav')
                page.wait_for_selector('#sceneLane button:nth-child(2)')
                for width in [375, 320, 1024]:
                    page.set_viewport_size({'width': width, 'height': 750})
                    self.assertLessEqual(page.evaluate('document.body.scrollWidth'), width)
                    self.assertTrue(page.is_visible('#cutTools'))
                # A short screen scrolls; Undo stays over the lanes.
                page.set_viewport_size({'width': 844, 'height': 390})
                self.assertTrue(page.evaluate("""()=>{ const app=document.querySelector('#app');
                    app.scrollTop=app.scrollHeight;
                    return ['undoBtn','redoBtn'].every(id=>{const b=document.getElementById(id),
                      r=b.getBoundingClientRect();
                      return b.contains(document.elementFromPoint(r.x+r.width/2,r.y+r.height/2))}) }"""))
                self.assertFalse(errors, errors)
            finally:
                browser.close()

    def test_favorite_styles(self):
        with studio() as page:
            cards = page.locator('#lookGrid .lookPick:visible')
            page.select_option('#styleFilter', 'favorites')
            self.assertEqual(cards.count(), 0)
            self.assertEqual(page.inner_text('#styleEmpty'), 'Star a style to keep it here.')
            page.select_option('#styleFilter', 'all')
            page.get_by_role('button', name='Add Afterglow to favorites').click()
            page.reload()
            page.select_option('#styleFilter', 'favorites')
            self.assertEqual(cards.count(), 1)
            self.assertEqual(cards.inner_text(), 'Afterglow')
            star = page.get_by_role('button', name='Remove Afterglow from favorites')
            self.assertEqual(star.get_attribute('aria-pressed'), 'true')
            star.click()
            self.assertEqual(cards.count(), 0)
            self.assertTrue(page.is_visible('#styleEmpty'))

    def test_own_presets(self):
        with studio() as page:
            load_sample(page, 10)
            own = page.locator('.lookCard.user')
            page.get_by_role('button', name='Crystal', exact=True).click()
            page.click('#saveLook')
            page.keyboard.press('Escape')
            self.assertFalse(page.is_visible('#saveForm'))
            page.click('#saveLook')
            page.fill('#saveName', 'Glass')
            page.keyboard.press('Enter')
            self.assertEqual(own.locator('.lookPick').get_attribute('aria-pressed'), 'true')
            self.assertEqual(page.inner_text('#activeLook'), 'Base · Glass')
            own.locator('.lookMore').click()
            page.click('#lookMenu [data-action=rename]')
            page.fill('.lookRename', 'Night glass')
            page.keyboard.press('Enter')
            self.assertEqual(own.locator('.lookPick').inner_text(), 'Night glass')
            own.locator('.lookMore').click()
            page.click('#lookMenu [data-action=delete]')
            self.assertEqual(own.count(), 0)
            page.click('#styleNotice button:has-text("Undo")')
            self.assertEqual(own.count(), 1)

            page.get_by_role('button', name='Pulse', exact=True).click()
            self.assertEqual(app_state(page)['mode'], 'ring')
            own.locator('.lookPick').click()
            self.assertEqual(app_state(page)['mode'], 'crystal')
            self.assertEqual(page.input_value('#lyrAnim'), 'editorial')

            page.get_by_role('button', name='Pulse', exact=True).click()
            page.click('#timelineToggle')
            page.select_option('#nextLook', label='Night glass')
            page.click('#addCut')
            cut = app_state(page)['cuts'][0]
            self.assertEqual((cut['name'], cut['style']['mode']), ('Night glass', 'crystal'))
            self.assertEqual(page.inner_text('#activeLook'), 'Scene · Night glass')
            self.assertEqual(own.locator('.lookPick').get_attribute('aria-pressed'), 'true')
            page.click('#undoBtn')
            self.assertEqual(app_state(page)['cuts'], [])
            page.click('#redoBtn')
            self.assertEqual(app_state(page)['cuts'], [cut])

            # The scene keeps its copy without the preset, also in a backup.
            own.locator('.lookMore').click()
            page.click('#lookMenu [data-action=delete]')
            page.wait_for_selector('#saveState:has-text("Saved locally")')
            page.reload()
            page.click('#resumeProject')
            page.wait_for_selector('#sceneLane button:nth-child(2)', state='attached')
            self.assertEqual(app_state(page)['cuts'], [cut])
            page.click('#projectsBtn')
            page.wait_for_selector('#projectList article')
            with page.expect_download() as download:
                project_action(page, 'Export .vbproject')
            page.set_input_files('#projectFile', download.value.path())
            page.wait_for_function("document.querySelector('#projectName').value.endsWith('imported')")
            page.wait_for_selector('#sceneLane button:nth-child(2)', state='attached')
            self.assertEqual(app_state(page)['cuts'], [cut])

    def test_project_thumbnails(self):
        with studio() as page:
            load_sample(page, 10)
            thumb = page.locator('#projectList article.current .thumb img')

            def shown():
                page.click('#projectsBtn')
                thumb.wait_for()
                return thumb.evaluate(PICTURE)

            def closed():
                page.click('#closeProjects')
                page.wait_for_selector('#projectsDialog', state='hidden')

            # Made by saving, beside the record and not in the edit.
            for _ in range(60):
                record = page.evaluate(RECORDS)[0]
                if record['thumb']:
                    break
                page.wait_for_timeout(100)
            self.assertGreater(record['thumb'], 500)
            self.assertNotIn('thumb', record['current'])
            first = shown()
            self.assertEqual(first['width'], 270)
            self.assertGreater(first['colours'], 8, 'not blank')
            closed()

            page.get_by_role('button', name='Particle Galaxy', exact=True).click()
            page.click('#projectsBtn')
            was = first['pixels']
            for _ in range(60):
                thumb.wait_for()
                second = thumb.evaluate(PICTURE)
                if second['pixels'] != was:
                    break
                page.wait_for_timeout(100)
            self.assertNotEqual(second['pixels'], was, 'another look, another picture')
            self.assertGreater(second['colours'], 8)
            closed()
            revision = page.evaluate(RECORDS)[0]['rev']

            # A backup carries no thumbnail.
            page.click('#projectsBtn')
            with page.expect_download() as download:
                project_action(page, 'Export .vbproject')
            data = download.value.path().read_bytes()
            manifest = data[12:12 + int.from_bytes(data[4:8], 'little')]
            self.assertNotIn(b'"thumb"', manifest)
            closed()

            # Old records have none: drawn from the stored style, and the open
            # project stays as it was.
            page.evaluate(SEED, ['Old one'])
            before = self.settled(page)
            page.click('#projectsBtn')
            old = page.locator('#projectList article[data-id=seed-0] .thumb img')
            old.wait_for()
            drawn = old.evaluate(PICTURE)
            self.assertGreater(drawn['colours'], 8)
            self.assertNotEqual(drawn['pixels'], second['pixels'])
            page.wait_for_timeout(200)
            records = {r['id']: r for r in page.evaluate(RECORDS)}
            self.assertGreater(records['seed-0']['thumb'], 500)
            self.assertEqual(records['seed-0']['rev'], revision)
            closed()
            self.assert_shows(page, before, 'drawing another project changed the open one')

            page.wait_for_selector('#saveState:has-text("Saved locally")', state='attached')
            page.goto(page.url.split('&project')[0].split('?')[0] + '?demo=0')
            page.wait_for_selector('#resumeProject img')
            self.assertIn('Resume · ', page.inner_text('#resumeProject'))

    def test_project_gallery(self):
        with studio() as page:
            page.click('#projectsBtn')
            page.wait_for_selector('.projectEmpty')
            page.click('#closeProjects')
            load_sample(page, 10)
            page.wait_for_selector('#saveState:has-text("Saved locally")', state='attached')
            page.fill('#projectName', 'Mine')
            page.keyboard.press('Enter')
            cards = page.locator('#projectList article:visible')
            names = lambda: page.locator('#projectList article:visible h3').all_inner_texts()
            card = lambda name: page.locator('#projectList article', has=page.locator(f'h3:text-is("{name}")'))
            stored = lambda: sorted(r['current']['name'] for r in page.evaluate(RECORDS))

            page.click('#projectsBtn')
            self.assertFalse(page.is_visible('#projectFilters'), 'a few need no search')
            page.click('#closeProjects')
            page.evaluate(SEED, ['Zulu', 'Alpha', 'Nočné mesto', 'Delta', 'Echo', 'Bravo'])
            page.click('#projectsBtn')
            page.wait_for_selector('#projectFilters')
            self.assertEqual(names()[:3], ['Mine', 'Zulu', 'Alpha'])
            page.select_option('#projectSort', 'name')
            self.assertEqual(names(), ['Alpha', 'Bravo', 'Delta', 'Echo', 'Mine', 'Nočné mesto', 'Zulu'])
            page.select_option('#projectSort', 'created')
            self.assertEqual(names()[:2], ['Bravo', 'Echo'])
            page.fill('#projectSearch', 'nocne')
            self.assertEqual(names(), ['Nočné mesto'])
            page.fill('#projectSearch', 'nothing like it')
            self.assertEqual(cards.count(), 0)
            self.assertTrue(page.is_visible('#projectNone'))
            page.fill('#projectSearch', '')
            self.assertEqual(cards.count(), 7)

            # The menu from the keyboard, Escape closes it and not the dialog.
            more = card('Alpha').locator('.projectMore')
            more.focus()
            page.keyboard.press('Enter')
            self.assertEqual(page.evaluate('document.activeElement.textContent'), 'Rename')
            page.keyboard.press('ArrowDown')
            self.assertEqual(page.evaluate('document.activeElement.textContent'), 'Duplicate')
            page.keyboard.press('Escape')
            self.assertEqual(more.get_attribute('aria-expanded'), 'false')
            self.assertTrue(page.is_visible('#projectsDialog'))

            project_action(page, 'Rename', card('Alpha'))
            page.fill('.projectRename', 'Gamma')
            page.keyboard.press('Escape')
            self.assertEqual(card('Alpha').count(), 1)
            project_action(page, 'Rename', card('Alpha'))
            page.fill('.projectRename', 'Gamma')
            page.keyboard.press('Enter')
            card('Gamma').wait_for()
            self.assertIn('Gamma', stored())
            self.assertNotIn('Alpha', stored())
            project_action(page, 'Rename', card('Mine'))
            page.fill('.projectRename', 'Mine too')
            page.keyboard.press('Enter')
            card('Mine too').wait_for()
            self.assertEqual(page.input_value('#projectName'), 'Mine too')
            self.assertIn('Mine too', stored())
            card('Mine too').locator('.projectMore').click()
            self.assertTrue(card('Mine too').get_by_role('menuitem', name='Delete').is_disabled())
            page.keyboard.press('Escape')

            # A change made elsewhere wins over a stale card.
            page.evaluate("""async()=>{
              const db=await new Promise(r=>{const q=indexedDB.open('vb.studio.projects');q.onsuccess=()=>r(q.result)});
              const tx=db.transaction('projects','readwrite'), store=tx.objectStore('projects');
              store.get('seed-0').onsuccess=e=>store.put({...e.target.result,rev:e.target.result.rev+1});
              await new Promise(r=>tx.oncomplete=r); db.close();
            }""")
            project_action(page, 'Rename', card('Zulu'))
            page.fill('.projectRename', 'Stale')
            page.keyboard.press('Enter')
            page.wait_for_selector('#libraryStatus:has-text("Project changed")')
            self.assertNotIn('Stale', stored())
            page.click('#closeProjects')
            page.click('#projectsBtn')

            project_action(page, 'Delete', card('Delta'))
            self.assertEqual(page.evaluate('document.activeElement.textContent'), 'Cancel')
            page.click('.projectConfirm button:has-text("Cancel")')
            self.assertEqual(page.locator('.projectConfirm').count(), 0)
            project_action(page, 'Delete', card('Delta'))
            page.keyboard.press('Escape')
            self.assertEqual(page.locator('.projectConfirm').count(), 0)
            self.assertTrue(page.is_visible('#projectsDialog'))
            self.assertIn('Delta', stored())
            project_action(page, 'Delete', card('Delta'))
            page.click('.projectConfirm button:has-text("Delete")')
            page.wait_for_function("document.querySelectorAll('#projectList article').length===6")
            self.assertNotIn('Delta', stored())
            self.assertFalse(page.is_visible('#projectFilters'))

            project_action(page, 'History', card('Echo'))
            self.assertEqual(page.locator('.versions li').count(), 1)
            page.keyboard.press('Escape')
            self.assertEqual(cards.count(), 6)
            project_action(page, 'History', card('Echo'))
            page.click('#historyBack')
            self.assertEqual(cards.count(), 6)
            for width in (1024, 375, 320):
                page.set_viewport_size({'width': width, 'height': 700})
                self.assertLessEqual(page.evaluate('document.body.scrollWidth'), width)
                self.assertTrue(page.evaluate(
                    "(d=>d.scrollWidth<=d.clientWidth)(document.querySelector('#projectsDialog'))"), width)

    def test_full_screen(self):
        with studio() as page:
            state = lambda: page.evaluate("async()=>{const {audio}=await import('./js/audio/audio.js'); return [audio.currentTime,audio.paused]}")
            left = lambda: page.wait_for_function(
                "!document.body.classList.contains('watch') && !document.fullscreenElement")
            entered = lambda: page.wait_for_function(
                "document.body.classList.contains('watch') && !!document.fullscreenElement")

            # Without a song: the picture and the way out.
            page.keyboard.press('f')
            entered()
            self.assertTrue(page.is_visible('#watchExit'))
            self.assertFalse(page.is_visible('#watchControls'))
            page.keyboard.press('Space')
            page.keyboard.press('f')
            left()

            load_sample(page, 10)
            page.click('#fullscreenBtn')
            entered()
            self.assertTrue(page.is_visible('#watchControls'))
            self.assertTrue(page.evaluate("document.querySelector('#console').inert"))
            box = page.locator('#phone').bounding_box()
            height = page.evaluate('innerHeight')
            self.assertAlmostEqual(box['height'], height, delta=1)
            self.assertAlmostEqual(box['width'], height * 9 / 16, delta=1)
            self.assertEqual(page.locator('#watchBar canvas').count(), 0)
            page.wait_for_selector('#watchMarks i', state='attached')
            page.keyboard.press('ArrowRight')
            self.assertAlmostEqual(state()[0], 15, delta=.3)
            page.keyboard.press('ArrowLeft')
            page.keyboard.press('ArrowLeft')
            self.assertAlmostEqual(state()[0], 5, delta=.3)
            page.keyboard.press('Space')
            page.wait_for_function("document.querySelector('#watchPlay').getAttribute('aria-label')==='Pause'")
            page.keyboard.press('Space')
            self.assertTrue(state()[1])
            page.fill('#watchSeek', '50000')
            self.assertAlmostEqual(state()[0], page.evaluate(
                "async()=>(await import('./js/audio/audio.js')).audio.duration/2"), delta=.3)
            page.click('#watchPlay')
            self.assertFalse(state()[1])
            page.click('#watchPlay')

            # Controls fade when left alone and come back.
            page.mouse.move(100, 100)
            page.wait_for_selector('#stage.idle', timeout=8000)
            page.wait_for_function("getComputedStyle(document.querySelector('#watchControls')).opacity==='0'")
            page.mouse.move(120, 120)
            page.wait_for_selector('#stage:not(.idle)')

            page.click('#watchExit')
            left()
            # The page can take focus only once the browser has put its window back.
            page.wait_for_function("document.activeElement.id==='fullscreenBtn'", timeout=5000)
            self.assertFalse(page.evaluate("document.querySelector('#console').inert"))
            self.assertFalse(page.is_visible('#watchBar'))

            # F, Escape, the browser's own exit and a dialog all lead out.
            for leave in (lambda: page.keyboard.press('f'), lambda: page.keyboard.press('Escape'),
                          lambda: page.evaluate('document.exitFullscreen()'),
                          lambda: page.evaluate("document.querySelector('#compareDialog').showModal()")):
                page.keyboard.press('f')
                entered()
                leave()
                left()
            page.evaluate("document.querySelector('#compareDialog').close()")

            # Left before any event could tell it was full, the request being
            # answered before the way out or only after it.
            page.evaluate("""()=>{
              window.late=e=>{ if(document.fullscreenElement) e.stopImmediatePropagation(); };
              addEventListener('fullscreenchange',late,true);
            }""")
            for request in ("p.then(()=>{document.exitFullscreen()}); return p",
                            "return p.then(()=>document.exitFullscreen())"):
                page.evaluate(f"""()=>{{ document.querySelector('#stage').requestFullscreen=function(o){{
                    window.asked=true;
                    const p=Element.prototype.requestFullscreen.call(this,o); {request}; }} }}""")
                page.keyboard.press('f')
                page.wait_for_function('window.asked')
                left()
                page.evaluate("()=>{ window.asked=false; delete document.querySelector('#stage').requestFullscreen; }")
            page.evaluate("removeEventListener('fullscreenchange',late,true)")

            # Refused, unanswered, then not there at all: the page does it, scroll kept.
            page.set_viewport_size({'width': 375, 'height': 560})
            page.click('[data-tool=export]')
            for api in ("()=>Promise.reject(new TypeError('no'))", '()=>{}', 'undefined'):
                page.evaluate(f"""()=>{{ document.querySelector('#stage').requestFullscreen={api};
                    document.querySelector('#stage').webkitRequestFullscreen=undefined; }}""")
                scrolled = page.evaluate("""()=>{const a=document.querySelector('#app');
                    a.scrollTop=40; return a.scrollTop}""")
                page.keyboard.press('f')
                page.wait_for_selector('body.watch')
                self.assertEqual(watching(page), (True, False))
                box = page.locator('#phone').bounding_box()
                self.assertAlmostEqual(box['width'], 315, delta=1)
                self.assertLessEqual(page.evaluate('document.body.scrollWidth'), 375)
                page.keyboard.press('Escape')
                left()
                self.assertEqual(page.evaluate("document.querySelector('#app').scrollTop"), scrolled)

            # Clean screen is its own thing, with nothing over the picture.
            page.keyboard.press('c')
            page.wait_for_selector('body.clean')
            self.assertFalse(page.is_visible('#watchBar'))
            page.keyboard.press('f')
            page.wait_for_selector('body.watch:not(.clean)')

    def test_slider_reset(self):
        with studio() as page:
            load_sample(page, 10)
            page.click('[data-space=studio]')
            page.click('[data-tool=edit]')
            page.evaluate("document.querySelectorAll('#console details').forEach(d=>{d.open=true})")
            slider = page.locator('#sens')
            fill = lambda: slider.evaluate("el=>el.style.getPropertyValue('--to')")
            slider.scroll_into_view_if_needed()
            self.assertEqual(fill(), '60%')
            self.assertIn('Double-click to reset to 60%', slider.get_attribute('title'))
            page.fill('#sens', '20')
            self.assertEqual(fill(), '20%')

            def reset_and_undo(reset):
                page.wait_for_timeout(700)
                reset()
                self.assertEqual((page.input_value('#sens'), page.inner_text('#sensVal'), fill()), ('60', '60%', '60%'))
                page.click('#undoBtn')
                self.assertEqual((page.input_value('#sens'), fill()), ('20', '20%'), 'one step back')
                slider.scroll_into_view_if_needed()

            box = slider.bounding_box()
            reset_and_undo(lambda: page.mouse.dblclick(box['x'] + box['width'] * .8, box['y'] + box['height'] / 2))
            reset_and_undo(lambda: page.dblclick('#sensVal'))
            reset_and_undo(lambda: slider.press('Delete'))

    def test_preview_tiles(self):
        with studio() as page:
            load_sample(page, 10)
            page.click('[data-tool=lyrics]')
            tiles = page.locator('#sec-lyrics [role=radio]')
            tile = lambda name: page.locator(f'#sec-lyrics [role=radio][data-value={name}]')
            self.assertEqual(tiles.count(), 16)
            tile('roll').click()
            self.assertEqual(app_state(page)['anim'], 'roll')
            self.assertEqual(page.input_value('#lyrAnim'), 'roll')
            page.select_option('#lyrAnim', 'stamp')
            self.assertEqual(tile('stamp').get_attribute('aria-checked'), 'true')
            self.assertEqual(tile('roll').get_attribute('aria-checked'), 'false')
            tile('stamp').focus()
            page.keyboard.press('ArrowRight')
            self.assertEqual(page.input_value('#lyrAnim'), 'mirror')

            moving = page.locator('[data-animating]')
            tile('poster').hover()
            page.wait_for_selector('[data-value=poster][data-animating]')
            pixels = lambda: tile('poster').locator('canvas').evaluate('c=>c.toDataURL()')
            first = pixels()
            page.wait_for_timeout(300)
            self.assertNotEqual(pixels(), first)
            tile('phrase').hover()
            page.wait_for_selector('[data-value=phrase][data-animating]')
            self.assertEqual(moving.count(), 1)
            page.mouse.move(900, 100)
            self.assertEqual(moving.count(), 0)
            tile('phrase').hover()
            page.wait_for_selector('[data-value=phrase][data-animating]')
            page.evaluate("document.querySelector('#projectsDialog').showModal()")
            page.wait_for_function("!document.querySelector('[data-animating]')")
            page.keyboard.press('Escape')

            page.click('[data-tool=style]')
            page.click('#timelineToggle')
            page.select_option('#nextLook', label='Crystal')
            page.click('#addCut')
            move = lambda name: page.locator(f'[aria-label="Transition"] [data-value={name}]')
            self.assertEqual(move('auto').get_attribute('aria-checked'), 'true')
            page.wait_for_function("""document.querySelector('[aria-label="Transition"] [data-value=auto]')
                .innerText.includes('Auto · ')""")
            move('split').click()
            self.assertEqual(app_state(page)['cuts'][0]['transition'], 'split')
            self.assertEqual(page.input_value('#transition'), 'split')
            page.click('#undoBtn')
            self.assertEqual(move('auto').get_attribute('aria-checked'), 'true')

    def test_compare_styles(self):
        with studio() as page:
            stage = lambda: page.locator('#cv').evaluate('c=>c.toDataURL()')

            def stage_moves():
                before = stage()
                page.wait_for_timeout(300)
                return stage() != before

            self.assertTrue(stage_moves())
            for leave in (lambda: page.click('#closeCompare'), lambda: page.keyboard.press('Escape')):
                page.click('#compareBtn')
                self.assertTrue(page.is_visible('#compareDialog'))
                self.assertFalse(stage_moves(), 'the stage loop rests while comparing')
                leave()
                page.wait_for_selector('#compareDialog', state='hidden')
                self.assertTrue(stage_moves(), 'the stage loop runs again')

            load_sample(page, 10)
            page.click('#compareBtn')
            self.assertEqual(page.input_value('#compareA'), 'current')
            page.select_option('#compareB', 'builtin:Pulse')
            page.click('#compareSwap')
            self.assertEqual(page.input_value('#compareA'), 'builtin:Pulse')
            page.click('#compareSwap')
            page.keyboard.press('Escape')
            page.click('#compareBtn')
            page.keyboard.press('Space')
            page.wait_for_function("document.querySelector('#comparePlay').textContent==='Pause'")
            page.keyboard.press('Escape')
            page.wait_for_selector('#compareDialog', state='hidden')
            page.click('#compareBtn')
            page.select_option('#compareB', 'builtin:Pulse')
            page.click('#useB')
            page.wait_for_selector('#compareDialog', state='hidden')
            self.assertEqual(app_state(page)['mode'], 'ring')
            self.assertEqual(page.inner_text('#activeLook'), 'Base · Pulse')

    def test_best_part(self):
        with studio() as page:
            page.click('[data-tool=export]')
            self.assertEqual(page.locator('#bestSeg button:disabled').count(), 3, 'no song yet')
            load_sample(page, 0)
            page.click('[data-tool=export]')
            duration = page.evaluate("async()=>(await import('./js/audio/audio.js')).audio.duration")
            enabled = [n for n in (15, 30, 60) if n < duration]
            self.assertEqual(enabled[:2], [15, 30])
            for n in (15, 30, 60):
                self.assertEqual(page.is_disabled(f'[data-best="{n}"]'), n >= duration, n)

            read = lambda: page.evaluate("""async()=>{
              const {state}=await import('./js/core/state.js'), {audio}=await import('./js/audio/audio.js');
              return {range:state.recRange,from:state.recFrom,to:state.recTo,at:audio.currentTime};
            }""")
            pressed = lambda: [page.get_attribute(f'[data-best="{n}"]', 'aria-pressed') for n in (15, 30, 60)]

            def pick(n):
                page.click(f'[data-best="{n}"]')
                page.wait_for_function("document.querySelector('#recStatus').textContent.startsWith('Best part:')")
                return read()

            found = pick(15)
            self.assertTrue(found['range'])
            self.assertGreaterEqual(found['from'], 0)
            self.assertLessEqual(found['to'], duration)
            self.assertLessEqual(found['to'] - found['from'], 15 + 1e-6)
            self.assertGreaterEqual(found['to'] - found['from'], 12 - 1e-6)
            page.wait_for_function("f=>import('./js/audio/audio.js').then(m=>Math.abs(m.audio.currentTime-f)<.05)",
                                   arg=found['from'])
            clock = lambda t: f'{int(t) // 60}:{int(t) % 60:02d}'
            self.assertEqual(page.input_value('#recFrom'), clock(found['from']))
            self.assertEqual(page.input_value('#recTo'), clock(found['to']))
            self.assertEqual(page.get_attribute('#fullSong', 'aria-pressed'), 'false')
            self.assertTrue(page.is_visible('#recRangeRow'))
            self.assertIn('Clip · 0:1', page.inner_text('#exportSummary'))
            self.assertEqual(pressed(), ['true', 'false', 'false'])
            self.assertEqual(pick(15), found | {'at': read()['at']}, 'the same choice again')

            for clear in ('#fullSong', '#shortClip'):
                pick(30)
                self.assertEqual(pressed(), ['false', 'true', 'false'])
                page.click(clear)
                self.assertEqual(pressed(), ['false', 'false', 'false'], clear)
            pick(30)
            page.fill('#recFrom', '0:01')
            page.press('#recFrom', 'Enter')
            self.assertEqual(pressed(), ['false', 'false', 'false'], 'typed by hand')

            # The range is saved with the project, as after the 10s clip.
            found = pick(15)
            page.wait_for_function("document.querySelector('#saveState').textContent==='Saved locally'")
            page.wait_for_timeout(600)
            saved = page.evaluate(RECORDS)[0]['current']['options']
            self.assertEqual((saved['recRange'], saved['recFrom'], saved['recTo']), (True, found['from'], found['to']))

            # A range chosen meanwhile, or another song, drops the answer. A
            # slow analysis leaves time to do either.
            slow = """()=>{
              const decode=BaseAudioContext.prototype.decodeAudioData;
              BaseAudioContext.prototype.decodeAudioData=async function(...args){
                await new Promise(r=>setTimeout(r,1500)); return decode.apply(this,args); };
            }"""
            page.click('#fullSong')
            page.evaluate(slow)

            def other_song():
                page.set_input_files('#fileInput', ROOT / 'demo/track.wav')
                page.wait_for_selector('[data-best="15"]:enabled')

            other_song()
            page.click('[data-best="15"]')
            self.assertEqual(page.inner_text('#recStatus'), 'Finding the best part…')
            self.assertEqual(page.get_attribute('#bestSeg', 'aria-busy'), 'true')
            page.click('[data-best="30"]')
            self.assertIn('busy', page.get_attribute('[data-best="15"]', 'class'))
            self.assertNotIn('busy', page.get_attribute('[data-best="30"]', 'class') or '', 'repeat clicks are ignored')
            other_song()
            self.assertEqual(page.get_attribute('#bestSeg', 'aria-busy'), 'false')
            page.wait_for_timeout(2500)
            self.assertFalse(read()['range'])
            self.assertNotIn('Best part', page.inner_text('#recStatus'))

            page.set_input_files('#fileInput', {'name': 'broken.mp3', 'mimeType': 'audio/mpeg', 'buffer': b'x' * 64})
            page.wait_for_timeout(500)
            self.assertEqual(page.locator('#bestSeg button:disabled').count(), 3, 'not playable')

            page.evaluate("()=>{BaseAudioContext.prototype.decodeAudioData=()=>Promise.reject(Error('busy'))}")
            other_song()
            page.click('[data-best="15"]')
            page.wait_for_selector('#recStatus.warn')
            self.assertIn('analyse', page.inner_text('#recStatus'))
            self.assertEqual(page.get_attribute('#bestSeg', 'aria-busy'), 'false')
            self.assertFalse(read()['range'])

    def test_best_part_dropped_by_export(self):
        with studio() as page:
            load_sample(page, 5)
            page.click('[data-tool=export]')
            page.wait_for_selector('[data-best="15"]:enabled')
            # Holds the analysis back, but not the decoding an MP4 needs itself.
            page.evaluate("""()=>{
              const decode=BaseAudioContext.prototype.decodeAudioData;
              OfflineAudioContext.prototype.decodeAudioData=async function(...args){
                window.held=true;
                await new Promise(r=>{window.release=r;});
                return decode.apply(this,args);
              };
            }""")
            read = lambda: page.evaluate("""async()=>{
              const {state}=await import('./js/core/state.js'), {audio}=await import('./js/audio/audio.js');
              return [state.recRange,state.recFrom,state.recTo,audio.currentTime,
                      document.querySelector('#recStatus').textContent];
            }""")
            pressed = lambda: [page.get_attribute(f'[data-best="{n}"]', 'aria-pressed') for n in (15, 30, 60)]

            def record():
                other_ways(page)
                page.click('#recBtn')
                page.wait_for_selector('#recBtn.recording')
                yield
                page.wait_for_timeout(1000)     # a take stopped before its first frame saves nothing
                with page.expect_download():
                    page.click('#recBtn')
                page.wait_for_function("document.querySelector('#recStatus').textContent.startsWith('Saved')")

            def export():
                page.click('#mp4Btn')
                page.wait_for_selector('#exportDialog[open]')
                yield
                page.click('#exportDialog button')
                page.wait_for_selector('#exportDialog', state='hidden')
                self.assertEqual(page.inner_text('#recStatus'), 'Export cancelled')

            def song():
                page.evaluate('()=>{window.held=false}')
                page.set_input_files('#fileInput', ROOT / 'demo/track.wav')
                page.wait_for_selector('[data-best="15"]:enabled')

            for take in (record, export):
                with self.subTest(take.__name__):
                    song()
                    page.click('[data-best="15"]')
                    page.wait_for_function('window.held')
                    self.assertEqual(page.get_attribute('#bestSeg', 'aria-busy'), 'true')
                    for _ in take():
                        during = page.get_attribute('#bestSeg', 'aria-busy'), page.locator('#bestSeg .busy').count()
                    before = read()
                    self.assertFalse(before[0])
                    page.evaluate('()=>release()')
                    page.wait_for_timeout(2500)
                    self.assertEqual(read(), before, 'the late answer is dropped')
                    self.assertEqual(pressed(), ['false'] * 3)
                    self.assertEqual(during, ('false', 0), 'no longer looking')

            # The analysis is ready by now, and exporting a finished pick keeps it.
            page.click('[data-best="15"]')
            page.wait_for_function("document.querySelector('#recStatus').textContent.startsWith('Best part:')")
            picked = read()[:3]
            self.assertTrue(picked[0])
            for take in (record, export):
                for _ in take():
                    pass
                self.assertEqual(pressed(), ['true', 'false', 'false'], take.__name__)
                self.assertEqual(read()[:3], picked)

    def test_safe_zones(self):
        with studio() as page:
            zone = lambda: page.evaluate("async()=>(await import('./js/core/state.js')).state.safeZone")
            load_sample(page, 10)
            page.click('[data-tool=export]')
            self.assertEqual(zone(), 'off')
            self.assertFalse(page.is_visible('#safeZone'))
            pixels = lambda: page.evaluate("""()=>{const c=document.querySelector('#cv');
              return [c.width,c.height,c.toDataURL()]}""")
            page.evaluate("""async()=>{const {state}=await import('./js/core/state.js');
              Object.assign(state,{mode:'type',visualiser:false,particles:false,shake:false,flash:false,fxGrain:0,fxTrails:0})}""")
            page.wait_for_timeout(3500)          # a paused picture comes to rest
            still = pixels()

            # The clear area in video pixels, as the screen shows it.
            shown = lambda: page.evaluate("""()=>{
              const c=document.querySelector('#cv').getBoundingClientRect();
              const r=document.querySelector('#safeZone .safeLine:not(.under)').getBoundingClientRect();
              return [(r.left-c.left)/c.width*1080,(r.top-c.top)/c.height*1920,
                      (c.right-r.right)/c.width*1080,(c.bottom-r.bottom)/c.height*1920].map(Math.round);
            }""")
            for name, margins in {'tiktok': (120, 240, 120, 660), 'reels': (65, 269, 65, 672),
                                  'shorts': (48, 288, 192, 672)}.items():
                page.click(f'[data-zone={name}]')
                self.assertEqual(zone(), name)
                self.assertTrue(page.is_visible('#safeZone'))
                self.assertEqual(page.get_attribute(f'[data-zone={name}]', 'aria-pressed'), 'true')
                self.assertEqual(page.locator('#safeSeg [aria-pressed=true]').count(), 1)
                for found, wanted in zip(shown(), margins):
                    self.assertAlmostEqual(found, wanted, delta=4, msg=name)
                self.assertIn(name, page.inner_text('#safeName').lower())
                self.assertEqual(pixels(), still, 'never on the canvas')
            page.click('[data-zone=tiktok]')
            # The button column is shaded: left of x=900 is clear, right of it isn't.
            inside = lambda x, y: page.evaluate("""([x,y])=>document.querySelector('#safeZone .safeLine')
                .isPointInFill(new DOMPoint(x,y))""", [x, y])
            self.assertEqual([inside(940, 700), inside(940, 1000), inside(880, 1000)], [True, False, True])
            self.assertEqual(page.evaluate("""(()=>{const r=document.querySelector('#cv').getBoundingClientRect();
                return document.elementFromPoint(r.x+r.width/2,r.y+r.height*.1).id})()"""), 'cv', 'clicks pass through')
            self.assertEqual(names(page), (None, None), 'not an edit')

            other_ways(page)
            page.click('#cleanBtn')
            self.assertFalse(page.is_visible('#safeZone'))
            self.assertFalse(page.is_visible('#safeName'))
            page.keyboard.press('Escape')
            self.assertTrue(page.is_visible('#safeZone'))
            page.click('#fullscreenBtn')
            self.assertFalse(page.is_visible('#safeZone'))
            self.assertFalse(page.is_visible('#safeName'))
            page.keyboard.press('Escape')
            page.wait_for_selector('#safeZone')

            page.wait_for_function("JSON.parse(localStorage.getItem('vb.prefs.v1')||'{}').safeZone==='tiktok'")
            page.reload()
            page.wait_for_selector('body.starting')
            self.assertEqual(zone(), 'tiktok')
            self.assertEqual(page.get_attribute('[data-zone=tiktok]', 'aria-pressed'), 'true')
            self.assertFalse(page.is_visible('#safeZone'), 'not on the start screen')
            self.assertFalse(page.is_visible('#safeName'))
            load_sample(page, 10)
            self.assertTrue(page.is_visible('#safeZone'))

    def test_format(self):
        with studio() as page:
            read = lambda: tuple(page.evaluate("""async()=>{
              const {state}=await import('./js/core/state.js'), F=await import('./js/core/format.js');
              const c=document.querySelector('#cv');
              return [state.format,c.width,c.height,F.W,document.documentElement.dataset.frame??'vertical']}"""))
            vertical, wide = ('vertical', 1080, 1920, 1080, 'vertical'), ('wide', 1920, 1080, 1920, 'wide')

            def fits(message):
                box = page.evaluate("""()=>{const r=e=>document.querySelector(e).getBoundingClientRect();
                  const c=r('#cv'), s=r('#stage');
                  return {ratio:c.width/c.height, width:c.width/s.width, height:c.height/s.height,
                    inside:c.left>=s.left-1 && c.right<=s.right+1 && c.top>=s.top-1 && c.bottom<=s.bottom+1,
                    overflow:document.documentElement.scrollWidth>innerWidth}}""")
                self.assertAlmostEqual(box['ratio'], 16 / 9, delta=.03, msg=message)
                self.assertTrue(box['inside'], (message, box))
                self.assertFalse(box['overflow'], message)
                return max(box['width'], box['height'])

            page.click('[data-tool=export]')
            page.click('[data-format=wide]')
            self.assertEqual(read(), wide)
            self.assertIn('16:9', page.inner_text('#startPanel .startFormat'))
            fits('start screen')
            page.click('[data-format=vertical]')
            load_sample(page, 10)
            page.click('[data-zone=reels]')
            self.assertEqual(read(), vertical)
            self.assertIn('1080 × 1920', page.inner_text('#exportSummary'))
            self.assertEqual(names(page), (None, None))

            # One step, paused: the held picture is drawn again in its new shape.
            page.wait_for_timeout(3500)
            page.click('[data-format=wide]')
            self.assertEqual(read(), wide)
            self.assertEqual(names(page), ('Format', None))
            page.wait_for_function("""()=>{const c=document.querySelector('#cv');
              const d=c.getContext('2d').getImageData(0,0,1920,1080).data, seen=new Set();
              for(let i=0;i<d.length;i+=4004) seen.add(d[i]>>3); return seen.size>5}""")
            self.assertIn('1920 × 1080', page.inner_text('#exportSummary'))
            self.assertEqual(page.get_attribute('[data-format=wide]', 'aria-pressed'), 'true')
            self.assertEqual(page.get_attribute('[data-format=vertical]', 'aria-pressed'), 'false')
            self.assertFalse(page.is_visible('#safeZone'))
            self.assertTrue(page.is_disabled('[data-zone=reels]'))
            self.assertIn('vertical', page.inner_text('#safeHint'))
            page.click('#undoBtn')
            self.assertEqual(read(), vertical)
            self.assertTrue(page.is_visible('#safeZone'), 'the choice was kept')
            self.assertTrue(page.is_enabled('[data-zone=reels]'))
            page.click('#redoBtn')
            self.assertEqual(read(), wide)

            # Playing, with trails: nothing of the other format is left behind.
            page.evaluate("async()=>{(await import('./js/core/state.js')).state.fxTrails=80}")
            page.click('#playBtn')
            for name, shape in (('vertical', vertical), ('wide', wide)):
                page.click(f'[data-format={name}]')
                page.wait_for_timeout(150)
                self.assertEqual(read(), shape)
            page.click('#playBtn')

            self.assertGreater(fits('quick'), .9)
            page.click('[data-space=studio]')
            self.assertGreater(fits('studio with the timeline'), .9)
            page.click('#timelineToggle')
            self.assertGreater(fits('studio'), .9)
            other_ways(page)
            page.click('#cleanBtn')
            self.assertGreater(fits('clean screen'), .99)
            page.keyboard.press('Escape')
            page.click('#fullscreenBtn')
            self.assertGreater(fits('full screen player'), .99)
            page.keyboard.press('Escape')
            page.wait_for_function("!document.body.classList.contains('watch')")
            page.set_viewport_size({'width': 375, 'height': 760})
            self.assertGreater(fits('phone'), .9)
            page.set_viewport_size({'width': 1280, 'height': 900})

            shape = lambda selector: page.evaluate("""s=>{const c=document.querySelector(s), r=c.getBoundingClientRect();
              return [c.width/c.height,r.width/r.height]}""", selector)
            page.click('button[data-tool=style]')
            page.click('#compareBtn')
            for ratio in shape('#canvasA'):
                self.assertAlmostEqual(ratio, 16 / 9, delta=.03)
            page.click('#closeCompare')
            page.click('#smartCreate')
            page.wait_for_selector('#ideasDialog[open]')
            for ratio in shape('.idea canvas'):
                self.assertAlmostEqual(ratio, 16 / 9, delta=.03)
            use_idea(page)
            self.assertEqual(read(), wide, 'a style brings no format')

            # Recording holds on to it.
            page.click('[data-tool=export]')
            other_ways(page)
            page.click('#recBtn')
            page.wait_for_selector('#recBtn.recording')
            page.wait_for_selector('[data-format=vertical]:disabled')
            page.evaluate("document.querySelector('[data-format=vertical]').click()")
            self.assertEqual(read(), wide)
            page.wait_for_timeout(700)
            with page.expect_download() as download:
                page.click('#recBtn')
            size = page.evaluate("""async bytes=>{const v=document.createElement('video');
              v.src=URL.createObjectURL(new Blob([new Uint8Array(bytes)]));
              await new Promise((r,j)=>{v.onloadedmetadata=r;v.onerror=()=>j(Error('unreadable'))});
              return [v.videoWidth,v.videoHeight]}""", list(download.value.path().read_bytes()))
            self.assertEqual(size, [1920, 1080])
            page.wait_for_selector('[data-format=vertical]:enabled')

            # And so does an MP4, whose header says it at offset 24 of the sample entry.
            page.evaluate("""async()=>{const {state}=await import('./js/core/state.js');
              Object.assign(state,{recRange:true,recFrom:2,recTo:2.3})}""")

            def export(fps):
                page.click(f'[data-fps="{fps}"]')
                with page.expect_download(timeout=90000) as download:
                    page.click('#mp4Btn')
                    page.wait_for_selector('#exportDialog[open]')
                    page.evaluate("document.querySelector('[data-format=vertical]').click()")
                data = download.value.path().read_bytes()
                at = data.index(b'avc1', data.index(b'stsd')) + 28
                page.wait_for_selector('#exportDialog', state='hidden')
                return [int.from_bytes(data[at + i:at + i + 2], 'big') for i in (0, 2)]

            for fps in (30, 60):
                self.assertEqual(export(fps), [1920, 1080], fps)
                self.assertEqual(read(), wide)

            # Lent for one file, as an export of several formats would.
            lent = page.evaluate("""async()=>{
              const {withFormat}=await import('./js/render/render.js'), {makeMP4}=await import('./js/export/mp4.js');
              const {undo}=await import('./js/edit/history.js'), {state}=await import('./js/core/state.js');
              const title=document.querySelector('#undoBtn').title;
              const file=await withFormat('vertical',()=>
                makeMP4({from:2,to:2.2},30,new AbortController().signal,()=>{}));
              const v=document.createElement('video'); v.src=URL.createObjectURL(file);
              await new Promise(r=>{v.onloadedmetadata=r});
              return [v.videoWidth,v.videoHeight,state.format,title===document.querySelector('#undoBtn').title];
            }""")
            self.assertEqual(lent, [1080, 1920, 'wide', True])
            self.assertEqual(read(), wide)

    def test_format_in_projects(self):
        with studio() as page:
            stage = lambda: page.evaluate("""async()=>[(await import('./js/core/state.js')).state.format,
                document.querySelector('#cv').width]""")
            load_sample(page, 10)
            page.click('[data-tool=export]')
            page.click('[data-format=wide]')
            page.wait_for_function(f"async()=>(await ({RECORDS})())[0]?.current.prefs.format==='wide'")
            page.click('#projectsBtn')
            page.click('#saveVersion')
            wait_for_versions(page)
            thumb = page.locator('#projectList article.current .thumb.wide img')
            for _ in range(60):
                thumb.wait_for()
                shape = thumb.evaluate('async i=>{await i.decode(); return [i.naturalWidth,i.naturalHeight]}')
                if shape == [480, 270]:
                    break
                page.wait_for_timeout(100)
            self.assertEqual(shape, [480, 270])
            with page.expect_download() as download:
                project_action(page, 'Export .vbproject')
            data = download.value.path().read_bytes()

            # One saved before there was a choice, while the last one here is wide.
            page.evaluate(SEED, ['Old one'])
            page.evaluate("""async()=>{
              const db=await new Promise(r=>{const q=indexedDB.open('vb.studio.projects');q.onsuccess=()=>r(q.result)});
              const store=db.transaction('projects','readwrite').objectStore('projects');
              const doc=await new Promise(r=>{const q=store.get('seed-0');q.onsuccess=()=>r(q.result)});
              // Such work carries no version mark either.
              for(const old of [doc.current,...doc.history]){ delete old.schema; delete old.prefs.format; }
              await new Promise(r=>{store.put(doc).onsuccess=r});
              db.close();
            }""")
            page.click('#closeProjects')
            page.click('#projectsBtn')
            old = page.locator('#projectList article[data-id=seed-0]')
            image = old.locator('.thumb:not(.wide) img')
            image.wait_for()
            self.assertEqual(image.evaluate('async i=>{await i.decode(); return [i.naturalWidth,i.naturalHeight]}'), [270, 480])
            old.locator('.projectOpen').click()
            page.wait_for_url('**project=seed-0**')
            page.wait_for_selector('#player.loaded')
            self.assertEqual(stage(), ['vertical', 1080])
            page.click('#projectsBtn')
            with page.expect_download() as download:
                project_action(page, 'Export .vbproject', page.locator('#projectList article.current'))
            before = download.value.path().read_bytes()

            def bring(payload):
                page.set_input_files('#projectFile', {'name': 'b.vbproject',
                                     'mimeType': 'application/octet-stream', 'buffer': payload})

            def without_format(payload):
                """The same backup as an earlier version of the app wrote it."""
                length = int.from_bytes(payload[4:8], 'little')
                manifest = json.loads(payload[12:12 + length])
                for entry in [manifest['current'], *manifest['history']]:
                    entry['prefs'].pop('format', None)
                    entry.pop('schema', None)
                return repack(payload, length, manifest)

            def repack(payload, length, manifest):
                text = json.dumps(manifest).encode()
                return (payload[:4] + len(text).to_bytes(4, 'little') +
                        zlib.crc32(text).to_bytes(4, 'little') + text + payload[12 + length:])

            here = page.url
            bring(data)
            page.wait_for_function('was=>location.href!==was', arg=here)
            page.wait_for_selector('#player.loaded')
            self.assertEqual(stage(), ['wide', 1920], 'from a backup')
            page.wait_for_timeout(500)            # the settings remember wide by now
            page.click('#projectsBtn')
            here = page.url
            bring(without_format(before))
            page.wait_for_function('was=>location.href!==was', arg=here)
            page.wait_for_selector('#player.loaded')
            self.assertEqual(stage(), ['vertical', 1080], 'an old backup')
            page.click('#projectsBtn')
            length = int.from_bytes(data[4:8], 'little')
            broken = json.loads(data[12:12 + length])
            broken['current']['prefs']['format'] = 'square'
            bring(repack(data, length, broken))
            page.wait_for_selector('#libraryStatus:has-text("format")')

            # A new song keeps the format last used, like the rest of the look.
            page.click('#closeProjects')
            page.click('[data-tool=export]')
            page.click('[data-format=wide]')
            page.wait_for_function("JSON.parse(localStorage.getItem('vb.prefs.v1')||'{}').format==='wide'")
            page.goto(page.url.split('?')[0] + '?demo=0')
            page.wait_for_selector('body.starting')
            self.assertEqual(stage(), ['wide', 1920])
            page.wait_for_selector('#resumeProject img')
            self.assertTrue(page.evaluate("""async()=>{const i=document.querySelector('#resumeProject img');
              await i.decode(); return i.matches('.wide')===(i.naturalWidth>i.naturalHeight)}"""))

    def test_export_several(self):
        with studio() as page:
            downloads = []
            page.on('download', lambda download: downloads.append(download))
            load_sample(page, 2)
            page.click('[data-tool=export]')
            status = lambda: page.inner_text('#recStatus')
            button = lambda: (page.inner_text('#mp4Btn'), page.is_enabled('#mp4Btn'))
            links = lambda: page.locator('#exportFiles a').all_inner_texts()
            choose = lambda tall, wide: (page.select_option('#exportVertical', tall),
                                         page.select_option('#exportWide', wide))

            def span(start, end):
                page.fill('#recFrom', start)
                page.fill('#recTo', end)
                page.press('#recTo', 'Tab')

            def size(path):
                data = path.read_bytes()
                at = data.index(b'avc1', data.index(b'stsd')) + 28
                return tuple(int.from_bytes(data[at + i:at + i + 2], 'big') for i in (0, 2))

            def run():
                downloads.clear()
                page.click('#mp4Btn')
                page.wait_for_selector('#exportDialog[open]', state='attached')
                page.wait_for_selector('#exportDialog', state='hidden', timeout=120000)
                page.wait_for_timeout(500)
                return [d.suggested_filename for d in downloads]

            def stage():
                return page.evaluate("""async()=>{
                  const {state}=await import('./js/core/state.js'), cv=document.querySelector('#cv');
                  const undo=document.querySelector('#undoBtn');
                  return [state.format,cv.width,cv.height,document.documentElement.dataset.frame||'vertical',
                          undo.title,undo.disabled,localStorage.getItem('vb.prefs.v1')];
                }""")

            # Off: the button, the summary and the file name are as they were.
            self.assertFalse(page.is_checked('#tMulti'))
            self.assertFalse(page.is_visible('#multiRows'))
            other_ways(page)
            self.assertFalse(page.is_visible('#recFormatHint'))
            page.click('#customRange')
            span('0:02', '0:02.4')
            page.wait_for_selector('#mp4Btn:enabled')  # the browser is asked what it can encode
            self.assertEqual(button(), ('Export MP4', True))
            self.assertIn('Clip · 0:01 · 30 fps · 1080 × 1920', page.inner_text('#exportSummary'))
            names = run()
            self.assertEqual(len(names), 1)
            self.assertNotRegex(names[0], '9x16|16x9')
            self.assertEqual(links(), [])

            page.click('label:has(#tMulti)')
            self.assertEqual([page.input_value('#exportVertical'), page.input_value('#exportWide')], ['range', 'full'])
            self.assertEqual(button(), ('Export 2 MP4s', True))
            summary = page.inner_text('#exportSummary').splitlines()
            self.assertEqual(summary, ['9:16 · 0:01 · 30 fps · 1080 × 1920', '16:9 · 0:35 · 30 fps · 1920 × 1080'])
            self.assertIn('0:02–0:02 · 0:01', page.inner_text('#exportVerticalLength'))
            self.assertIn('Full song · 0:35', page.inner_text('#exportWideLength'))
            self.assertIn('one file', page.inner_text('#recFormatHint'))
            page.click('#fullSong')
            self.assertIn('No range set: full song · 0:35', page.inner_text('#exportVerticalLength'))
            page.click('#customRange')
            choose('skip', 'skip')
            self.assertEqual(button(), ('Export MP4s', False))
            self.assertIn('Choose at least one', page.inner_text('#exportSummary'))
            span('0:05', '0:03')
            choose('range', 'skip')
            self.assertFalse(button()[1])
            self.assertIn('end must come after', page.inner_text('#exportSummary'))
            choose('range', 'full')
            self.assertEqual(button(), ('Export 1 MP4', True))

            # Two files, each in its own shape; the project is left as it was.
            span('0:02', '0:02.4')
            choose('range', 'range')
            page.wait_for_timeout(600)
            before = stage()
            page.evaluate("""()=>{
              const bar=document.querySelector('#exportDialog progress'), seen=window.__progress=[];
              const titles=window.__titles=[], title=document.querySelector('#exportDialog strong');
              new MutationObserver(()=>bar.hasAttribute('value')&&seen.push(bar.value)).observe(bar,{attributes:true});
              new MutationObserver(()=>titles.push(title.textContent)).observe(title,{childList:true});
              const time=document.querySelector('#exportTime'), lines=window.__times=[];
              // At the moment of writing: an observer hears of it only when the page is free.
              const text=Object.getOwnPropertyDescriptor(Node.prototype,'textContent');
              Object.defineProperty(time,'textContent',{configurable:true,get:text.get,
                set(line){ if(line) lines.push([line,performance.now()]); text.set.call(this,line); }});
            }""")
            names = run()
            self.assertEqual(len(names), 2)
            self.assertTrue(names[0].endswith(' 9x16.mp4') and names[1].endswith(' 16x9.mp4'), names)
            self.assertEqual([size(d.path()) for d in downloads], [(1080, 1920), (1920, 1080)])
            self.assertEqual(stage(), before)
            self.assertEqual(page.evaluate('__titles'), ['Rendering MP4', 'Rendering 1 of 2 · 9:16',
                                                         'Rendering 2 of 2 · 16:9'])
            progress = page.evaluate('__progress')
            self.assertEqual(progress, sorted(progress))
            self.assertEqual(progress[-1], 1)
            times = page.evaluate('__times')
            self.assertEqual(times[-1][0], '100%')
            for line, _ in times:
                self.assertRegex(line, r'^\d+%( · about \d+ (s|min) left)?$')
            self.assertTrue(all(b - a >= 990 for (_, a), (_, b) in zip(times, times[1:-1])), times)
            self.assertIsNone(page.get_attribute('#exportTime', 'aria-live'))
            self.assertEqual(status(), 'Saved 9:16 and 16:9.')

            # Each can be saved again, well after save() let its own address go.
            self.assertEqual(links(), names)
            self.assertRegex(page.inner_text('#exportFiles'), r'\d\.\d MB')
            page.wait_for_timeout(2500)
            with page.expect_download() as again:
                page.click('#exportFiles a >> nth=1')
            self.assertEqual(again.value.suggested_filename, names[1])
            self.assertEqual(size(again.value.path()), (1920, 1080))
            old = page.get_attribute('#exportFiles a', 'href')
            alive = "async url=>{try{await fetch(url);return true}catch{return false}}"
            self.assertTrue(page.evaluate(alive, old))

            # The project's own format changes nothing about it.
            page.click('[data-format=wide]')
            page.wait_for_timeout(600)
            before = stage()
            self.assertIn('16:9', page.inner_text('#recFormatHint'))
            self.assertEqual(len(run()), 2)
            self.assertEqual([size(d.path()) for d in downloads], [(1080, 1920), (1920, 1080)])
            self.assertEqual(stage(), before)
            self.assertFalse(page.evaluate(alive, old), 'a new export lets the old files go')
            page.click('#undoBtn')
            page.wait_for_timeout(600)           # the undone format is saved

            # One file failing: the other is still made and both are reported.
            for width, saved, failed in ((1920, '9:16', '16:9'), (1080, '16:9', '9:16')):
                page.evaluate("""width=>{
                  window.supported??=VideoEncoder.isConfigSupported.bind(VideoEncoder);
                  VideoEncoder.isConfigSupported=async c=>c.width===width?{supported:false}:supported(c);
                }""", width)
                before = stage()
                names = run()
                self.assertEqual(len(names), 1)
                self.assertEqual(status(), f'Saved {saved}. {failed} failed: H.264 unavailable at this frame rate.')
                self.assertIn('warn', page.get_attribute('#recStatus', 'class'))
                self.assertEqual(links(), names)
                self.assertEqual(stage(), before)
            page.evaluate('()=>{VideoEncoder.isConfigSupported=supported}')

            # Cancel during the second: the first is kept.
            span('0:02', '0:06')
            page.wait_for_timeout(600)
            before = stage()
            downloads.clear()
            page.click('#mp4Btn')
            page.wait_for_selector('#exportDialog strong:has-text("2 of 2")')
            page.click('#exportDialog button')
            page.wait_for_selector('#exportDialog', state='hidden')
            page.wait_for_timeout(1500)
            self.assertEqual([d.suggested_filename[-9:] for d in downloads], [' 9x16.mp4'])
            self.assertEqual(status(), 'Export cancelled. Saved 9:16.')
            self.assertEqual(len(links()), 1)
            self.assertEqual(stage(), before)

            # Another song arriving mid-run ends it, and the old files go.
            downloads.clear()
            page.click('#mp4Btn')
            page.wait_for_selector('#exportDialog strong:has-text("1 of 2")')
            page.set_input_files('#fileInput', ROOT / 'demo/track.wav')
            page.wait_for_selector('#exportDialog', state='hidden')
            page.wait_for_timeout(1500)
            self.assertEqual(len(downloads), 0)
            self.assertEqual(links(), [])
            self.assertEqual(status(), 'Export cancelled.')

    def test_export_choices_are_kept(self):
        with studio() as page:
            load_sample(page, 2)
            page.click('[data-tool=export]')
            read = lambda: [page.is_checked('#tMulti'), page.input_value('#exportVertical'),
                            page.input_value('#exportWide')]
            page.click('[data-format=wide]')
            page.click('label:has(#tMulti)')
            page.select_option('#exportVertical', 'skip')
            page.select_option('#exportWide', 'range')
            # No step of their own: undo goes straight to the format.
            page.click('#undoBtn')
            self.assertEqual(read(), [True, 'skip', 'range'])
            self.assertTrue(page.is_disabled('#undoBtn'))
            page.wait_for_timeout(700)
            page.wait_for_selector('#saveState:has-text("Saved locally")', state='attached')
            page.reload()
            if 'project=' not in page.url:
                page.click('#resumeProject')
            page.wait_for_selector('#player.loaded')
            self.assertEqual(read(), [True, 'skip', 'range'])
            origin = page.url.split('?')[0]
            page.goto(origin + '?demo=0')
            self.assertEqual(read(), [True, 'skip', 'range'])
            with page.expect_navigation():
                page.evaluate("document.querySelector('#resetPrefsBtn').click()")
            self.assertEqual(read(), [False, 'range', 'full'])

    def test_take_about_to_roll(self):
        with studio() as page:
            load_sample(page, 2)
            page.click('[data-tool=export]')
            other_ways(page)
            page.click('[data-format=wide]')
            # Record, then undo the format while the seek back is still running.
            press = """async then=>{
              const {state}=await import('./js/core/state.js'), {audio}=await import('./js/audio/audio.js');
              const {isExporting,isRecording}=await import('./js/export/recorder.js');
              const file=new File([await (await fetch('/demo/track.wav')).blob()],'other.wav',{type:'audio/wav'});
              audio.currentTime=8;
              await new Promise(r=>audio.addEventListener('seeked',r,{once:true}));
              document.querySelector('#recBtn').click();
              const pending=isExporting() && !isRecording();
              if(then==='undo'){
                document.body.dispatchEvent(new KeyboardEvent('keydown',{key:'z',ctrlKey:true,bubbles:true}));
                document.querySelector('#undoBtn').click();
              }else{
                const picked=new DataTransfer(), input=document.querySelector('#fileInput');
                picked.items.add(file);
                input.files=picked.files;
                input.dispatchEvent(new Event('change'));
                await new Promise(r=>audio.addEventListener('loadedmetadata',r,{once:true}));
              }
              return [pending,state.format,document.querySelector('#cv').width,isExporting()];
            }"""
            self.assertEqual(page.evaluate(press, 'undo'), [True, 'wide', 1920, True])
            page.wait_for_selector('#recBtn.recording')
            page.wait_for_timeout(600)
            with page.expect_download():
                page.click('#recBtn')
            page.wait_for_function("document.querySelector('#recStatus').textContent.startsWith('Saved')")
            page.click('#undoBtn')
            self.assertEqual(page.evaluate("document.querySelector('#cv').width"), 1080)

            # Another song before it rolled: nothing is left pending, and it says so.
            self.assertEqual(page.evaluate(press, 'another song'), [True, 'vertical', 1080, False])
            page.wait_for_timeout(500)
            self.assertFalse(page.locator('#recBtn.recording').count())
            self.assertEqual(page.inner_text('#filename'), 'other.wav')
            self.assertEqual(page.inner_text('#recStatus'), 'Recording cancelled: the song changed')
            self.assertIn('warn', page.get_attribute('#recStatus', 'class'))
            page.click('#shortClip')
            self.assertTrue(page.inner_text('#recStatus').startswith('Will export'))
            page.click('#fullSong')
            self.assertEqual(page.inner_text('#recStatus'), '')

    def test_one_length_pressed(self):
        with studio() as page:
            page.click('[data-tool=export]')
            self.assertEqual(pressed_lengths(page), ['fullSong'], 'no song yet')
            load_sample(page, 5)
            page.click('[data-tool=export]')

            def shows(choice, message=None):
                self.assertEqual(pressed_lengths(page), [choice], message or choice)
                self.assertEqual(page.is_visible('#recRangeRow'), choice != 'fullSong', message or choice)

            def span():
                return page.input_value('#recFrom'), page.input_value('#recTo')

            shows('fullSong', 'a new project')
            page.click('#customRange')
            shows('customRange')
            page.fill('#recFrom', '0:02')
            page.fill('#recTo', '0:09')
            page.press('#recTo', 'Tab')
            shows('customRange')
            page.click('#fullSong')
            shows('fullSong')
            page.click('#customRange')
            self.assertEqual(span(), ('0:02', '0:09'), 'the values are kept')
            page.fill('#recTo', '0:12')
            page.press('#recTo', 'Tab')
            shows('customRange', 'ten seconds typed')
            page.click('#shortClip')
            shows('shortClip')
            page.fill('#recTo', '0:30')
            page.press('#recTo', 'Tab')
            shows('customRange', 'no longer ten seconds')
            page.click('#shortClip')
            page.click('#customRange')
            shows('customRange', 'to change the ten seconds')
            page.click('[data-best="15"]')
            page.wait_for_function("document.querySelector('#recStatus').textContent.startsWith('Best part:')")
            shows('15')
            page.click('#customRange')
            shows('customRange', 'to change the best part')
            page.locator('#recRangeRow .rr-set[data-t=from]').click()
            page.fill('#recFrom', '0:01')
            page.press('#recFrom', 'Enter')
            shows('customRange')
            page.click('[data-best="30"]')
            page.wait_for_function("document.querySelector('#recStatus').textContent.startsWith('Best part:')")
            shows('30')
            # From the keyboard too.
            page.focus('#customRange')
            page.click('#fullSong')
            page.focus('#customRange')
            page.keyboard.press('Space')
            shows('customRange')

            page.click('#fullSong')
            page.click('[data-format=wide]')
            page.click('#customRange')
            page.fill('#recFrom', '0:02')
            page.press('#recFrom', 'Tab')
            for button in ('#undoBtn', '#redoBtn'):
                page.click(button)
                page.wait_for_timeout(100)
                shows('customRange', button)
            page.fill('#recFrom', '0:03')
            page.press('#recFrom', 'Tab')
            kept = span()
            page.wait_for_timeout(700)
            page.wait_for_selector('#saveState:has-text("Saved locally")', state='attached')
            page.reload()
            if 'project=' not in page.url:
                page.click('#resumeProject')
            page.wait_for_selector('#player.loaded')
            page.click('[data-tool=export]')
            shows('customRange', 'reopened')
            self.assertEqual(span(), kept)

            page.set_input_files('#fileInput', ROOT / 'demo/track.wav')
            page.wait_for_selector('[data-best="15"]:enabled')
            page.click('[data-tool=export]')
            shows('fullSong', 'another song')

    def test_other_ways_to_record(self):
        with studio() as page:
            load_sample(page, 2)
            page.click('[data-tool=export]')
            opened = lambda: page.evaluate("document.querySelector('#otherWays').open")
            self.assertFalse(opened())
            self.assertFalse(page.is_visible('#recBtn'))
            self.assertFalse(page.is_visible('#cleanBtn'))
            self.assertTrue(page.is_visible('#safeSeg'))
            page.focus('#otherWays summary')
            page.keyboard.press('Enter')
            self.assertTrue(page.is_visible('#recBtn'))
            self.assertTrue(page.is_visible('#cleanBtn'))
            page.click('#recBtn')
            page.wait_for_selector('#recBtn.recording')
            page.click('#otherWays summary')
            page.focus('#otherWays summary')
            page.keyboard.press('Space')
            self.assertTrue(opened(), 'the way to stop stays')
            page.wait_for_timeout(500)
            with page.expect_download():
                page.click('#recBtn')
            page.wait_for_selector('#recBtn:not(.recording)')
            page.click('#otherWays summary')
            self.assertFalse(opened())
            # Started from outside the panel, it comes into view.
            page.evaluate("async()=>(await import('./js/export/recorder.js')).startRecording(30)")
            page.wait_for_selector('#recBtn.recording')
            self.assertTrue(page.is_visible('#recBtn'))
            page.wait_for_timeout(1000)
            with page.expect_download():
                page.click('#recBtn')

            # Without an MP4 encoder it is the way to a file.
            page.add_init_script('delete window.VideoEncoder')
            page.reload()
            page.wait_for_selector('#otherWays', state='attached')
            page.wait_for_function("document.querySelector('#otherWays').open")

    def test_decode_error_on_a_seek_is_recovered(self):
        with studio() as page:
            load_sample(page, 5)
            page.click('#timelineToggle')
            page.click('#addCut')
            page.evaluate(DECODE_ERROR)
            kept = lambda: (app_state(page), names(page), page.inner_text('#status'),
                            page.get_attribute('#player', 'class'), page.input_value('#titleInput'))
            before = kept()
            self.assertEqual(before[1][0], 'Add cut')

            # Paused. What the app asks meanwhile is answered as if nothing happened.
            during = page.evaluate("""async()=>{
              await seek(12); audio.playbackRate=.75;
              const duration=audio.duration, done=next('seeked');
              fail();
              const during=[audio.currentTime,audio.duration===duration,audio.paused];
              await done;
              return during;
            }""")
            self.assertEqual(during, [11.8, True, True])
            now = lambda: page.evaluate('[audio.currentTime,audio.paused,audio.playbackRate,audio.error]')
            self.assertEqual(now(), [11.8, True, .75, None])
            self.assertEqual(page.evaluate('seen'), [])
            self.assertEqual(kept(), before)
            self.assertEqual(page.get_attribute('#playBtn', 'aria-label'), 'Play')

            # Back onto the spot, from either side, goes to just before it.
            for target in (12, 11.9, 12.15):
                page.evaluate('t=>seek(t)', target)
                self.assertAlmostEqual(page.evaluate('audio.currentTime'), 11.8, 3, target)
            page.evaluate('seek(12.3)')
            self.assertAlmostEqual(page.evaluate('audio.currentTime'), 12.3, 3)
            self.assertIn('TypeError', page.evaluate("(()=>{try{audio.currentTime=NaN}catch(e){return e.name}})()"))

            # Playing goes on. A seek made before the event doesn't move the spot.
            page.evaluate("""async()=>{
              await seek(20); await audio.play(); seen.length=0;
              const done=next('playing');
              fail(3,()=>{ window.spot=audio.currentTime; audio.currentTime=30; });
              await done;
            }""")
            at, paused, rate, _ = now()
            self.assertTrue(30 <= at < 35 and not paused and rate == .75, (at, paused, rate))
            page.wait_for_function('t=>audio.currentTime>t+.2', arg=at)
            self.assertEqual(page.evaluate('seen'), ['play'])
            self.assertEqual(page.get_attribute('#playBtn', 'aria-label'), 'Pause')
            page.evaluate('audio.pause()')
            spot = page.evaluate('spot')
            page.evaluate('seek(spot+.1)')
            self.assertAlmostEqual(page.evaluate('audio.currentTime'), spot - .2, 3)

            # Pausing while it loads again is respected, and the button says so.
            page.evaluate("""async()=>{
              await seek(40); await audio.play();
              const done=next('seeked'); fail(); audio.pause(); await done;
            }""")
            page.wait_for_function("document.querySelector('#playBtn').ariaLabel==='Play'")
            self.assertTrue(page.evaluate('audio.paused'))
            self.assertEqual(kept(), before)
            page.click('#undoBtn')
            self.assertEqual(app_state(page)['cuts'], [])

    def test_decode_errors_that_are_not_recovered(self):
        with studio() as page:
            load_sample(page, 5)
            page.evaluate(DECODE_ERROR)
            refused = lambda: (page.inner_text('#status'), 'loaded' in page.get_attribute('#player', 'class'))
            again = "async()=>{const done=next('seeked'); fail(); await done}"

            # Three in a row with no seek between them, and a seek starts over.
            for _ in range(2):
                page.evaluate('seek(20)')
                for _ in range(3):
                    page.evaluate(again)
                    self.assertEqual(refused(), ('', True))
            page.evaluate('fail()')
            self.assertEqual(refused(), (REFUSED, False))
            self.assertEqual(page.evaluate('seen'), ['error'])

            # A new song gets everything through, also one chosen halfway, with no old spots.
            reopen = """async(code)=>{
              const {loadFile}=await import('./js/audio/audio.js'), {state}=await import('./js/core/state.js');
              const done=next('loadedmetadata');
              if(code) fail(code);
              seen.length=0; loadFile(state.audioFile,{autoplay:false});
              await done;
            }"""
            for halfway in (None, 3):
                page.evaluate(reopen, halfway)
                page.wait_for_selector('#player.loaded')
                self.assertIn('loadedmetadata', page.evaluate('seen'))
                page.evaluate('seek(19.9)')
                self.assertAlmostEqual(page.evaluate('audio.currentTime'), 19.9, 3)

            # Any other error is reported at once.
            page.evaluate('fail(2)')
            self.assertEqual(refused(), (REFUSED, False))

            # So is one while loading again.
            page.evaluate(reopen)
            page.wait_for_selector('#player.loaded')
            # Read at once: only acted out, the load underneath still succeeds.
            self.assertEqual(page.evaluate("""()=>{
              seen.length=0; fail(); fail();
              return [document.querySelector('#status').textContent,
                      document.querySelector('#player').classList.contains('loaded')];
            }"""), [REFUSED, False])
            self.assertEqual(page.evaluate("seen.filter(t=>t==='error')"), ['error'])

    def test_existing_suite(self):
        with server({'/tests/test.html': ROOT / 'tests/test.html'}) as origin, sync_playwright() as pw:
            browser = launch(pw)
            try:
                page = browser.new_page()
                page.route('https://**/*', lambda route: route.abort())
                errors = []
                page.on('pageerror', lambda error: errors.append(str(error)))
                page.add_init_script("window.addEventListener('error', e => window.__testError=e.message)")
                page.goto(origin + '/tests/test.html', wait_until='domcontentloaded')
                try:
                    # The effect tests deliberately replace requestAnimationFrame.
                    page.wait_for_function('!!window.__testResults || !!window.__testError',
                                           polling=100, timeout=400000)
                except Exception:
                    self.fail(f"Browser tests stalled: {errors}; last groups: {page.locator('.grp').all_text_contents()[-2:]}")
                self.assertFalse(errors, errors)
                result = page.evaluate('window.__testResults')
                self.assertEqual(result['fail'], 0, page.locator('.fail').all_text_contents())
                self.assertFalse(errors, errors)
                print(f"Browser suite: {result['pass']} passing")
            finally:
                browser.close()

    def test_lyrics_controls_change_every_scene(self):
        with studio() as page:
            load_sample(page, 0)
            page.click('#timelineToggle')
            page.evaluate("async()=>{(await import('./js/lyrics/lyrics.js')).estimateWordTimes()}")
            page.click('#smartCreate')
            use_idea(page, 1)
            page.click('button[data-tool=lyrics]')
            page.click('#sec-lyrstyle summary')

            def everything():
                return page.evaluate("""async()=>{
                  const {captureCurrentStyle,sequence,cutStyle,LYRIC_KEYS}=await import('./js/edit/looks.js');
                  const lettering=style=>Object.fromEntries(LYRIC_KEYS.map(k=>[k,style[k]]));
                  return {base:lettering(captureCurrentStyle()),cuts:sequence.cuts,
                    scenes:sequence.cuts.map(c=>lettering(cutStyle(c)))};
                }""")

            def shown():
                return page.evaluate("""()=>({lyrAnim:lyrAnim.value,lyrFont:lyrFont.value,lyrSize:+lyrSize.value,
                  lyrCaps:tLyrCaps.checked,
                  tile:document.querySelector('[aria-label="Lyric animation"] [aria-checked=true]').dataset.value})""")

            def seek(t):
                """Up to 5 s for the panel to follow. If it doesn't, the check after this says how."""
                page.evaluate("""async t=>{
                  const {audio}=await import('./js/audio/audio.js'), {state}=await import('./js/core/state.js');
                  const {sequence,activeCut,cutStyle}=await import('./js/edit/looks.js');
                  audio.currentTime=t;
                  const cut=state.lyrAnim==='depth'?null:activeCut(sequence.cuts,t), style=cut?cutStyle(cut):state;
                  for(let i=0;i<100;i++){
                    await new Promise(r=>setTimeout(r,50));
                    if(!audio.seeking && lyrAnim.value===style.lyrAnim && lyrFont.value===style.lyrFont &&
                      +lyrSize.value===style.lyrSize && tLyrThemeColor.checked===style.lyrThemeColor) break;
                  }
                }""", t)
                page.wait_for_timeout(100)

            def tile(anim):
                page.click(f'[aria-label="Lyric animation"] [data-value={anim}]')

            def size(*values):
                """A drag: several input events on the slider."""
                page.evaluate("""values=>{for(const v of values){
                  lyrSize.value=v; lyrSize.dispatchEvent(new Event('input',{bubbles:true}));}}""", list(values))

            def assert_everywhere(key, value):
                now = everything()
                self.assertEqual([s[key] for s in [now['base'], *now['scenes']]],
                                 [value] * (len(now['scenes']) + 1), key)

            made = everything()
            self.assertGreaterEqual(len(made['cuts']), 2)
            # In the first scene and the second, on a sung word.
            first, second = 6.6, 22.2
            self.assertLess(made['cuts'][0]['time'], first)
            self.assertLess(made['cuts'][1]['time'], second)

            # The controls follow the playhead, which is not an edit.
            steps = names(page)
            for t, style in ((first, made['scenes'][0]), (second, made['scenes'][1]), (1, made['base']),
                             (first, made['scenes'][0])):
                seek(t)
                self.assertEqual(shown(), {'lyrAnim': style['lyrAnim'], 'tile': style['lyrAnim'],
                                           **{k: style[k] for k in ('lyrFont', 'lyrSize', 'lyrCaps')}})
            self.assertEqual(names(page), steps)
            self.assertIn('apply to all scenes', page.inner_text('#baseNotice'))

            before, picture = edit_state(page), page.evaluate(STAGE_FRAME, first)
            tile('oneword')
            assert_everywhere('lyrAnim', 'oneword')
            self.assertEqual(names(page)[0], 'Lyric animation')
            self.assertNotEqual(page.evaluate(STAGE_FRAME, first), picture)
            now = everything()
            for cut, old in zip(now['cuts'], made['cuts']):
                self.assertEqual({**cut['style'], 'lyrAnim': None}, {**old['style'], 'lyrAnim': None})

            picture = page.evaluate(STAGE_FRAME, first)
            font = 'system' if shown()['lyrFont'] != 'system' else 'serif'
            page.select_option('#lyrFont', font)
            assert_everywhere('lyrFont', font)
            self.assertNotEqual(page.evaluate(STAGE_FRAME, first), picture)

            # One drag is one step, also when it starts on the base's value.
            picture, sized = page.evaluate(STAGE_FRAME, first), edit_state(page)
            size(made['base']['lyrSize'], 130, 134)
            assert_everywhere('lyrSize', 134)
            self.assertEqual(page.inner_text('#lyrSizeVal'), '134%')
            self.assertNotEqual(page.evaluate(STAGE_FRAME, first), picture)
            changed = edit_state(page)
            page.click('#undoBtn')
            self.assertEqual(edit_state(page), sized)
            page.click('#redoBtn')
            self.assertEqual(edit_state(page), changed)
            for _ in range(3):
                page.click('#undoBtn')
            self.assertEqual(edit_state(page), before)
            self.assertEqual(shown()['lyrFont'], made['scenes'][0]['lyrFont'])
            for _ in range(3):
                page.click('#redoBtn')
            self.assertEqual(edit_state(page), changed)

            # Focused but closed, the font list still follows the scene.
            page.click('button[data-tool=style]')
            seek(second)
            page.get_by_role('button', name='Crystal', exact=True).click()
            page.click('button[data-tool=lyrics]')
            seek(first)
            page.focus('#lyrFont')
            seek(second)
            self.assertEqual(shown()['lyrFont'], 'serif')

            # A picked colour shows in every scene, also where the theme had chosen it.
            page.wait_for_timeout(100)
            page.evaluate("document.activeElement.blur()")
            seek(first)
            page.click('label:has(#tLyrThemeColor)')
            page.click('button[data-tool=style]')
            seek(second)
            page.get_by_role('button', name='Molten', exact=True).click()
            page.click('button[data-tool=lyrics]')
            seek(first)
            mixed = edit_state(page)
            self.assertEqual([s['lyrThemeColor'] for s in everything()['scenes'][:2]], [False, True])
            page.evaluate("""()=>{lyrColor.value='#12ff34';
                lyrColor.dispatchEvent(new Event('input',{bubbles:true}));}""")
            assert_everywhere('lyrColor', '#12ff34')
            assert_everywhere('lyrThemeColor', False)
            page.click('#undoBtn')
            self.assertEqual(edit_state(page), mixed)
            for _ in range(3):
                page.click('#undoBtn')
            self.assertEqual(edit_state(page), changed)

            # A style card stays in its scene, lettering included.
            page.click('button[data-tool=style]')
            seek(second)
            page.get_by_role('button', name='Crystal', exact=True).click()
            carded = everything()
            self.assertEqual(carded['scenes'][1]['lyrAnim'], 'editorial')
            self.assertEqual((carded['base'], carded['cuts'][0]), (now['base'] | {'lyrFont': font, 'lyrSize': 134},
                                                                  changed['cuts'][0]))
            # The scene shows it already; the click still reaches the others.
            page.click('button[data-tool=lyrics]')
            self.assertEqual(shown()['tile'], 'editorial')
            tile('editorial')
            assert_everywhere('lyrAnim', 'editorial')

            # Depth type on the base keeps the base's lettering, and leaving it shows everywhere.
            tile('depth')
            assert_everywhere('lyrAnim', 'depth')
            self.assertEqual(shown()['lyrFont'], everything()['base']['lyrFont'])
            picture = page.evaluate(STAGE_FRAME, second)
            tile('pop')
            assert_everywhere('lyrAnim', 'pop')
            self.assertNotEqual(page.evaluate(STAGE_FRAME, second), picture)

            # A scene added from a built-in preset has only a name, one from an own preset a copy.
            page.click('button[data-tool=style]')
            seek(1)
            page.click('#saveLook')
            page.fill('#saveName', 'Mine')
            page.keyboard.press('Enter')
            for t, preset in ((12, 'Silk'), (27, 'Mine')):
                seek(t)
                page.select_option('#nextLook', label=preset)
                page.click('#addCut')
            page.click('button[data-tool=lyrics]')
            seek(13)
            self.assertEqual(shown()['lyrFont'], 'grotesk')
            mixed, caps = everything(), not shown()['lyrCaps']
            page.click('label:has(#tLyrCaps)')
            assert_everywhere('lyrCaps', caps)
            after = everything()
            silk = next(c for c in after['cuts'] if c['name'] == 'Silk')
            self.assertEqual(silk['lyr'], {'lyrCaps': caps})
            self.assertNotIn('style', silk)
            page.click('button[data-tool=style]')
            self.assertEqual(page.inner_text('#activeLook'), 'Scene · Silk')
            self.assertEqual(page.get_by_role('button', name='Silk', exact=True).get_attribute('aria-pressed'), 'true')
            page.click('#undoBtn')
            self.assertEqual(everything(), mixed)
            page.click('#redoBtn')
            self.assertEqual(everything(), after)
            # A block dragged after that takes the new lettering with it.
            page.locator('#sceneLane button', has_text='Silk').press('ArrowRight')
            self.assertEqual([c.get('lyr') for c in everything()['cuts'] if c['name'] == 'Silk'], [silk['lyr']])
            after = everything()

            page.wait_for_selector('#saveState:has-text("Saved locally")')
            page.wait_for_timeout(1000)
            page.reload()
            page.click('#resumeProject')
            page.wait_for_selector('#sceneLane button:nth-child(5)', state='attached')
            self.assertEqual(everything(), after)

    def test_lyrics_stay_inside_the_frame(self):
        words = ['Unbelievable', 'Najneuveriteľnejší', 'Pneumonoultramicroscopicsilicovol']
        animations = ('none phrase depth stills stamp mirror offset poster roll satellite editorial '
                      'sweep pop reveal spotlight oneword').split()
        with studio() as page:
            # Compares a still with and without its lyrics, down the sides of the frame.
            spilt = page.evaluate("""async([animations,words])=>{
              const {renderView}=await import('./js/render/render.js'), {FORMATS}=await import('./js/core/format.js');
              await Promise.all([document.fonts.load('700 40px "Space Grotesk"','aľ'),
                document.fonts.load('400 40px "Space Grotesk"','aľ')]);
              const canvas=document.createElement('canvas'), bad=[];
              const quiet={visualiser:false,card:false,wm:false,particles:false,flash:false,shake:false,fxGrain:0,
                fxVignette:0,fxTrails:0,fxZoom:0,fxGlitch:0,artBg:false,customBg:false,safe:false,lyrics:true,
                lyrFont:'grotesk',lyrCaps:false,lyrOutline:60,lyrPos:50};
              const draw=(format,patch,line)=>{
                const list=line?line.split(' '):[];
                const disp={prev:line,active:line,next:line,lineStart:1,lineEnd:4,progress:.6,chars:null,t:2,
                  words:list.map((text,i)=>({time:1+i*.3,text:i<list.length-1?text+' ':text})),plain:false,animP:1};
                const none=n=>new Float32Array(n);
                renderView(canvas,patch,{format,still:true,disp,spectrum:none,wave:none,
                  history:{peak:none(270),rms:none(270),head:0},song:{at:2,length:10}});
                return canvas.getContext('2d',{willReadFrequently:true});
              };
              for(const [format,{W,H,edge}] of Object.entries(FORMATS)){
                canvas.width=W; canvas.height=H;
                // The soft shadow of the outline may reach a little further.
                const strip=edge-8, sides=c=>[0,W-strip].map(x=>c.getImageData(x,0,strip,H).data);
                const ground={};
                for(const lyrAnim of animations) for(const lyrSize of [100,140]) for(const word of words){
                  const patch={...quiet,lyrAnim,lyrSize};
                  const empty=ground[format]??=sides(draw(format,patch,''));
                  for(const line of [word,'Oh '+word]){
                    const found=sides(draw(format,patch,line));
                    if(found.some((side,k)=>side.some((v,i)=>Math.abs(v-empty[k][i])>24)))
                      bad.push([format,lyrAnim,lyrSize,line].join(' '));
                  }
                }
              }
              return bad;
            }""", [animations, words])
            self.assertEqual(spilt, [])

    def test_landscape_has_no_ends_under_the_director(self):
        """The camera is furthest back in the first and last moments of a song."""
        with studio() as page:
            load_sample(page)
            reached = page.evaluate("""async()=>{
              const {beginOffline}=await import('./js/export/offline.js'), {withFormat}=await import('./js/render/render.js');
              const {state}=await import('./js/core/state.js'), {audio}=await import('./js/audio/audio.js');
              const {prepareDirector}=await import('./js/audio/director.js');
              audio.pause();
              Object.assign(state,{mode:'horizon',director:true,lyrics:false,card:false,wm:false,particles:false,
                flash:false,shake:false,fxGrain:0,fxVignette:0,fxTrails:0,fxZoom:0,fxGlitch:0,artBg:false,customBg:false});
              const {duration}=await prepareDirector(state.audioFile), cv=document.querySelector('#cv'), out=[];
              for(const format of ['vertical','wide']) await withFormat(format,async()=>{
                for(const from of [0,duration-1/30]){
                  const sides=async visualiser=>{
                    state.visualiser=visualiser;
                    const take=await beginOffline({from,fps:30,warmup:0});
                    try{
                      await take.frame(0);
                      return [2,cv.width-3].map(x=>cv.getContext('2d').getImageData(x,0,1,cv.height).data);
                    }finally{ take.end(); }
                  };
                  const bare=await sides(false), drawn=await sides(true);
                  out.push([format,from>0?'end':'start',...drawn.map((side,k)=>
                    side.filter((v,i)=>Math.abs(v-bare[k][i])>3).length)]);
                }
              });
              return out;
            }""")
            for format_, moment, left, right in reached:
                self.assertGreater(min(left, right), 40, (format_, moment, reached))

    def test_offline_render_is_deterministic(self):
        inputs = {'/input/song.wav': ROOT / 'demo/track.wav', '/input/lyrics.lrc': ROOT / 'demo/track.lrc'}
        track = {'song': '/input/song.wav', 'name': 'track.wav', 'lyrics': '/input/lyrics.lrc'}
        settings = {'theme': 'neon', 'lyrFont': 'system', 'lyrAnim': 'pop', 'lyrics': True,
                    'particles': True, 'shake': True, 'flash': True, 'safe': False,
                    'fxTrails': 40, 'fxZoom': 30, 'fxGrain': 40, 'fxGlitch': 80, 'sensV': 100}
        with server(inputs) as origin, sync_playwright() as pw:
            # Some graphics drivers round the same drawing differently from run to
            # run. This is about the app, so the drawing is left to the processor.
            browser = launch(pw, args=['--disable-gpu'])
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
                    (await import('./js/audio/audio.js')).audio.paused'''), 'offline must not play audio')
                self.assertFalse(errors, errors)
            finally:
                browser.close()

    def test_styles_fonts_and_warmup(self):
        inputs = {'/input/song.wav': ROOT / 'demo/track.wav', '/input/lyrics.lrc': ROOT / 'demo/track.lrc',
                  '/input/cover.png': ROOT / 'assets/og.png'}
        track = {'song': '/input/song.wav', 'name': 'track.wav', 'lyrics': '/input/lyrics.lrc',
                 'cover': '/input/cover.png', 'title': 'Ľúčť'}
        with server(inputs) as origin, sync_playwright() as pw:
            # The GPU canvas differs by a byte or so between identical takes.
            browser = launch(pw, args=['--disable-accelerated-2d-canvas'])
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
