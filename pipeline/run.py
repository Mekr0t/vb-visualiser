"""Run with: python -m pipeline.run song.mp3 --lyrics song.lrc --model MODEL"""
import argparse
import base64
from contextlib import contextmanager
from datetime import datetime, timezone
import hashlib
from http.server import SimpleHTTPRequestHandler, ThreadingHTTPServer
import json
import math
import mimetypes
import os
from pathlib import Path
import shutil
import sys
import threading
from urllib.parse import urlparse

from . import lrclib
from .excerpt import find_excerpts, parse_lrc
from .media import decode, analyse, moments, encode, mux_offline, check_video, extract_frames

ROOT = Path(__file__).resolve().parents[1]


def write_json(path, value):
    path.write_text(json.dumps(value, indent=2, ensure_ascii=False, allow_nan=False), encoding='utf-8')


def load_track(page, payload):
    return page.evaluate('''p => Promise.race([
        pipeline.load(p), new Promise((_,reject) =>
            setTimeout(() => reject(new Error('Track preparation timed out')), 120000))
    ])''', payload)


@contextmanager
def server(inputs):
    # Loopback only. Expose exact input files and app assets, never the project
    # directory wholesale (which can contain .env, .git and private run data).
    class Handler(SimpleHTTPRequestHandler):
        def log_message(self, *_):
            pass

        def do_HEAD(self):
            self.send_error(405)

        def do_GET(self):
            route = urlparse(self.path).path
            source = inputs.get(route)
            if route == '/automation.html':
                content = (ROOT / 'index.html').read_text(encoding='utf-8').replace(
                    'src="js/main.js"', 'src="js/automation.js"').encode()
                mime = 'text/html'
            elif source:
                content = source.read_bytes()
                mime = mimetypes.guess_type(source)[0] or 'application/octet-stream'
            else:
                candidate = (ROOT / route.lstrip('/')).resolve()
                allowed = any(candidate.is_relative_to(ROOT / folder) for folder in ('js', 'css'))
                if not allowed or not candidate.is_file():
                    self.send_error(404)
                    return
                content = candidate.read_bytes()
                mime = 'text/javascript' if candidate.suffix == '.js' else mimetypes.guess_type(candidate)[0]
            self.send_response(200)
            self.send_header('Content-Type', mime or 'application/octet-stream')
            self.send_header('Content-Length', str(len(content)))
            self.end_headers()
            self.wfile.write(content)

    service = ThreadingHTTPServer(('127.0.0.1', 0), Handler)
    thread = threading.Thread(target=service.serve_forever, daemon=True)
    thread.start()
    try:
        yield f'http://127.0.0.1:{service.server_port}'
    finally:
        service.shutdown()
        service.server_close()
        thread.join()


FPS = 30


def resolve_lyrics(args, duration):
    """(LRC text or None, where it came from). The lookup never aborts a run."""
    info = {'source': None, 'record_id': None, 'z': None, 'shift': None,
            'candidates': [], 'skipped': None}
    if args.instrumental:
        info['skipped'] = '--instrumental'
        return None, info
    own = args.lyrics.read_text(encoding='utf-8-sig', errors='replace') if args.lyrics else None
    if own and lrclib.is_word_timed(own):
        info.update(source='file-words', skipped='--lyrics is already word-timed')
        return own, info
    records = []
    try:
        if args.no_lrclib:
            info['skipped'] = '--no-lrclib'
        else:
            title, artist = lrclib.identify(args.song, args.title, args.artist)
            if not (title and artist):
                info['skipped'] = 'title/artist unknown; pass --title and --artist'
            else:
                records = lrclib.search(title, artist)
                text, chosen, info['candidates'] = lrclib.word_lyrics(
                    records, title, artist, duration, own,
                    lambda: decode(args.song, lrclib.RATE)[0])
                if text:
                    info.update(source='lrclib-words', record_id=chosen['id'],
                                z=chosen['z'], shift=chosen['shift'])
                    return text, info
                if not own:
                    text, record_id = lrclib.line_lyrics(records, title, artist, duration)
                    if text:
                        info.update(source='lrclib-lines', record_id=record_id)
                        return text, info
    except Exception as error:
        info['skipped'] = f'lookup failed: {type(error).__name__}: {error}'
    if own:
        info['source'] = 'file'
    return own, info


