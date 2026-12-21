"""Run with python -m unittest pipeline.test_pipeline."""
import json
from pathlib import Path
import tempfile
import unittest
from unittest.mock import Mock
from urllib.error import HTTPError
from urllib.request import urlopen

import numpy as np

from .media import analyse, check_video, moments, run
from .review import critique
from .run import server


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


if __name__ == '__main__':
    unittest.main()
