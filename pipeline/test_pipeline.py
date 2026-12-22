"""Run with python -m unittest pipeline.test_pipeline."""
from contextlib import redirect_stderr, redirect_stdout
import io
import json
from pathlib import Path
import tempfile
import unittest
from unittest.mock import Mock, patch
from urllib.error import HTTPError, URLError
from urllib.request import urlopen

import numpy as np
import yaml

from . import lrclib
from .excerpt import find_excerpts, parse_lrc
from .media import analyse, check_video, moments, run
from .review import critique
from .run import main, parser, resolve_lyrics, server

RATE = 22050
CHORUSES = ((24, 40), (56, 72))


def synthetic_song():
    """Quiet verses around a loud chorus that comes back; silent intro and outro."""
    def chords(notes, level, seconds=16):
        t = np.arange(2*RATE) / RATE
        parts = [sum(np.sin(2*np.pi*f*t) for f in notes[i % len(notes)]) / 3 for i in range(seconds // 2)]
        pulse = 0.6 + 0.4*np.exp(-6*(np.arange(seconds*RATE) / RATE % 0.5))
        return np.concatenate(parts) * pulse * level

    chorus = chords([(349, 440, 523), (392, 494, 587), (440, 523, 659), (330, 392, 494)], 0.8)
    first = chords([(262, 311, 392), (233, 294, 349)], 0.2)
    second = chords([(277, 370, 415), (208, 247, 311)], 0.2)
    silence = np.zeros(8*RATE)
    samples = np.concatenate([silence, first, chorus, second, chorus, silence]).astype(np.float32)
    verses = ['walking home alone', 'the streets are grey', 'nobody calls my name', 'i count the stones']
    later = ['a letter on the floor', 'the kettle starts to cry', 'she never wrote it down', 'another empty page']
    lrc = []
    for begin, words in ((8, verses), (24, ['light it up tonight']*4), (40, later),
                         (56, ['light it up tonight']*4)):
        lrc += [f'[{(begin+4*i)//60:02d}:{(begin+4*i)%60:02d}.00]{text}' for i, text in enumerate(words)]
    return samples, parse_lrc('\n'.join(lrc + ['[01:12.00]']))


def chorus_share(candidate):
    covered = sum(max(0, min(candidate['end'], b) - max(candidate['start'], a)) for a, b in CHORUSES)
    return covered / (candidate['end'] - candidate['start'])


def sung_song(seconds=60):
    """A short tone burst at the start of every made-up word, at irregular times."""
    starts = 3 + np.cumsum(np.random.default_rng(1).uniform(0.25, 1.1, 60))
    starts = np.round(starts[starts < seconds - 6], 3)
    samples = np.zeros(seconds*lrclib.RATE, dtype=np.float32)
    t = np.arange(int(0.12*lrclib.RATE)) / lrclib.RATE
    burst = (np.sin(2*np.pi*900*t) * np.exp(-18*t)).astype(np.float32)
    for start in starts:
        i = int(start*lrclib.RATE)
        samples[i:i+len(burst)] += burst
    return samples, [float(s) for s in starts]


def record(starts, record_id=1, title='Paper Lanterns', artist='The Examples', duration=60, **extra):
    words = [f'word{i} ' for i in range(len(starts))]
    lines = [{'text': ''.join(words[i:i+6]).strip(), 'start_ms': round(starts[i]*1000),
              'words': [{'text': w, 'start_ms': round(s*1000)}
                        for w, s in zip(words[i:i+6], starts[i:i+6])]}
             for i in range(0, len(starts), 6)]
    return dict({'id': record_id, 'trackName': title, 'artistName': artist, 'duration': duration,
                 'instrumental': False, 'syncedLyrics': '[00:03.00] made up line',
                 'lyricsfile': yaml.safe_dump({'version': '1.0', 'lines': lines})}, **extra)


def response(records):
    reply = Mock()
    reply.__enter__ = Mock(return_value=io.BytesIO(json.dumps(records).encode()))
    reply.__exit__ = Mock(return_value=False)
    return reply


class LyricsTests(unittest.TestCase):
    @classmethod
    def setUpClass(cls):
        cls.samples, cls.starts = sung_song()
        cls.curve = lrclib.novelty(cls.samples)

    def setUp(self):
        # No test may reach the network.
        self.urlopen = patch.object(lrclib, 'urlopen', side_effect=URLError('offline')).start()
        self.addCleanup(patch.stopall)
        temp = tempfile.TemporaryDirectory()
        self.addCleanup(temp.cleanup)
        self.temp = Path(temp.name)
        self.song = self.temp / 'The Examples - Paper Lanterns.wav'
        pcm = self.temp / 'song.f32'
        pcm.write_bytes(self.samples.tobytes())
        run(['-y', '-f', 'f32le', '-ar', lrclib.RATE, '-ac', '1', '-i', pcm, self.song])

    def resolve(self, *extra, duration=60):
        return resolve_lyrics(parser().parse_args([str(self.song), *map(str, extra)]), duration)

    def serve(self, *records):
        self.urlopen.side_effect = lambda *a, **k: response(list(records))

    def own(self, text):
        path = self.temp / 'own.lrc'
        path.write_text(text, encoding='utf-8')
        return path

    def line_lrc(self):
        return ''.join(f"[00:{self.starts[i]:06.3f}] " + ' '.join(f'word{j}' for j in range(i, i+6)) + '\n'
                       for i in range(0, 36, 6))

    def test_parsing_rejects_malformed_input(self):
        for source in (None, '', ': [', 'just text', 'lines: 3', 'lines: [1]',
                       'lines: [{text: a}]', 'lines: [{text: a, start_ms: -1}]',
                       'lines: [{text: a, start_ms: true}]', 'lines: [{text: a, start_ms: .nan}]',
                       'lines: [{text: a, start_ms: 1, words: 5}]',
                       'lines: [{text: a, start_ms: 1, words: [x]}]',
                       'lines: [{text: a, start_ms: 1, words: [{text: a}]}]',
                       '!!python/object/apply:os.getcwd []', 'lines: !!bool foo', 'lines: !!int zz', '[' * 5000):
            with self.assertRaises(ValueError, msg=str(source)[:60]):
                lrclib.parse_lyricsfile(source, 60)

    def test_lrc_output_round_trip(self):
        source = yaml.safe_dump({'lines': [
            {'text': 'ignored', 'start_ms': 1000, 'end_ms': 2000, 'words': [
                {'text': 'blue ', 'start_ms': 1000}, {'text': '[00:09.00]kite', 'start_ms': 900}]},
            {'text': 'line only', 'start_ms': 12000},
            {'text': 'last', 'start_ms': 59990, 'end_ms': 63000}]})
        text = lrclib.to_lrc(lrclib.parse_lyricsfile(source, 60), -0.08, 60)
        self.assertEqual(text.splitlines(), [
            '[00:00.920]<00:00.920>blue <00:00.920>kite', '[00:01.920]',
            '[00:11.920]line only', '[00:59.910]last', '[00:59.950]'])
        lines = parse_lrc(text)
        self.assertEqual([line['text'] for line in lines], ['blue kite', '', 'line only', 'last', ''])
        self.assertEqual([line['time'] for line in lines], sorted(line['time'] for line in lines))
        self.assertEqual(lrclib.source_timed_words(text), 2)
        self.assertFalse(lrclib.is_word_timed('[00:01]one two three\n[00:05]<00:05>four five'))
        self.assertTrue(lrclib.is_word_timed(text.splitlines()[0]))

    def test_gate_accepts_only_fitting_timings(self):
        good = lrclib.gate(self.curve, self.starts)
        self.assertTrue(good['accepted'], good)
        self.assertLessEqual(abs(good['shift']), 0.04)
        late = lrclib.gate(self.curve, [s + 0.1 for s in self.starts])
        self.assertTrue(late['accepted'], late)
        self.assertAlmostEqual(late['shift'], good['shift'] - 0.1, places=2)
        for wrong in ([s + 0.5 for s in self.starts], [s - 0.5 for s in self.starts],
                      np.sort(np.random.default_rng(2).uniform(3, 55, len(self.starts)))):
            self.assertFalse(lrclib.gate(self.curve, wrong)['accepted'])
        self.assertFalse(lrclib.gate(np.zeros(6000), self.starts)['accepted'])

    def test_identity_duration_and_text_must_match(self):
        records = [record(self.starts, 1, title='Paper Lanterns (Live)'),
                   record(self.starts, 2, artist='Somebody Else'),
                   record(self.starts, 3, duration=65),
                   record(self.starts, 4, instrumental=True),
                   record(self.starts[:5], 5),
                   record(self.starts, 6, lyricsfile=': ['),
                   record(self.starts, 7)]
        def find(own):
            return lrclib.word_lyrics(records, 'paper lanterns!', 'The Examples', 60, own,
                                      lambda: self.samples)
        text, chosen, candidates = find('[00:01]entirely unrelated words about another subject')
        self.assertIsNone(text)
        self.assertIn('text differs', candidates[-1]['reason'])
        text, chosen, candidates = find(self.line_lrc())
        self.assertEqual(chosen['id'], 7)
        self.assertEqual([c['reason'] for c in candidates[:5]], [
            'title differs', 'artist differs', 'duration differs', 'marked instrumental',
            'too few word timings'])
        for name in ('Paper Lanterns (feat. Guest)', 'PAPER LANTERNS - Remastered 2011'):
            self.assertIsNone(lrclib._mismatch(record(self.starts, title=name, artist='The Examples & Guest'),
                                               'Paper Lanterns', 'The Examples', 61))

    def test_source_order(self):
        wrong = record([s + 0.5 for s in self.starts], 8)
        self.serve(wrong, record(self.starts, 9), record(self.starts, 10))
        text, info = self.resolve()
        self.assertEqual((info['source'], info['record_id']), ('lrclib-words', 9))
        self.assertGreaterEqual(info['z'], lrclib.MIN_Z)
        self.assertEqual([c['reason'] for c in info['candidates']],
                         ['does not fit the audio', 'fits the audio', 'same timings as 9'])
        self.assertTrue(lrclib.is_word_timed(text))
        sent = self.urlopen.call_args.args[0]
        self.assertIn('track_name=Paper+Lanterns&artist_name=The+Examples', sent.full_url)
        self.assertEqual(sent.get_header('User-agent'), lrclib.USER_AGENT)

        path = self.own(self.line_lrc())
        self.assertEqual(self.resolve('--lyrics', path)[1]['source'], 'lrclib-words')
        self.serve(wrong)
        text, info = self.resolve('--lyrics', path)
        self.assertEqual((text, info['source']), (self.line_lrc(), 'file'))
        text, info = self.resolve()
        self.assertEqual((info['source'], info['record_id']), ('lrclib-lines', 8))
        self.assertEqual(text, wrong['syncedLyrics'])

        self.urlopen.reset_mock()
        enhanced = self.own('[00:01]<00:01>blue <00:02>kite')
        self.assertEqual(self.resolve('--lyrics', enhanced)[1]['source'], 'file-words')
        for flag in ('--instrumental', '--no-lrclib'):
            text, info = self.resolve(flag)
            self.assertEqual((text, info['source'], info['skipped']), (None, None, flag))
        self.song = self.song.rename(self.temp / 'untitled.wav')
        self.assertIn('--title and --artist', self.resolve()[1]['skipped'])
        self.urlopen.assert_not_called()
        self.resolve('--title', 'Paper Lanterns', '--artist', 'The Examples')
        self.urlopen.assert_called_once()

    def test_tags_name_the_track(self):
        tagged = self.temp / 'x.mp3'
        run(['-y', '-i', self.song, '-metadata', 'title=Kite; a=b', '-metadata', 'artist=Nobody', tagged])
        self.assertEqual(lrclib.identify(tagged), ('Kite; a=b', 'Nobody'))
        self.assertEqual(lrclib.identify(tagged, 'Mine'), ('Mine', 'Nobody'))

    def test_network_failure_and_bad_response_fall_back(self):
        path = self.own(self.line_lrc())
        text, info = self.resolve('--lyrics', path)
        self.assertEqual((text, info['source']), (self.line_lrc(), 'file'))
        self.assertIn('offline', info['skipped'])
        for body in ({'not': 'a list'}, 'x' * (lrclib.MAX_BYTES + 1)):
            self.urlopen.side_effect = lambda *a, **k: response(body)
            self.assertIn('lookup failed', self.resolve()[1]['skipped'])

    def test_run_saves_the_lyrics_it_used(self):
        self.serve(record(self.starts, 9))
        with redirect_stdout(io.StringIO()):
            code = main([str(self.song), '--analyse-only', '--output', str(self.temp / 'runs')])
        self.assertEqual(code, 0)
        folder, = (self.temp / 'runs').iterdir()
        report = json.loads((folder / 'report.json').read_text(encoding='utf-8'))
        self.assertEqual(report['lyrics_source']['source'], 'lrclib-words')
        self.assertTrue(lrclib.is_word_timed((folder / 'lyrics.lrc').read_text(encoding='utf-8')))


class PipelineTests(unittest.TestCase):
    def setUp(self):
        self.urlopen = patch.object(lrclib, 'urlopen', side_effect=URLError('offline')).start()
        self.addCleanup(patch.stopall)
        self.addCleanup(lambda: self.urlopen.assert_not_called())

    def test_signal_analysis_and_moments(self):
        with tempfile.TemporaryDirectory() as temp:
            path = Path(temp) / 'pulse.wav'
            run(['-y', '-f', 'lavfi', '-i',
                 'sine=frequency=440:duration=8', '-af',
                 'volume=if(lt(mod(t\\,0.5)\\,0.08)\\,1\\,0.05):eval=frame', path])
            data = analyse(path)
            self.assertAlmostEqual(data['duration'], 8, places=1)
            # Autocorrelation legitimately chooses half time on this pulse train.
            self.assertLess(min(abs(data['tempo_bpm']-120), abs(data['tempo_bpm']-60)), 5)
            self.assertTrue(all(np.isfinite(p['brightness_hz']) for p in data['energy_curve']))
            times = moments(data, start=2, end=5)
            self.assertTrue(all(2 < t < 5 for t in times))
            self.assertEqual(times, sorted(set(times)))

    def test_black_silent_video_fails(self):
        with tempfile.TemporaryDirectory() as temp:
            path = Path(temp) / 'bad.mp4'
            run(['-y', '-f', 'lavfi', '-i', 'color=black:s=1080x1920:r=10:d=1',
                 '-f', 'lavfi', '-i', 'anullsrc=r=22050:cl=mono', '-t', '1',
                 '-c:v', 'libx264', '-preset', 'ultrafast', '-c:a', 'aac', path])
            checks = check_video(path, 1)
            self.assertFalse(checks['passed'])
            self.assertFalse(checks['checks']['audio_present_and_audible'])
            self.assertFalse(checks['checks']['no_black_runs'])
            self.assertTrue(checks['checks']['portrait_1080p'])

    def test_server_does_not_expose_private_project_files(self):
        with server({}) as origin:
            with urlopen(origin + '/automation.html') as response:
                self.assertIn(b'js/automation.js', response.read())
            for route in ('/.git/config', '/.env', '/pipeline/run.py', '/js/../.git/config'):
                with self.assertRaises(HTTPError) as caught:
                    urlopen(origin + route)
                caught.exception.close()

    def test_critic_threshold_is_owned_by_code(self):
        client = Mock()
        client.responses.create.return_value = Mock(status='completed', output_text=json.dumps({
            'legibility': 3, 'mood': 5, 'composition': 5, 'notes': ['Text too small']}))
        result = critique(client, 'test-model', {}, {}, [], [], 'preview')
        self.assertFalse(result['passed'])

    def test_lrc_parsing(self):
        lines = parse_lrc('[ti:x]\r\n[offset:+500]\r\n[00:10.5][01:02:25] Hey <00:10.90>you\r\n[00:12.345]\nplain')
        self.assertEqual([line['text'] for line in lines], ['Hey you', '', 'Hey you'])
        for line, expected in zip(lines, (10.0, 11.845, 61.75)):
            self.assertAlmostEqual(line['time'], expected)
        self.assertAlmostEqual(parse_lrc('[offset:-250]\n[00:01]a')[0]['time'], 1.25)

    def test_excerpt_picks_repeated_chorus_without_cutting_lines(self):
        samples, lines = synthetic_song()
        analysis = analyse(None, (samples, RATE))
        found = find_excerpts(samples, RATE, analysis, lines, 15, 20)
        self.assertEqual(found, find_excerpts(samples, RATE, analysis, lines, 15, 20))
        self.assertEqual(found[0]['kind'], 'chorus')
        self.assertGreater(chorus_share(found[0]), 0.75)
        self.assertEqual([c['score'] for c in found], sorted((c['score'] for c in found), reverse=True))
        # Every line here is followed directly by the next, up to 72 s.
        sung = [(line['time'], line['time'] + min(4, 1.5 + 0.6*len(line['text'].split())))
                for line in lines if line['text']]
        for candidate in found:
            self.assertTrue(15 - 1e-6 <= candidate['end'] - candidate['start'] <= 20 + 1e-6)
            self.assertTrue(0 <= candidate['start'] < candidate['end'] <= analysis['duration'])
            for edge in (candidate['start'], candidate['end']):
                self.assertFalse(any(a + 1e-6 < edge < b - 1e-6 for a, b in sung), candidate)
        for i, a in enumerate(found):
            for b in found[i+1:]:
                shared = min(a['end'], b['end']) - max(a['start'], b['start'])
                self.assertLessEqual(shared, 0.5*min(a['end']-a['start'], b['end']-b['start']))

    def test_excerpt_without_lyrics_finds_loud_repeat(self):
        samples, _ = synthetic_song()
        found = find_excerpts(samples, RATE, analyse(None, (samples, RATE)), [], 15, 20)
        self.assertGreater(chorus_share(found[0]), 0.75)

    def test_excerpt_short_and_silent_audio(self):
        for seconds in (0.01, 3, 40):
            samples = np.zeros(int(seconds*RATE), dtype=np.float32)
            analysis = analyse(None, (samples, RATE))
            for lines in ([], [{'time': 1, 'text': 'hello'}]):
                found = find_excerpts(samples, RATE, analysis, lines)
                json.dumps(found, allow_nan=False)
                length = found[0]['end'] - found[0]['start']
                if seconds < 15:
                    self.assertEqual((len(found), length), (1, len(samples)/RATE))
                else:
                    self.assertTrue(15 <= length <= 30)
                self.assertIs(found[0]['reasons']['cuts_no_line'] is None, not lines or seconds < 1)

    def test_excerpt_cli(self):
        with tempfile.TemporaryDirectory() as temp:
            song = Path(temp) / 'tone.wav'
            run(['-y', '-f', 'lavfi', '-i', 'sine=frequency=440:duration=20', song])
            for extra in (['--excerpt', '--from', '0'], ['--excerpt', '--seconds', '5'],
                          ['--excerpt-length', '30', '15'], ['--excerpt-length', '0', '15']):
                with redirect_stderr(io.StringIO()), self.assertRaises(SystemExit):
                    main([str(song), '--analyse-only', '--output', temp, *extra])
            with redirect_stdout(io.StringIO()):
                code = main([str(song), '--analyse-only', '--excerpt', '--excerpt-length', '5', '8',
                             '--output', str(Path(temp) / 'runs')])
            self.assertEqual(code, 0)
            folder, = (Path(temp) / 'runs').iterdir()
            chosen = json.loads((folder / 'analysis.json').read_text(encoding='utf-8'))['excerpts'][0]
            report = json.loads((folder / 'report.json').read_text(encoding='utf-8'))
            self.assertEqual(report['excerpt'], chosen)
            self.assertEqual(report['configuration']['start'], chosen['start'])


if __name__ == '__main__':
    unittest.main()
