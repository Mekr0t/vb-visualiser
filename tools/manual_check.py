"""Run with python -m tools.manual_check [4.4 5 8 ...] from the repository root."""
import argparse
import re
import sys
import unittest
from datetime import datetime
from pathlib import Path

ROOT = Path(__file__).resolve().parents[1]
B = 'tests.test_browser.BrowserTests.test_'
P = 'tests.test_photo_cuts.PhotoCutTests.test_'
S = 'tests.test_same_picture.SamePictureTests.test_'

# A test passing only covers the part described here, never a manual checkbox.
CHECKS = [
    ('4.3', B+'decode_error_on_a_seek_is_recovered', 'Obnova po simulovanej chybe dekódovania pri posune'),
    ('4.4 4.5', B+'ideas_dialog', 'Ďalšia trojica, návrat, zatvorenie a pozícia na demo skladbe'),
    ('4.4 4.5', P+'smart_create', 'Návrhy s fotkou v oboch formátoch, s textom aj bez'),
    ('4.4', P+'every_proposal_drawn_with_image_and_visualizer', 'Vykreslenie návrhov s vizualizérom'),
    ('5.1 5.4', P+'tiles', 'Dlaždice, výber prechodu a náhrada silného pohybu svetlom'),
    ('5.2 5.3', P+'a_transition_on_every_kind_of_crop', 'Prechody pri rôznych výrezoch'),
    ('5.2 7.1 7.2', P+'every_way_of_drawing_an_effect_agrees', 'Porovnanie vykreslenia efektov'),
    ('6.1 6.2', P+'a_photo_comes_back_with_all_that_belongs_to_it', 'Undo, Redo a obnovenie kópie vrátane porovnania obrazu'),
    ('6.3', 'tests.test_photo.PhotoTests.test_projects_keep_their_composition', 'Fotka, kompozícia a paleta projektov'),
    ('6.3', B+'project_thumbnails', 'Náhľady kariet projektov'),
    ('7.1', B+'best_part', 'Výber najlepšej časti'),
    ('7.2 7.3 7.4', B+'export_several', 'Dávkový export krátkych úsekov a zrušenie'),
    ('7.3', 'tests.test_export.ExportTests.test_vertical_and_wide_files', 'Krátke MP4 na výšku a na šírku'),
    ('7.5 5.5', S+'a_project_just_opened', 'Automatické prechody pri exporte bez prehrania'),
    ('7.6', S+'a_recording_begins_with_what_it_waited_for', 'Začiatok nahrávania'),
    ('8.1 8.2', S+'a_video_on_top_puts_the_photo_off', 'Video nad fotkou, návrat k fotke a Undo'),
    ('9.1 9.2', S+'safe_mode_and_reduced_motion_everywhere', 'Safe mode a emulácia obmedzeného pohybu'),
]


