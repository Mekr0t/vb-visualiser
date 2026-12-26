"""Director/Critic contracts and bounded preview orchestration, without API calls."""
from contextlib import ExitStack, redirect_stdout
import io
import json
from pathlib import Path
import tempfile
import unittest
from unittest.mock import Mock, patch

import numpy as np

from pipeline.media import moments
from pipeline.review import CRITIC_SCHEMA, critique, direct, request, validate_reply
from pipeline.run import ROOT, main


class ReviewTests(unittest.TestCase):
    def client(self, value=None, *, status='completed', text=None):
        client = Mock()
        client.responses.create.return_value = Mock(
            status=status, output_text=json.dumps(value) if text is None else text)
        return client

    def test_bad_critic_replies_fail_closed(self):
        good = {'legibility': 4, 'mood': 5, 'composition': 4, 'notes': []}
        for bad in [dict(good, legibility=6), dict(good, mood=True),
                    dict(good, composition=float('nan')), dict(good, passed=True),
                    dict(good, notes='approve'), {'legibility': 5}, []]:
            with self.subTest(reply=bad), self.assertRaises(ValueError):
                request(self.client(bad), 'fake', 'critic', {}, CRITIC_SCHEMA)
        for client in (self.client(good, status='incomplete'), self.client(text='')):
            with self.assertRaises(RuntimeError):
                request(client, 'fake', 'critic', {}, CRITIC_SCHEMA)

    def test_director_contract(self):
        schema = {'type': 'object', 'additionalProperties': False,
                  'required': ['theme', 'lyrSize', 'flash', 'lyrColor'], 'properties': {
                      'theme': {'type': 'string', 'enum': ['studio', 'neon']},
                      'lyrSize': {'type': 'number', 'minimum': 70, 'maximum': 140},
                      'flash': {'type': 'boolean'},
                      'lyrColor': {'type': 'string', 'pattern': '^#[0-9a-fA-F]{6}$'}}}
        good = {'theme': 'neon', 'lyrSize': 100, 'flash': False, 'lyrColor': '#FFFFFF'}
        for bad in [dict(good, theme='invented'), dict(good, lyrSize=141),
                    dict(good, lyrSize=True), dict(good, lyrSize=float('nan')),
                    dict(good, flash=1), dict(good, lyrColor='red'), dict(good, wmText='extra')]:
            with self.subTest(reply=bad), self.assertRaises(ValueError):
                validate_reply(bad, schema)
        client = self.client(good)
        chosen = direct(client, 'director', {}, {'lyrics': []}, schema, ROOT / 'assets/og.png',
                        previous=good, notes=['Increase contrast'], render_range={'start': 30, 'end': 45})
        self.assertEqual(chosen, good)
        call = client.responses.create.call_args.kwargs
        self.assertFalse(call['store'])
        self.assertEqual(len(call['input']), 1)
        self.assertNotIn('previous_response_id', call)
        content = call['input'][0]['content']
        self.assertEqual(content[1]['type'], 'input_image')
        payload = json.loads(content[0]['text'])
        self.assertEqual(payload['render_range'], {'start': 30, 'end': 45})
        self.assertEqual(payload['revision_notes'], ['Increase contrast'])

    def test_critic_requires_real_frames_and_labels_cover(self):
        client = self.client({'legibility': 4, 'mood': 4, 'composition': 4, 'notes': []})
        for frames, times in [([], []), ([ROOT / 'assets/og.png'], []), ([ROOT / 'assets/og.png'], [float('nan')])]:
            with self.assertRaises(ValueError):
                critique(client, 'critic', {}, {}, frames, times, 'preview')
        client.responses.create.assert_not_called()
        result = critique(client, 'critic', {}, {}, [ROOT / 'assets/og.png'], [12], 'preview', cover=ROOT / 'assets/og.png')
        self.assertTrue(result['passed'])
        content = client.responses.create.call_args.kwargs['input'][0]['content']
        self.assertEqual(len(content), 3)
        self.assertTrue(json.loads(content[0]['text'])['reference_cover'])

    def test_moments_cover_excerpt_lyrics_energy_and_timeline(self):
        data = {'duration': 120, 'candidate_drops': [
            {'time': t, 'strength': 1} for t in range(31, 48, 2)],
            'energy_curve': [{'time': 45, 'energy': 1}, {'time': 82, 'energy': 0.01}]}
        lines = [{'time': 1, 'text': 'longest but outside excerpt ' * 10}, {'time': 10, 'text': ''},
                 {'time': 60, 'text': 'Longest visible line'}, {'time': 70, 'text': 'Short'}]
        selected = moments(data, lines, start=30, end=90)
        self.assertEqual(len(selected), 8)
        self.assertIn(60.4, selected)
        self.assertIn(82, selected)
        self.assertIn(45, selected)
        self.assertTrue(all(30 < t < 90 for t in selected))
        # A line already active at the in-point also needs to be considered.
        selected = moments(dict(data, candidate_drops=[], energy_curve=[]),
                           [{'time': 25, 'text': 'Already singing'}, {'time': 35, 'text': ''}],
                           start=30, end=40)
        self.assertTrue(any(30 < t < 31 for t in selected))


