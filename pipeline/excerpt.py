"""Heuristic choice of the excerpt worth posting. No model calls, deterministic."""
import math
import re

import numpy as np

LINE_TS = re.compile(r'\[([0-9]{1,3}):([0-9]{2})(?:[.:]([0-9]{1,3}))?\]')
WORD_TS = re.compile(r'<[0-9]{1,3}:[0-9]{2}(?:[.:][0-9]{1,3})?>')
OFFSET_TAG = re.compile(r'\[offset:\s*([+-]?[0-9]+)\s*\]', re.IGNORECASE)

# Score weights. Each component is 0..1; only their ranking matters.
W_LYRICS = 0.35      # words that come back are the best chorus evidence there is
W_HOOK_START = 0.10  # the first seconds decide whether a viewer stays
W_REPEAT = 0.20      # musically recurring material; the main signal without lyrics
W_ENERGY = 0.20      # choruses and drops are usually the loud parts
W_DROP = 0.12        # opening on an energy rise is a good hook
W_BOUNDARY = 0.04    # without lyrics: prefer starting where the music changes
W_LENGTH = 0.03      # tie-breaker towards the middle of the allowed range
P_GAP = 0.25         # a long stretch with nothing sung loses the lyric video
P_SILENCE = 0.60     # intro/outro dead air is never worth posting

PRE_ROLL = 0.35      # breath before the first line
POST_ROLL = 0.35     # let the last line ring, never into the next one
FREE_GAP = 4.0       # unsung seconds that are still a normal breathing space
FRAME = 0.1          # analysis frame, seconds
BIN_FRAMES = 5       # similarity works on 0.5 s bins
SEGMENT_BINS = 8     # compare 4 s passages, so single chords do not count
MIN_LAG_BINS = 16    # a passage may only match one at least 8 s away


def parse_lrc(text):
    """Timed lines like parseLRC in js/lyrics/lyrics.js; blank lines mark where singing stops."""
    offset = OFFSET_TAG.search(text)
    offset = int(offset[1]) / 1000 if offset else 0
    lines = []
    for raw in re.split(r'\r?\n', text):
        stamps = list(LINE_TS.finditer(raw))
        if not stamps:
            continue
        body = WORD_TS.sub('', LINE_TS.sub('', raw)).strip()
        for stamp in stamps:
            minutes, seconds, fraction = stamp.groups()
            time = int(minutes)*60 + int(seconds) + int((fraction or '').ljust(3, '0'))/1000
            lines.append({'time': time - offset, 'text': body})
    return sorted(lines, key=lambda line: line['time'])


def _sung_lines(lines, duration):
    """(start, end, normalised text). The LRC has no line ends: take the next
    timestamp, bounded by how long that many words can plausibly be sung."""
    times = sorted({line['time'] for line in lines})
    following = dict(zip(times, times[1:]))
    sung = []
    for line in lines:
        key = ' '.join(re.sub(r'[\W_]+', ' ', line['text'].casefold()).split())
        if not key:
            continue
        longest = min(9.0, max(2.0, 1.5 + 0.6*len(key.split())))
        start = max(0.0, line['time'])
        end = min(line['time'] + longest, following.get(line['time'], math.inf), duration)
        if end > start:
            sung.append((start, end, key))
    return sung


def _unit(rows):
    norm = np.linalg.norm(rows, axis=1, keepdims=True)
    return np.where(norm > 1e-6, rows / np.maximum(norm, 1e-6), 0)


def _features(samples, rate):
    """Per-frame loudness, and per-bin harmony/timbre vectors."""
    hop, size = max(1, round(rate*FRAME)), 4096
    padded = np.pad(np.asarray(samples, dtype=np.float32), (0, size))
    frames = np.lib.stride_tricks.sliding_window_view(padded, size)[:len(samples):hop]
    frequencies = np.fft.rfftfreq(size, 1/rate)
    pitched = np.flatnonzero((frequencies >= 55) & (frequencies <= 2000))
    classes = np.round(12*np.log2(frequencies[pitched]/440)).astype(int) % 12
    to_chroma = np.eye(12)[classes]
    edges = np.searchsorted(frequencies, np.geomspace(40, max(rate/2, 80), 9))
    window = np.hanning(size)
    rms, chroma, bands = [], [], []
    for i in range(0, len(frames), 512):
        block = frames[i:i+512]
        magnitude = np.abs(np.fft.rfft(block*window, axis=1))
        rms.append(np.sqrt(np.mean(np.square(block[:, :hop], dtype=np.float64), axis=1)))
        chroma.append(magnitude[:, pitched] @ to_chroma)
        power = np.pad(np.cumsum(magnitude**2, axis=1), ((0, 0), (1, 0)))
        bands.append(np.log1p(np.maximum(np.diff(power[:, edges], axis=1), 0)))
    rms, chroma, bands = np.concatenate(rms), np.concatenate(chroma), np.concatenate(bands)
    starts = np.arange(0, len(rms), BIN_FRAMES)
    counts = np.diff(np.append(starts, len(rms)))[:, None]
    chroma = _unit(np.add.reduceat(chroma, starts) / counts)
    bands = np.add.reduceat(bands, starts) / counts
    # Remove what the whole song shares (key, mix), or everything looks alike.
    chroma = _unit(chroma - chroma.mean(axis=0))
    bands = _unit((bands - bands.mean(axis=0)) / np.maximum(bands.std(axis=0), 0.5))
    vectors = np.hstack([chroma*math.sqrt(0.7), bands*math.sqrt(0.3)])
    return rms, vectors


