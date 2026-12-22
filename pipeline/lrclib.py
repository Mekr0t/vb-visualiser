"""Word-timed lyrics from lrclib.net, used only when they fit the audio.

Records are crowd-sourced and often off by 0.3-1.4 s, so a matching title is not
enough: word starts must line up with what is heard. Everything in a response is
untrusted. Only the title and artist are sent; the audio stays local.
"""
from difflib import SequenceMatcher
import json
import math
import re
import unicodedata
from urllib.parse import urlencode
from urllib.request import Request, urlopen

import numpy as np
import yaml

from .excerpt import LINE_TS, WORD_TS, OFFSET_TAG, parse_lrc
from .media import run

SEARCH_URL = 'https://lrclib.net/api/search'
USER_AGENT = 'lyrics-lookup/1.0'   # generic on purpose: nothing about the user
TIMEOUT = 10                       # an optional lookup must not stall a run
MAX_BYTES = 5_000_000              # 20 full records are a few hundred kB
MAX_YAML, MAX_LINES, MAX_WORDS = 200_000, 2000, 200
DURATION_TOLERANCE = 3.0           # same master; other edits differ by more
MIN_SIMILARITY = 0.6               # spelling differs between transcribers, songs do not overlap this much

# Verification, tuned on one song. Novelty is computed like this and no other way.
RATE, HOP, FFT = 16000, 160, 512   # 10 ms steps, fine enough to see 0.1 s errors
BAND = (300, 4000)                 # where consonants and vowel onsets live, above bass and kick
CLIP = 0.98                        # single huge hits must not decide the score
STEP, REACH = 0.02, 250            # shifts of -5..5 s
NEAR, FAR = 0.2, 0.3               # plausible correction / shifts that serve as the baseline
MIN_Z = 3.0                        # this far above chance, and above every far shift
MIN_WORDS = 30                     # fewer give a noisy score

LONG_GAP = 2.0                     # after this much silence the finished line is cleared

# Suffixes that do not make it another recording. Remix, live etc. stay.
_SAME = r'(?:feat|ft|featuring|remaster|remastered|from|soundtrack|ost)\b'
_BRACKETED = re.compile(r'\s*[(\[][^()\[\]]*\b' + _SAME + r'[^()\[\]]*[)\]]', re.IGNORECASE)
_DASHED = re.compile(r'\s+-\s+(?:[^-]*\b(?:remaster|remastered)\b.*|from\b.*)$', re.IGNORECASE)
_FEATURING = re.compile(r'\s+(?:feat\.?|ft\.?|featuring)\s.*$', re.IGNORECASE)
_OTHER_ARTISTS = re.compile(r'\s*(?:,|;|&|\s(?:feat\.?|ft\.?|featuring)\s).*$', re.IGNORECASE)


# ---------------- identity ----------------

def tidy(name):
    for pattern in (_BRACKETED, _DASHED, _FEATURING):
        name = pattern.sub('', name)
    return name.strip()


def normalise(text):
    text = unicodedata.normalize('NFKD', text).casefold().replace('&', ' and ')
    text = ''.join(c for c in text if not unicodedata.combining(c) and c not in "'’‘`")
    return ' '.join(re.sub(r'[\W_]+', ' ', text).split())


def _tags(path):
    """Embedded metadata as ffmpeg sees it; Ogg keeps it on the audio stream."""
    for extra in ([], ['-map_metadata', '0:s:a:0']):
        try:
            output = run(['-v', 'error', '-i', path, *extra, '-f', 'ffmetadata', 'pipe:1'], timeout=60).stdout
        except Exception:
            continue
        tags = {}
        for line in output.decode('utf-8', errors='replace').splitlines():
            if line.startswith('['):   # chapter or stream sections follow
                break
            key, found, value = line.partition('=')
            if found and not key.startswith(';'):
                tags[key.lower()] = re.sub(r'\\(.)', r'\1', value).strip()
        if tags.get('title') or tags.get('artist'):
            return tags
    return {}