class PreviewLoopTests(unittest.TestCase):
    def run_preview(self, reviews, *, preview_only=True):
        with tempfile.TemporaryDirectory() as temp, ExitStack() as stack:
            stack.enter_context(patch.dict('os.environ', {'OPENAI_API_KEY': 'test-only-not-a-real-key'}))
            stack.enter_context(patch('pipeline.run.decode', return_value=(np.zeros(1), 1)))
            analysis = {'duration': 12, 'candidate_drops': [], 'energy_curve': []}
            stack.enter_context(patch('pipeline.run.analyse', return_value=analysis))
            stack.enter_context(patch('pipeline.run.find_excerpts', return_value=[]))
            info = dict.fromkeys(('source', 'title', 'artist', 'release', 'url', 'skipped'))
            stack.enter_context(patch('pipeline.run.resolve_cover', return_value=(None, info)))
            # No sockets, browsers, model calls, recording, or source audio processing.
            service = stack.enter_context(patch('pipeline.run.server'))
            service.return_value.__enter__.return_value = 'http://local.invalid'
            pw = stack.enter_context(patch('playwright.sync_api.sync_playwright'))
            browser = pw.return_value.__enter__.return_value.chromium.launch.return_value
            page = browser.new_page.return_value
            schema = {'properties': {'lyrics': {'type': 'boolean'},
                      'theme': {'type': 'string', 'enum': ['studio', 'auto']}, 'artBg': {'type': 'boolean'}}}
            def evaluate(source, arg=None):
                if source == 'pipeline.schema()':
                    return schema
                if 'pipeline.preview(' in source:
                    return arg + 0.01
                if 'toDataURL' in source:
                    return 'cG5n'  # opaque frame bytes; Critic is replaced below
            page.evaluate.side_effect = evaluate
            track = {'title': 'Demo', 'lyrics': [], 'onsets': {}, 'synced': False, 'fullyTimedLines': 0}
            stack.enter_context(patch('pipeline.run.load_track', return_value=track))
            stack.enter_context(patch('openai.OpenAI'))
            director = stack.enter_context(patch('pipeline.review.direct', return_value={'theme': 'studio'}))
            critic = stack.enter_context(patch('pipeline.review.critique', side_effect=reviews))
            capture = stack.enter_context(patch('pipeline.run.capture'))
            with redirect_stdout(io.StringIO()):
                code = main([str(ROOT / 'demo/track.wav'), '--instrumental', '--model', 'fake',
                             '--output', temp, '--no-cover-lookup', '--no-lrclib',
                             *(['--preview-only'] if preview_only else [])])
            folder = next(Path(temp).iterdir())
            report = json.loads((folder / 'report.json').read_text(encoding='utf-8'))
            capture.assert_not_called()
            manifest = json.loads(next(folder.glob('attempt-1/preview-1/frames.json')).read_text())
            self.assertEqual(len(manifest), 8)
            self.assertAlmostEqual(manifest[0]['time'] - manifest[0]['target_time'], 0.01)
            patches = [args[0] for args, _ in page.evaluate.call_args_list if 'pipeline.settings(' in args[0]]
            self.assertTrue(all('replace:true' in source for source in patches))
            return code, report, director, critic

    def test_three_failed_previews_never_render(self):
        failed = {'passed': False, 'notes': ['Unclear text']}
        code, report, director, critic = self.run_preview([failed] * 3, preview_only=False)
        self.assertEqual((code, report['status']), (2, 'needs-a-look'))
        self.assertEqual(director.call_count, 3)
        self.assertEqual(critic.call_count, 3)
        self.assertEqual(len(report['attempts'][0]['preview_rounds']), 3)
        self.assertEqual(len(report['attempts']), 1)
        self.assertIn('Preview revision cap reached', report['reason'])
        self.assertEqual(director.call_args.args[-1], failed['notes'])

    def test_failed_then_approved_preview_revises_and_stops(self):
        code, report, director, critic = self.run_preview([
            {'passed': False, 'notes': ['Increase contrast']}, {'passed': True, 'notes': []}])
        self.assertEqual((code, report['status']), (0, 'preview-approved'))
        self.assertEqual(director.call_count, 2)
        self.assertEqual(critic.call_count, 2)
        self.assertEqual(director.call_args.args[-1], ['Increase contrast'])
        self.assertEqual(director.call_args.kwargs['render_range'], {'start': 0, 'end': 12})


if __name__ == '__main__':
    unittest.main()