def local_smart_create(song, folder):
    """Revisit 4.3–4.5 in a disposable profile with the user's portrait and MP3."""
    from tests.test_browser import edit_state, playback, studio, use_idea
    from tests.test_photo import get, panel, upload
    from tests.test_photo_cuts import animate

    check = unittest.TestCase()
    photo = ROOT / 'test/media/F1-portret.png'
    with studio() as page:
        page.set_input_files('#fileInput', song.resolve())
        page.wait_for_selector('#player.loaded')
        page.evaluate("async()=>{(await import('./js/audio/audio.js')).audio.pause()}")
        panel(page)
        upload(page, photo.read_bytes(), photo.name)
        pad = page.locator('#focusPad')
        box = pad.bounding_box()
        pad.click(position={'x': box['width'] * .12, 'y': box['height'] * .27})
        animate(page, 'image')
        page.click('[data-tool=style]')
        page.click('#smartCreate')
        use_idea(page, 1)
        page.click('#undoBtn')
        page.click('#smartCreate')
        use_idea(page, 0)
        if playback(page)[1]:
            page.click('#playBtn')
        duration = page.evaluate("async()=>(await import('./js/audio/audio.js')).audio.duration")
        check.assertGreater(duration, 35)
        bar = page.locator('#seek').bounding_box()
        y = bar['y'] + bar['height'] / 2
        x = lambda t: bar['x'] + bar['width'] * t / duration
        page.mouse.move(x(21), y)
        page.mouse.down()
        page.mouse.move(x(31), y, steps=35)
        page.mouse.up()
        page.wait_for_function("""async()=>{const {audio}=await import('./js/audio/audio.js');
            return !audio.paused && !audio.error && audio.currentTime>30 && audio.currentTime<35}""", timeout=7000)
        at = playback(page)[0]
        page.wait_for_function("async t=>(await import('./js/audio/audio.js')).audio.currentTime>t+.5",
                               arg=at, timeout=5000)
        page.click('#playBtn')
        check.assertNotIn('Cannot play', page.inner_text('#status'))
        page.click('[data-tool=edit]')
        animate(page, 'both')
        if get(page, 'lyrics')[0]:
            page.locator('label:has(#tPhotoLyrics)').click()
        page.click('[data-tool=style]')
        snapshot = lambda: (edit_state(page), playback(page), get(page, 'focus', 'lyrics', 'photoMode'))
        before = snapshot()
        check.assertEqual(before[2][1:], [False, 'both'])
        page.click('#smartCreate')
        page.wait_for_selector('#ideasDialog[open]')
        page.wait_for_function("document.querySelector('#ideasPlay').textContent==='Pause'")
        page.keyboard.press('Space')
        # Photo proposals can keep identical cut timings across different looks.
        page.wait_for_function("document.querySelector('#ideasPlay').textContent==='Play'")
        strips = lambda: page.locator('.ideaStrip span').evaluate_all('list=>list.map(e=>e.title)')
        first = strips()
        check.assertGreaterEqual(len(first), 3)
        dialog = page.locator('#ideasDialog')

        def capture(name):
            # Particle positions vary even at the same time. Keep the actual images for review.
            page.wait_for_timeout(500)
            dialog.screenshot(path=folder / name)

        capture('set1.png')
        page.click('#ideasMore')
        check.assertEqual(page.inner_text('#ideasRound'), 'Set 2')
        capture('set2.png')
        page.click('#ideasBack')
        check.assertEqual(page.inner_text('#ideasRound'), 'Set 1')
        check.assertEqual(first, strips())
        capture('set3-back.png')
        page.click('#closeIdeas')
        page.wait_for_selector('#ideasDialog', state='hidden')
        check.assertEqual(snapshot(), before)


def main():
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument('--song', type=Path, help='Navyše vyskúša 4.3–4.5 s MP3 nad 35 s a F1 z test/media')
    parser.add_argument('steps', nargs='*', help='Čísla krokov alebo kapitol, predvolene 4.3 až 9.2')
    args = parser.parse_args()
    ids = {step for steps, _, _ in CHECKS for step in steps.split()}
    for arg in args.steps:
        if not any(arg in (s, s.split('.')[0]) for s in ids):
            parser.error(f'Bez automatického testu: {arg}')
    selected = {s for s in ids if not args.steps or s in args.steps or s.split('.')[0] in args.steps}
    folder = ROOT / 'runs' / datetime.now().strftime('manual-%Y%m%d-%H%M%S-%f')
    folder.mkdir(parents=True)
    report = folder / 'report.md'
    print(report, flush=True)
    results = {}
    checks = CHECKS.copy()
    if args.song:
        checks.insert(0, ('4.3 4.4 4.5', 'local_smart_create', 'F1 a vlastná skladba, posun 21–31 s, More, Back a zatvorenie'))
    for steps, name, description in checks:
        if name != 'local_smart_create' and not selected.intersection(steps.split()):
            continue
        log = folder / (name + '.txt')
        print(steps, name, flush=True)
        with log.open('w', encoding='utf-8') as stream:
            if name == 'local_smart_create':
                suite = unittest.FunctionTestCase(lambda: local_smart_create(args.song, folder))
            else:
                suite = unittest.defaultTestLoader.loadTestsFromName(name)
            result = unittest.TextTestRunner(stream=stream, verbosity=2).run(suite)
        passed = result.wasSuccessful() and result.testsRun == 1 and not result.skipped
        results[name] = ('OK' if passed else 'OVERIŤ', log.name)
        print('OK' if passed else 'CHECK LOG', flush=True)

    write_report(folder, checks, results, selected, args.steps, args.song)
    return int(any(status != 'OK' for status, _ in results.values()))