def identify(path, title=None, artist=None):
    """Explicit values, else the file's tags, else an "Artist - Title" filename."""
    if not (title and artist):
        tags = _tags(path)
        title, artist = title or tags.get('title'), artist or tags.get('artist')
    if not (title and artist) and ' - ' in path.stem:
        first, rest = path.stem.split(' - ', 1)
        title, artist = title or rest.strip(), artist or first.strip()
    return title, artist


def search(title, artist):
    query = urlencode({'track_name': tidy(title), 'artist_name': artist})
    request = Request(f'{SEARCH_URL}?{query}', headers={'User-Agent': USER_AGENT})
    with urlopen(request, timeout=TIMEOUT) as response:
        body = response.read(MAX_BYTES + 1)
    if len(body) > MAX_BYTES:
        raise ValueError('Response is too large')
    records = json.loads(body.decode('utf-8'))
    if not isinstance(records, list):
        raise ValueError('Response is not a list of records')
    return [record for record in records[:20] if isinstance(record, dict)]


def _mismatch(record, title, artist, duration):
    """Why this is not the same recording, or None."""
    name, by, length = (record.get(key) for key in ('trackName', 'artistName', 'duration'))
    if not isinstance(name, str) or normalise(tidy(name)) != normalise(tidy(title)) or not normalise(tidy(title)):
        return 'title differs'
    if not isinstance(by, str):
        return 'artist differs'
    full = normalise(by) == normalise(artist)
    primary = normalise(_OTHER_ARTISTS.sub('', by)) == normalise(_OTHER_ARTISTS.sub('', artist))
    if not normalise(artist) or not (full or primary):
        return 'artist differs'
    if not isinstance(length, (int, float)) or not abs(length - duration) <= DURATION_TOLERANCE:
        return 'duration differs'
    if record.get('instrumental'):
        return 'marked instrumental'
    return None


def similarity(first, second):
    """0..1 agreement of two lyric texts, word by word; LRC tags are ignored."""
    def words(text):
        for pattern in (OFFSET_TAG, LINE_TS, WORD_TS, re.compile(r'(?m)^\[[a-z#]+:.*\]\s*$')):
            text = pattern.sub('', text)
        return normalise(text).split()
    return SequenceMatcher(None, words(first), words(second), autojunk=False).ratio()


# ---------------- lyricsfile ----------------

def _clean(text):
    """Text that parseLRC cannot mistake for a timestamp or a new line."""
    text = re.sub(r'[\x00-\x1f\x7f\u2028\u2029\ud800-\udfff]+', ' ', text)
    before = None
    while before != text:   # removing one tag can join another together
        before = text
        for pattern in (OFFSET_TAG, LINE_TS, WORD_TS):
            text = pattern.sub('', text)
    return text


def parse_lyricsfile(source, duration):
    """[{start, end, text, words: [(start, text)]}] in seconds; ValueError if malformed."""
    if not isinstance(source, str) or len(source) > MAX_YAML:
        raise ValueError('No usable lyricsfile')
    try:
        data = yaml.safe_load(source)
    # safe_load leaks KeyError/TypeError/... on bad tags; one broken record must
    # not stop the others from being tried.
    except Exception as error:
        raise ValueError('Lyricsfile is not valid YAML') from error
    if not isinstance(data, dict) or not isinstance(data.get('lines'), list) or len(data['lines']) > MAX_LINES:
        raise ValueError('Lyricsfile has no list of lines')
    metadata = data.get('metadata') if isinstance(data.get('metadata'), dict) else {}

    def number(value, low=0.0):
        if isinstance(value, bool) or not isinstance(value, (int, float)) or not math.isfinite(value) \
                or not low <= value <= (duration + 10) * 1000:
            raise ValueError('Lyricsfile has a bad timestamp')
        return value / 1000

    # Same sign as the LRC [offset:] tag: positive means earlier.
    offset = number(metadata.get('offset_ms') or 0, -10000.0)

    def time(value):
        return number(value) - offset

    lines = []
    for item in data['lines']:
        if not isinstance(item, dict) or not isinstance(item.get('text', ''), str):
            raise ValueError('Lyricsfile has a malformed line')
        raw = item.get('words') or []
        if not isinstance(raw, list) or len(raw) > MAX_WORDS:
            raise ValueError('Lyricsfile has malformed words')
        words = []
        for word in raw:
            if not isinstance(word, dict) or not isinstance(word.get('text'), str):
                raise ValueError('Lyricsfile has a malformed word')
            start, text = time(word.get('start_ms')), _clean(word['text'])
            if text.strip():
                words.append((start, text))
            elif words and text:
                words[-1] = (words[-1][0], words[-1][1] + text)
        start = time(item.get('start_ms'))
        end = None
        if item.get('end_ms') is not None:
            end = time(item['end_ms'])
        elif words and raw[-1].get('end_ms') is not None:
            end = time(raw[-1]['end_ms'])
        if words:
            start = min(start, words[0][0])
            if end is None or end <= words[-1][0]:
                end = words[-1][0] + 1.5
            text = ''.join(word for _, word in words).strip()
        else:
            text = _clean(item.get('text', '')).strip()
        lines.append({'start': start, 'end': end, 'text': text, 'words': words})
    return sorted(lines, key=lambda line: line['start'])


