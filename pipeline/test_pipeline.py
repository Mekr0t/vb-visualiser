"""Run with python -m unittest pipeline.test_pipeline."""
from contextlib import redirect_stderr, redirect_stdout
import io
import json
from pathlib import Path
import tempfile
import unittest
from unittest.mock import Mock
from urllib.error import HTTPError
from urllib.request import urlopen

import numpy as np

from .excerpt import find_excerpts, parse_lrc
from .media import analyse, check_video, moments, run
from .review import critique
from .run import main, server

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


class PipelineTests(unittest.TestCase):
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