def _repetition(vectors):
    """0..1 per bin: how closely its passage recurs elsewhere in the song."""
    count = len(vectors)
    if count < SEGMENT_BINS + MIN_LAG_BINS:
        return np.zeros(count)
    similarity = np.clip(vectors @ vectors.T, 0, 1)
    best = np.zeros(count - SEGMENT_BINS + 1)
    for lag in range(MIN_LAG_BINS, len(best)):
        total = np.concatenate(([0], np.cumsum(np.diagonal(similarity, lag))))
        match = (total[SEGMENT_BINS:] - total[:-SEGMENT_BINS]) / SEGMENT_BINS
        best[:len(match)] = np.maximum(best[:len(match)], match)
        best[lag:lag+len(match)] = np.maximum(best[lag:lag+len(match)], match)
    kernel = np.ones(SEGMENT_BINS)
    return np.convolve(best, kernel) / np.convolve(np.ones(len(best)), kernel)


def _changes(vectors):
    """Times where the next 4 s sound clearly unlike the previous 4 s."""
    count, span = len(vectors), SEGMENT_BINS
    if count < 2*span + 1:
        return []
    total = np.vstack([np.zeros(vectors.shape[1]), np.cumsum(vectors, axis=0)])
    middle = np.arange(span, count - span + 1)
    before = _unit(total[middle] - total[middle-span])
    after = _unit(total[middle+span] - total[middle])
    novelty = 1 - np.sum(before*after, axis=1)
    threshold = max(0.1, float(novelty.mean() + novelty.std()))
    return [float(middle[i]) * BIN_FRAMES*FRAME for i in range(len(novelty))
            if novelty[i] > threshold and novelty[i] == novelty[max(0, i-4):i+5].max()]


def _window_mean(values, step, starts, ends):
    """Mean of a piecewise-constant signal over each [start, end]."""
    total = np.concatenate(([0], np.cumsum(values) * step))
    grid = np.arange(len(total)) * step
    area = np.interp(ends, grid, total) - np.interp(starts, grid, total)
    return area / np.maximum(ends - starts, 1e-9)


def _inside(times, sung):
    """Which times would cut through a sung line."""
    if not sung:
        return np.zeros(len(times), dtype=bool)
    begin, end = np.array([s[0] for s in sung]), np.array([s[1] for s in sung])
    return ((times[:, None] > begin + 1e-6) & (times[:, None] < end - 1e-6)).any(axis=1)


def _windows(duration, shortest, longest, sung, drops, changes):
    """Candidate (start, end) arrays, on musical or lyric boundaries."""
    middle = (shortest + longest) / 2
    if sung:
        begins = sorted({s[0] for s in sung})
        starts = list(drops) + [0.0]
        ends = list(drops) + begins + [duration]
        for begin in begins:
            previous = max((s[1] for s in sung if s[0] < begin), default=0.0)
            starts.append(min(begin, max(begin - PRE_ROLL, previous, 0.0)))
        for _, end, _ in sung:
            upcoming = min((b for b in begins if b >= end - 1e-6), default=duration)
            ends.append(max(end, min(end + POST_ROLL, upcoming)))
    else:
        starts = list(drops) + changes + list(np.arange(0, duration, 1.0))
        ends = list(drops) + changes + [duration]
    starts = np.unique(np.clip(np.round(starts, 3), 0, duration))
    ends = np.unique(np.minimum(np.round(ends, 3), duration))

    def pairs(starts, ends, sung):
        starts = starts[~_inside(starts, sung)]
        ends = ends[~_inside(ends, sung)]
        fixed = np.minimum(np.round(starts[:, None] + [shortest, middle, longest], 3), duration)
        a = np.concatenate([np.repeat(starts, len(ends)), np.repeat(starts, 3)])
        b = np.concatenate([np.tile(ends, len(starts)), fixed.ravel()])
        keep = (b - a >= shortest - 1e-6) & (b - a <= longest + 1e-6)
        keep[keep] = ~_inside(b[keep], sung)
        return a[keep], b[keep]

    a, b = pairs(starts, ends, sung)
    if len(a):
        return a, b, True
    # No window of this length avoids cutting a line; the length limit wins.
    grid = np.append(np.arange(0, duration - shortest, 0.5), duration - shortest)
    a = np.round(np.clip(grid, 0, None), 3)
    return a, np.minimum(np.round(a + shortest, 3), duration), False