def describe_lyrics(info):
    text = f"Lyrics: {info['source'] or 'none'}"
    if info['record_id'] is not None:
        text += f" (record {info['record_id']}"
        text += f", z {info['z']}, shift {info['shift']:+.2f}s)" if info['z'] is not None else ')'
    if info['skipped']:
        text += f"; LRCLIB not used: {info['skipped']}"
    elif info['source'] != 'lrclib-words':
        text += '; no LRCLIB word timings fit this audio'
    return text


def parser():
    p = argparse.ArgumentParser(description=__doc__)
    p.add_argument('song', type=Path)
    p.add_argument('--lyrics', type=Path, help='Synced LRC; plain text cannot pass the timing gate')
    p.add_argument('--cover', type=Path)
    p.add_argument('--title')
    p.add_argument('--artist')
    p.add_argument('--no-lrclib', action='store_true', help='Do not look lyrics up on lrclib.net')
    p.add_argument('--instrumental', action='store_true', help='Explicitly waive lyric gates')
    p.add_argument('--model', default=os.getenv('OPENAI_MODEL'), help='Vision + structured-output capable model')
    p.add_argument('--critic-model', default=os.getenv('OPENAI_CRITIC_MODEL'))
    p.add_argument('--no-ai', action='store_true', help='Manual review only; never marks a video approved')
    p.add_argument('--settings', type=Path, help='Initial settings JSON, validated by the browser')
    p.add_argument('--preview-only', action='store_true')
    p.add_argument('--analyse-only', action='store_true')
    p.add_argument('--output', type=Path, default=ROOT / 'runs')
    p.add_argument('--preview-rounds', type=int, choices=range(1, 4), default=3)
    p.add_argument('--render-attempts', type=int, choices=range(1, 4), default=2)
    p.add_argument('--min-onset-coverage', type=float, default=0.6)
    p.add_argument('--from', dest='start', type=float, help='Render start in seconds; default 0')
    p.add_argument('--seconds', type=float, help='Render a short excerpt for development')
    p.add_argument('--excerpt', action='store_true', help='Pick the excerpt automatically and render only that')
    p.add_argument('--excerpt-length', type=float, nargs=2, default=[15, 30], metavar=('MIN', 'MAX'),
                   help='Excerpt candidate length in seconds; default 15 30')
    p.add_argument('--render', choices=('offline', 'realtime'), default='offline',
                   help='offline: deterministic frame stepping (default); realtime: MediaRecorder capture')
    p.add_argument('--seed', type=int, default=1, help='Random seed for offline effects')
    p.add_argument('--headless', action='store_true', help='Default is a visible dedicated browser')
    p.add_argument('--browser-channel', choices=('chrome', 'msedge'),
                   help='Use an installed browser instead of Playwright Chromium')
    return p