def write_report(folder, checks, results, selected, filters, song):
    doc = (ROOT / 'docs/manual-test.md').read_text(encoding='utf-8')
    start = datetime.strptime(folder.name, 'manual-%Y%m%d-%H%M%S-%f')
    lines = ['# Kontrola ' + start.strftime('%d. %m. %Y %H:%M'), '',
             f'Prešlo {sum(v[0] == "OK" for v in results.values())} z {len(results)} testov.',
             'Testy používajú vlastné dáta a čisté profily. OK platí len pre uvedenú kontrolu.',
             'Ručné hodnotenie zostáva v [pôvodnom zozname](../../docs/manual-test.md).', '',
             '| Krok | Test a protokol | Automatická kontrola |', '|---|---|---|']
    for steps, name, description in checks:
        if name in results:
            status, log = results[name]
            lines.append(f'| {steps} | [{status}]({log}) | {description} |')
    if song:
        lines += ['', f'Lokálna skúška 4.3–4.5: {song.name}, F1. Skontroluj prekrytie tváre a rozdiel návrhov.']
    for shot in sorted(folder.glob('set*.png')):
        lines += ['', f'[Smart Create – {shot.stem}]({shot.name})']
    lines += ['', '## Čo ešte skontrolovať ručne', '',
              'Pri výsledku OVERIŤ najprv otvor protokol a zopakuj celý príslušný krok.', '']
    pending = set(re.findall(r'^- \[ \] (?:⭐ )?\*\*(\d+\.\d+)\*\*', doc, re.M))
    if filters:
        pending &= selected | ({'4.3', '4.4', '4.5'} if song else set())
    for group, task in [
        ('4.3 4.4 4.5', 'Skús pôvodný projekt. Posúď, či efekty neprekážajú tvári a či sa návrhy líšia.'),
        ('5.1 5.2 5.3 5.4', 'Pozri tri prechody na F2 pri 300 % a Fit whole. Sleduj okraje, tieň, text a Camera roll.'),
        ('6.1 6.2 6.3', 'Pri vlastných fotkách porovnaj farby kariet a názvy krokov pri Undo.'),
        ('7.1 7.2 7.5 7.6', 'V prehrávači porovnaj Best part 15 s, výrez cez strih, 10 s bez prehratia a živý záznam. Skontroluj zvuk.'),
        ('7.3 7.4', 'Celú A exportuj pri 60 fps v oboch formátoch. Zmeraj čas, skontroluj konce a pri opakovaní zruš druhý export.'),
        ('5.5 10.1', 'Spoj do jedného sledovania celej A s Auto. Sleduj čitateľnosť, rytmus a pohyb v refréne.'),
        ('8.1 8.2', 'Vyskúšaj vlastné V, návrat na fotku a Undo. Sleduj plynulosť.'),
        ('9.1 9.2', 'Pozri strihy so Safe mode a potom so skutočným nastavením Windows. Nastavenie vráť.'),
        ('11.1 11.2 11.3 11.4 11.5 11.6 11.7', 'iPhone so Safari podľa kapitoly 11 vrátane prehratia exportu.'),
        ('11.8 11.9', 'Android s Chromom podľa kapitoly 11.'),
    ]:
        active = [s for s in group.split() if s in pending]
        if active:
            lines.append(f'- **{", ".join(active)}** – {task}')
            pending.difference_update(active)
    for step in sorted(pending):
        lines.append(f'- **{step}** – celý krok podľa pôvodného zoznamu.')
    (folder / 'report.md').write_text('\n'.join(lines) + '\n', encoding='utf-8')


if __name__ == '__main__':
    sys.stdout.reconfigure(encoding='utf-8')
    sys.exit(main())