def word_starts(lines):
    return [start for line in lines for start, _ in line['words']]


def to_lrc(lines, shift, duration):
    """Enhanced LRC that parseLRC reads back; blank lines clear finished text."""
    last = max(0.0, duration - 0.05)   # the app rejects lines at or past the end

    def fit(time, floor):
        return min(max(time + shift, floor, 0.0), last)

    def stamp(time):
        ms = int(round(time * 1000))
        return f'{ms//60000:02d}:{ms % 60000 / 1000:06.3f}'

    rows, floor = [], 0.0
    for i, line in enumerate(lines):
        floor = start = fit(line['start'], floor)
        body, reached = '', start
        for time, text in line['words']:
            reached = fit(time, reached)
            body += f'<{stamp(reached)}>{text}'
        rows.append(f"[{stamp(start)}]{body.rstrip() if body else line['text']}")
        if not line['text']:
            continue
        end = line['end']
        final = i + 1 == len(lines)
        if final and end is None:
            end = line['start'] + min(9.0, max(2.0, 1.5 + 0.6*len(line['text'].split())))
        if end is None:
            continue
        following = last if final else fit(lines[i+1]['start'], floor)
        cleared = fit(end, reached)
        if (final and cleared > reached) or following - cleared >= LONG_GAP:
            floor = cleared
            rows.append(f'[{stamp(cleared)}]')
    return '\n'.join(rows) + '\n'


# ---------------- what a lyric text already has ----------------

def _timed_segments(text):
    """(word segments, has real word timings) per sung line, as parseLRC reads them."""
    for raw in re.split(r'\r?\n', text):
        stamps = len(LINE_TS.findall(raw))
        body = LINE_TS.sub('', raw)
        plain = WORD_TS.sub('', body).strip()
        if not stamps or not plain:
            continue
        # Word times are absolute, so a line reused at several stamps has none.
        segments = [s for s in WORD_TS.split(body) if s.strip()] if stamps == 1 else []
        tags = len(WORD_TS.findall(body)) if stamps == 1 else 0
        yield (len(segments) if tags else 0), tags >= min(2, len(plain.split()))


def is_word_timed(text):
    lines = [timed for _, timed in _timed_segments(text)]
    return sum(lines) * 2 > len(lines)


def source_timed_words(text):
    """Words whose time comes from the file rather than from an estimate."""
    return sum(words for words, _ in _timed_segments(text))


# ---------------- verification against the audio ----------------