def find_excerpts(samples, rate, analysis, lines, min_seconds=15, max_seconds=30, count=3):
    """Ranked, clearly different excerpts with the component scores behind each."""
    duration = float(analysis['duration'])
    if duration <= 0 or not len(samples):
        return []
    rms, vectors = _features(samples, rate)
    sung = _sung_lines(lines or (), duration)
    drops = [d for d in analysis.get('candidate_drops', ()) if 0 <= d['time'] < duration]
    changes = _changes(vectors)
    if duration <= min_seconds:
        starts, ends, aligned = np.array([0.0]), np.array([duration]), True
    else:
        starts, ends, aligned = _windows(duration, min_seconds, min(max_seconds, duration),
                                         sung, [d['time'] for d in drops], changes)
    length = ends - starts
    step, size = FRAME, len(rms)

    low, high, peak = np.quantile(rms, [0.1, 0.9, 0.95])
    mean_rms = _window_mean(rms, step, starts, ends)
    if high - low > 1e-5:
        energy = np.clip((mean_rms - low) / (high - low), 0, 1)
    else:
        energy = np.full(len(starts), 0.5 if high > 1e-4 else 0.0)
    silence = _window_mean((rms < max(1e-4, 0.08*peak)).astype(float), step, starts, ends)
    repeated = np.repeat(_repetition(vectors), BIN_FRAMES)[:size] * (rms >= max(1e-4, 0.08*peak))
    repetition = _window_mean(repeated, step, starts, ends)

    drop = np.zeros(len(starts))
    strongest = max((d['strength'] for d in drops), default=0)
    for d in drops:
        near = np.clip(1 - np.abs(d['time'] - starts)/4, 0, 1)
        drop = np.maximum(drop, near * d['strength'] / max(strongest, 1e-9))

    lyrics = hook = gap = np.zeros(len(starts))
    boundary = np.zeros(len(starts))
    if sung:
        occurrences = {}
        for _, _, key in sung:
            occurrences[key] = occurrences.get(key, 0) + 1
        covered, first = np.zeros(len(starts)), np.full(len(starts), np.inf)
        lyrics, hook = np.zeros(len(starts)), np.zeros(len(starts))
        for begin, end, key in sung:
            # Three occurrences are as convincing as ten.
            value = min(occurrences[key] - 1, 2) / 2
            overlap = np.clip(np.minimum(ends, end) - np.maximum(starts, begin), 0, None)
            lyrics += overlap * value
            opening = (overlap > 0) & (begin < first) & (begin - starts <= 2)
            hook[opening], first[opening] = value, begin
        lyrics = np.clip(lyrics / length, 0, 1)
        quiet_from, longest_gap = 0.0, np.zeros(len(starts))
        for begin, end in [(s[0], s[1]) for s in sorted(sung)] + [(duration, duration)]:
            if begin > quiet_from:
                longest_gap = np.maximum(longest_gap, np.minimum(ends, begin) - np.maximum(starts, quiet_from))
            quiet_from = max(quiet_from, end)
        gap = np.clip((longest_gap - FREE_GAP) / 6, 0, 1)
    else:
        for time in [d['time'] for d in drops] + changes:
            boundary[np.abs(starts - time) <= 0.25] = 1

    target = min(duration, (min_seconds + max_seconds) / 2)
    closeness = np.clip(1 - np.abs(length - target) / max(target, 1e-9), 0, 1)
    score = (W_LYRICS*lyrics + W_HOOK_START*hook + W_REPEAT*repetition + W_ENERGY*energy
             + W_DROP*drop + W_BOUNDARY*boundary + W_LENGTH*closeness
             - P_GAP*gap - P_SILENCE*silence)

    chosen, found = [], []
    # Rounded so equally good repeats resolve to the earliest one.
    for i in np.lexsort((ends, starts, -np.round(score, 3))):
        a, b = float(starts[i]), float(ends[i])
        if any(min(b, d) - max(a, c) > 0.5*min(b-a, d-c) for c, d in chosen):
            continue
        chosen.append((a, b))
        if lyrics[i] >= 0.35 or (not sung and repetition[i] >= 0.75 and energy[i] >= 0.7):
            kind = 'chorus'
        else:
            kind = 'drop' if drop[i] >= 0.4 else 'energy'
        parts = {'lyric_repetition': lyrics, 'hook_start': hook, 'audio_repetition': repetition,
                 'energy': energy, 'drop': drop, 'boundary': boundary,
                 'gap_penalty': gap, 'silence_penalty': silence}
        reasons = {name: round(float(values[i]), 3) for name, values in parts.items()}
        reasons['cuts_no_line'] = bool(aligned) if sung else None
        found.append({'start': a, 'end': b, 'score': round(float(score[i]), 4),
                      'kind': kind, 'reasons': reasons})
        if len(found) == count:
            break
    return found