def main(argv=None):
    args = parser().parse_args(argv)
    for path in (args.song, args.lyrics, args.cover, args.settings):
        if path and not path.is_file():
            parser().error(f'File does not exist: {path}')
    if not 0 <= args.min_onset_coverage <= 1:
        parser().error('--min-onset-coverage must be 0..1')
    if args.excerpt and (args.start is not None or args.seconds is not None):
        parser().error('--excerpt cannot be combined with --from or --seconds')
    shortest, longest = args.excerpt_length
    if not (0 < shortest <= longest and math.isfinite(longest)):
        parser().error('--excerpt-length needs 0 < MIN <= MAX')
    if args.start is None:
        args.start = 0
    if not args.analyse_only and not args.no_ai and (not args.model or not os.getenv('OPENAI_API_KEY')):
        parser().error('Set OPENAI_API_KEY and --model (or OPENAI_MODEL), or use --no-ai')
    run_id = datetime.now(timezone.utc).strftime('%Y%m%dT%H%M%S') + '-' + os.urandom(3).hex()
    folder = args.output.resolve() / run_id
    folder.mkdir(parents=True)
    report = {'status': 'running', 'run_id': run_id, 'render': {'mode': args.render},
        'attempts': [], 'warnings': [
        'Preview animation history is approximate; final frames are extracted from the actual video.',
        'Onset coverage is a heuristic, not proof of accurate lyric synchronization.',
        'Motion taste and exact lyric synchronization still need human review.'],
        'configuration': {k: str(v) if isinstance(v, Path) else v for k, v in vars(args).items()}}
    try:
        with args.song.open('rb') as source:
            report['song_sha256'] = hashlib.file_digest(source, 'sha256').hexdigest()
        print('Analysing audio...', flush=True)
        audio = decode(args.song)
        analysis = analyse(args.song, audio)
        text, source = resolve_lyrics(args, analysis['duration'])
        report['lyrics_source'] = source
        print(describe_lyrics(source), flush=True)
        if source['source'] == 'lrclib-lines':
            report['warnings'].append('Lyrics are line-synced from LRCLIB; their timing is unverified.')
        lyrics_file = None
        if text:
            lyrics_file = folder / 'lyrics.lrc'
            lyrics_file.write_text(text, encoding='utf-8')
        lines = parse_lrc(text) if text else []
        analysis['excerpts'] = find_excerpts(*audio, analysis, lines, shortest, longest)
        write_json(folder / 'analysis.json', analysis)
        end = min(analysis['duration'], args.start + args.seconds) if args.seconds else analysis['duration']
        if args.excerpt:
            chosen = report['excerpt'] = analysis['excerpts'][0]
            args.start, end = chosen['start'], chosen['end']
            report['configuration'].update(start=args.start, seconds=end-args.start)
            print(f"Excerpt {args.start:.1f}-{end:.1f}s ({chosen['kind']})", flush=True)
        if not 0 <= args.start < end or (args.seconds is not None and args.seconds <= 0):
            raise ValueError('Render range must have positive duration within the song')
        if args.analyse_only:
            report['status'] = 'analysed'
            return 0
        from playwright.sync_api import sync_playwright
        client = None
        if not args.no_ai:
            from openai import OpenAI
            client = OpenAI(timeout=90, max_retries=1)
        from .review import direct, critique
        inputs = {'/input/song' + args.song.suffix: args.song.resolve()}
        for name, path in (('lyrics', lyrics_file), ('cover', args.cover)):
            if path:
                inputs['/input/' + name + path.suffix] = path.resolve()
        load = {'song': next(iter(inputs)), 'name': args.song.name, 'lyrics': None, 'cover': None,
                'title': args.title, 'artist': args.artist, 'instrumental': args.instrumental}
        for name, path in (('lyrics', lyrics_file), ('cover', args.cover)):
            if path:
                load[name] = '/input/' + name + path.suffix
        with server(inputs) as origin, sync_playwright() as pw:
            browser = pw.chromium.launch(headless=args.headless, channel=args.browser_channel, args=[
                '--autoplay-policy=no-user-gesture-required', '--disable-background-timer-throttling',
                '--disable-renderer-backgrounding', '--disable-backgrounding-occluded-windows'])
            try:
                page = browser.new_page(accept_downloads=True, viewport={'width': 1500, 'height': 1000})
                page.set_default_timeout(30000)
                page.goto(origin + '/automation.html', wait_until='domcontentloaded')
                page.wait_for_function('!!window.pipeline')
                page_errors = []
                page.on('pageerror', lambda error: page_errors.append(str(error)))
                track = load_track(page, load)
                # Preserve embedded artwork for the Director too, not only for rendering.
                cover = args.cover
                if not cover and (track.get('cover') or '').startswith('data:'):
                    header, encoded = track['cover'].split(',', 1)
                    cover = folder / ('cover.png' if 'png' in header else 'cover.jpg')
                    cover.write_bytes(base64.b64decode(encoded))
                track.pop('cover', None)
                track['instrumental'] = args.instrumental
                write_json(folder / 'track.json', track)
                stats = track['onsets']
                eligible = stats.get('eligibleWords', 0)
                coverage = stats.get('assignedWords', 0) / eligible if eligible else None
                # Words timed by the lyrics file are never estimated or snapped, so
                # they count as covered; estimates still need an onset each.
                timed = lrclib.source_timed_words(text) if text else 0
                total = timed + eligible
                covered = (timed + stats.get('assignedWords', 0)) / total if total else 0
                report['word_timing'] = {'from_lyrics': timed, 'estimated': eligible,
                                         'estimated_on_onsets': stats.get('assignedWords', 0)}
                lyric_checks = {'synced_lyrics': args.instrumental or track['synced'],
                    'onset_coverage': args.instrumental or (total > 0 and covered >= args.min_onset_coverage)}
                report['lyric_checks'] = lyric_checks
                report['onset_coverage'] = coverage
                if not all(lyric_checks.values()):
                    report['status'] = 'needs-a-look'
                    report['reason'] = 'Lyric preparation failed; visual revisions cannot fix lyric timing.'
                    return 2
                schema = page.evaluate('pipeline.schema()')
                settings = json.loads(args.settings.read_text(encoding='utf-8')) if args.settings else None
                notes = None
                times = moments(analysis, track['lyrics'], start=args.start, end=end)
                for attempt in range(args.render_attempts):
                    attempt_dir = folder / f'attempt-{attempt+1}'
                    attempt_dir.mkdir()
                    entry = {'preview_rounds': []}
                    report['attempts'].append(entry)
                    preview_pass = False
                    for revision in range(args.preview_rounds):
                        stage = attempt_dir / f'preview-{revision+1}'
                        stage.mkdir()
                        print(f'Preview {attempt+1}.{revision+1}...', flush=True)
                        if client and not (attempt == revision == 0 and settings is not None):
                            settings = direct(client, args.model, analysis, track, schema, cover, settings, notes)
                        elif settings is None:
                            settings = {'theme': 'auto' if cover else 'studio', 'lyrFont': 'system',
                                        'lyrOutline': 80, 'flash': False, 'shake': False}
                        settings = dict(settings, lyrics=not args.instrumental)
                        page.evaluate('s => pipeline.settings(s)', settings)
                        write_json(stage / 'settings.json', settings)
                        frames, actual_times = [], []
                        for i, time in enumerate(times):
                            actual_times.append(page.evaluate('t => pipeline.preview(t)', time))
                            path = stage / f'{i:02d}-{time:.3f}.png'
                            # Native 1080x1920 pixels, independent of CSS phone scaling.
                            data = page.evaluate("document.getElementById('cv').toDataURL('image/png').split(',')[1]")
                            path.write_bytes(base64.b64decode(data))
                            frames.append(path)
                        review = critique(client, args.critic_model or args.model, analysis, track,
                                          frames, actual_times, 'preview') if client else {
                                              'passed': False, 'notes': ['AI review skipped; requires human review.']}
                        write_json(stage / 'review.json', review)
                        entry['preview_rounds'].append(review)
                        notes = review['notes']
                        preview_pass = review['passed']
                        if preview_pass or not client:
                            break
                    if args.preview_only:
                        report['status'] = 'preview-approved' if preview_pass else 'needs-a-look'
                        return 0 if preview_pass else 2
                    if client and not preview_pass:
                        report['status'] = 'needs-a-look'
                        report['reason'] = 'Preview revision cap reached; full render skipped.'
                        return 2
                    # Fresh renderer state before the take, no preview trails/history.
                    page.reload(wait_until='domcontentloaded')
                    page.wait_for_function('!!window.pipeline')
                    load_track(page, load)
                    page.evaluate('s => pipeline.settings(s)', settings)
                    video = attempt_dir / 'video.mp4'
                    span = {'from': args.start, 'to': end, 'fps': FPS}
                    entry['render'] = {'mode': args.render}
                    if args.render == 'offline':
                        print(f'Rendering {end-args.start:.1f}s offline...', flush=True)
                        # Generous: slow software rendering must not abort a full song.
                        limit = int(120 + (end-args.start)*20) * 1000
                        with page.expect_download(timeout=limit) as download:
                            # evaluate() has no timeout of its own.
                            stats = page.evaluate('''([p, ms]) => Promise.race([
                                pipeline.renderOffline(p), new Promise((_,reject) =>
                                    setTimeout(() => reject(new Error('Offline render timed out')), ms))
                            ])''', [dict(span, seed=args.seed), limit])
                        entry['render'].update(seed=args.seed, frames=stats['frames'],
                                               wall_seconds=round(stats['wallSeconds'], 2))
                        report['render'] = entry['render']
                        print(f"Rendered {stats['frames']} frames in {stats['wallSeconds']:.1f}s", flush=True)
                    else:
                        print(f'Recording {end-args.start:.1f}s in real time...', flush=True)
                        with page.expect_download(timeout=int((end-args.start+45)*1000)) as download:
                            page.evaluate('p => pipeline.record(p)', span)
                    artifact = download.value
                    raw = attempt_dir / ('capture' + Path(artifact.suggested_filename).suffix)
                    artifact.save_as(raw)
                    print('Encoding and checking the complete video...', flush=True)
                    if args.render == 'offline':
                        entry['mux'] = mux_offline(raw, args.song.resolve(), video, args.start, end-args.start, FPS)
                    else:
                        encode(raw, video)
                    report['video'] = str(video)
                    hard = check_video(video, end-args.start)
                    hard['browser_errors'] = list(page_errors)
                    hard['passed'] = hard['passed'] and not page_errors
                    entry['hard_checks'] = hard
                    write_json(attempt_dir / 'hard-checks.json', hard)
                    final_times = [t-args.start for t in times]
                    frames = extract_frames(video, final_times, attempt_dir / 'final-frames')
                    review = critique(client, args.critic_model or args.model, analysis, track,
                                      frames, times, 'encoded video') if client else {
                                          'passed': False, 'notes': ['AI review skipped; requires human review.']}
                    write_json(attempt_dir / 'final-review.json', review)
                    entry['final_review'] = review
                    if hard['passed'] and review['passed']:
                        destination = folder / 'approved'
                        destination.mkdir()
                        shutil.copy2(video, destination / 'video.mp4')
                        report['video'] = str(destination / 'video.mp4')
                        report['status'] = 'approved'
                        return 0
                    if not client or not hard['passed']:
                        # Media/renderer failures need a code fix, not new colours.
                        break
                    notes = review['notes']
                report['status'] = 'needs-a-look'
                return 2
            finally:
                browser.close()
    except Exception as error:
        report['status'] = 'needs-a-look'
        report['error'] = f'{type(error).__name__}: {error}'
        print(report['error'], file=sys.stderr)
        return 2
    finally:
        if report['status'] == 'needs-a-look':
            review_dir = folder / 'needs-a-look'
            review_dir.mkdir(exist_ok=True)
            video = report.get('video')
            if video:
                shutil.copy2(video, review_dir / 'video.mp4')
                report['video'] = str(review_dir / 'video.mp4')
            write_json(review_dir / 'report.json', report)
        write_json(folder / 'report.json', report)
        print(f"{report['status']}: {folder}", flush=True)


if __name__ == '__main__':
    raise SystemExit(main())