def novelty(samples):
    """How much new energy appears in the voice band, per 10 ms of 16 kHz mono."""
    padded = np.pad(np.asarray(samples, dtype=np.float32), (FFT//2, FFT))
    frames = np.lib.stride_tricks.sliding_window_view(padded, FFT)[::HOP]
    frequencies = np.fft.rfftfreq(FFT, 1/RATE)
    band = (frequencies > BAND[0]) & (frequencies < BAND[1])
    window = np.hanning(FFT)
    loud = np.concatenate([np.log1p(20*np.abs(np.fft.rfft(frames[i:i+4096]*window, axis=1))[:, band])
                           for i in range(0, len(frames), 4096)])
    rise = np.concatenate([[0.0, 0.0], np.maximum(loud[3:] - loud[:-3], 0).mean(axis=1)])
    return np.minimum(rise / max(np.quantile(rise, CLIP), 1e-9), 1)


def gate(curve, starts):
    """Do the word starts sit on onsets here, rather than anywhere else nearby?

    Never use this on our own estimates: they were snapped to onsets already.
    """
    shifts = np.arange(-REACH, REACH+1) * STEP
    times = np.arange(len(curve)) * HOP / RATE
    scores = np.interp(np.asarray(starts)[None, :] + shifts[:, None], times, curve).mean(axis=1)
    near, far = np.abs(shifts) <= NEAR + 1e-9, np.abs(shifts) > FAR + 1e-9
    spread = scores[far].std()
    if spread < 1e-9:
        return {'z': 0.0, 'far_z': 0.0, 'shift': 0.0, 'accepted': False}
    best = int(np.argmax(np.where(near, scores, -np.inf)))
    z = float((scores[best] - scores[far].mean()) / spread)
    other = float((scores[far].max() - scores[far].mean()) / spread)
    return {'z': round(z, 2), 'far_z': round(other, 2), 'shift': round(float(shifts[best]), 3),
            'accepted': z >= MIN_Z and z > other}


# ---------------- choosing a record ----------------

def word_lyrics(records, title, artist, duration, own_text, load_samples):
    """(LRC or None, chosen candidate or None, what happened to every record).

    load_samples() returns 16 kHz mono; it is only called if a record needs it.
    """
    candidates, seen, curve = [], {}, None
    best = None
    for record in records:
        entry = {'id': record.get('id') if isinstance(record.get('id'), int) else None}
        candidates.append(entry)
        entry['reason'] = _mismatch(record, title, artist, duration)
        if entry['reason']:
            continue
        try:
            lines = parse_lyricsfile(record.get('lyricsfile'), duration)
        except ValueError as error:
            entry['reason'] = str(error)
            continue
        starts = word_starts(lines)
        if len(starts) < MIN_WORDS:
            entry['reason'] = 'too few word timings'
            continue
        if own_text and len(normalise(own_text).split()) >= 5:
            agreement = similarity(own_text, '\n'.join(line['text'] for line in lines))
            if agreement < MIN_SIMILARITY:
                entry['reason'] = f'text differs from --lyrics ({agreement:.2f})'
                continue
        key = tuple(starts)
        if key in seen:
            entry['reason'] = f'same timings as {seen[key]}'
            continue
        seen[key] = entry['id']
        if curve is None:
            curve = novelty(load_samples())
        result = gate(curve, starts)
        entry.update(z=result['z'], shift=result['shift'])
        if not result['accepted']:
            entry['reason'] = 'does not fit the audio'
            continue
        entry['reason'] = 'fits the audio'
        if best is None or result['z'] > best[0]['z']:
            best = entry, lines
    if best is None:
        return None, None, candidates
    chosen, lines = best
    return to_lrc(lines, chosen['shift'], duration), chosen, candidates


def line_lyrics(records, title, artist, duration):
    """(LRC, record id) of the closest line-synced match, or (None, None)."""
    matching = []
    for record in records:
        text = record.get('syncedLyrics')
        if _mismatch(record, title, artist, duration) or not isinstance(text, str) or len(text) > MAX_YAML:
            continue
        if any(line['text'] for line in parse_lrc(text)):
            matching.append(record)
    if not matching:
        return None, None
    record = min(matching, key=lambda r: abs(r['duration'] - duration))
    text = record['syncedLyrics'].encode('utf-8', 'replace').decode('utf-8')   # lone surrogates cannot be saved
    return text, record.get('id') if isinstance(record.get('id'), int) else None
