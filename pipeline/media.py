"""Signal processing and encoded-media checks. No model calls."""
import re
import shutil
import subprocess
from pathlib import Path

import numpy as np


def ffmpeg():
    binary = shutil.which('ffmpeg')
    if binary:
        return binary
    import imageio_ffmpeg
    return imageio_ffmpeg.get_ffmpeg_exe()


def run(args, timeout=600):
    result = subprocess.run([ffmpeg(), '-hide_banner', '-nostdin', *map(str, args)],
                            capture_output=True, timeout=timeout)
    if result.returncode:
        raise RuntimeError(result.stderr.decode(errors='replace')[-4000:])
    return result


def decode(path, rate=22050):
    result = run(['-v', 'error', '-i', path, '-vn', '-ac', '1', '-ar', rate,
                  '-f', 'f32le', 'pipe:1'])
    samples = np.frombuffer(result.stdout, dtype='<f4')
    if not len(samples) or not np.isfinite(samples).all():
        raise ValueError('Audio is empty or contains non-finite samples')
    return samples, rate


def analyse(path, audio=None):
    """audio: an already decoded (samples, rate) of the same file."""
    samples, rate = audio or decode(path)
    duration = len(samples) / rate
    # FFT windows at 20 Hz; aggregate to half-second bins for the Director.
    hop, size = rate // 20, 2048
    padded = np.pad(samples, (0, size))
    times, rms, brightness, flux = [], [], [], []
    window = np.hanning(size)
    frequencies = np.fft.rfftfreq(size, 1 / rate)
    previous = np.zeros(size // 2 + 1)
    for start in range(0, len(samples), hop):
        block = padded[start:start + size]
        spectrum = np.abs(np.fft.rfft(block * window))
        times.append(start / rate)
        rms.append(float(np.sqrt(np.mean(block * block))))
        brightness.append(float(np.sum(spectrum * frequencies) / max(spectrum.sum(), 1e-9)))
        flux.append(float(np.maximum(spectrum - previous, 0).sum()))
        previous = spectrum
    envelope = np.array(flux)
    centered = envelope - envelope.mean()
    nfft = 1 << (2*len(centered)-1).bit_length()
    spectrum = np.fft.rfft(centered, nfft)
    corr = np.fft.irfft(spectrum * np.conj(spectrum), nfft)[:len(centered)]
    lo, hi = int(20 * 60 / 200), min(len(corr)-1, int(20 * 60 / 60))
    lag = lo + int(np.argmax(corr[lo:hi+1])) if hi >= lo else 0
    tempo = round(60 * 20 / lag, 1) if lag and np.max(envelope) > 1e-7 else None
    confidence = float(np.clip(corr[lag] / max(corr[0], 1e-9), 0, 1)) if lag else 0
    level = max(max(rms), 1e-9)
    curve = []
    for i in range(0, len(times), 10):
        energy = float(np.mean(rms[i:i+10]) / level)
        curve.append({'time': round(times[i], 3), 'energy': round(energy, 4),
                      'brightness_hz': round(float(np.mean(brightness[i:i+10])), 1)})
    energies = np.array([p['energy'] for p in curve])
    quiet, loud = np.quantile(energies, [0.25, 0.75])
    sections = []
    for point in curve:
        label = 'quiet' if point['energy'] <= quiet else 'loud' if point['energy'] >= loud else 'medium'
        if sections and sections[-1]['kind'] == label:
            sections[-1]['end'] = min(duration, point['time'] + 0.5)
        else:
            sections.append({'start': point['time'], 'end': min(duration, point['time'] + 0.5), 'kind': label})
    candidates = []
    for i in range(4, len(curve)-2):
        before, after = np.mean(energies[i-4:i]), np.mean(energies[i:i+2])
        if after - before > 0.18:
            candidates.append((float(after-before), curve[i]['time']))
    drops = []
    for score, time in sorted(candidates, reverse=True):
        if all(abs(time - other['time']) >= 4 for other in drops):
            drops.append({'time': time, 'strength': round(score, 3)})
        if len(drops) == 8:
            break
    return {'duration': duration, 'tempo_bpm': tempo, 'tempo_confidence': round(confidence, 3),
            'rms_dbfs': round(float(20*np.log10(max(np.sqrt(np.mean(samples*samples)), 1e-9))), 2),
            'energy_curve': curve, 'sections': sections,
            'candidate_drops': sorted(drops, key=lambda p: p['time']),
            'notes': ['Tempo may be half/double time; drops are energy-rise candidates, not semantic labels.']}


def moments(analysis, lyric_lines=(), count=8, start=0, end=None):
    end = end if end is not None else analysis['duration']
    if count < 1 or end <= start:
        raise ValueError('Need a positive frame count and render range')
    margin = min(0.15, (end-start)/4)
    low, high = start + margin, end - margin
    # Look only at lyrics visible in the selected range. A long line elsewhere
    # in the song must not displace the longest line actually being exported.
    candidates = []
    visible = []
    ordered = sorted(lyric_lines, key=lambda line: line['time'])
    for i, line in enumerate(ordered):
        line_end = ordered[i+1]['time'] if i+1 < len(ordered) else end
        at = max(low, line['time'])
        until = min(high, line_end)
        if line['text'].strip() and at < until:
            visible.append((len(line['text']), min(at+0.4, (at+until)/2)))
    if visible:
        candidates.append(max(visible, key=lambda p: p[0])[1])
    energy = [p for p in analysis.get('energy_curve', ()) if low <= p['time'] <= high]
    if energy:
        candidates += [min(energy, key=lambda p: p['energy'])['time'],
                       max(energy, key=lambda p: p['energy'])['time']]
    # Reserve room for distributed frames; a cluster of drops is not an overview.
    drops = [p for p in analysis['candidate_drops'] if low <= p['time'] <= high]
    candidates += [p['time'] for p in sorted(drops, key=lambda p: p.get('strength', 0), reverse=True)[:2]]
    selected = []
    for time in candidates:
        if low <= time <= high and all(abs(time-other) > min(0.4, (end-start)/(count*2)) for other in selected):
            selected.append(round(float(time), 3))
        if len(selected) == count:
            break
    pool = list(np.linspace(low, high, max(count*4, 2)))
    while len(selected) < count and pool:
        time = max(pool, key=lambda t: min((abs(t-s) for s in selected), default=0))
        pool.remove(time)
        rounded = round(float(time), 3)
        if low <= rounded <= high and rounded not in selected and all(
                abs(rounded-s) > min(0.4, (end-start)/(count*2)) for s in selected):
            selected.append(rounded)
    return sorted(selected)


def encode(source, destination):
    run(['-y', '-i', source, '-map', '0:v:0', '-map', '0:a:0',
         '-c:v', 'libx264', '-preset', 'fast', '-crf', '20', '-pix_fmt', 'yuv420p',
         '-c:a', 'aac', '-b:a', '192k', '-movflags', '+faststart', destination], timeout=1800)


def mux_offline(raw, song, destination, start, duration, fps):
    """Wrap the browser's raw H.264 and add the matching stretch of the song."""
    inputs = ['-y', '-fflags', '+genpts', '-r', fps, '-f', 'h264', '-i', raw,
              '-ss', start, '-t', duration, '-i', song, '-map', '0:v:0', '-map', '1:a:0']
    output = ['-c:a', 'aac', '-b:a', '192k', '-shortest', '-movflags', '+faststart', destination]
    try:
        # Copying keeps the browser's encode: no second generation loss.
        # A bare H.264 stream carries no timestamps; number the packets, or
        # -shortest drops the audio track altogether.
        run([*inputs, '-c:v', 'copy', '-bsf:v', f'setts=ts=N/({fps}*TB)', *output], timeout=1800)
        return 'copy'
    except RuntimeError:
        run([*inputs, '-c:v', 'libx264', '-preset', 'fast', '-crf', '20',
             '-pix_fmt', 'yuv420p', *output], timeout=1800)
        return 're-encoded (stream copy failed)'


def check_video(path, expected_duration):
    # Decode the entire file. Near-black runs of >=100 ms fail; dark palettes
    # alone do not: >=99.5% of pixels must fall under the black threshold.
    result = run(['-v', 'info', '-i', path, '-vf',
                  'blackdetect=d=0.1:pix_th=0.02:pic_th=0.995,freezedetect=n=-50dB:d=2',
                  '-af', 'volumedetect', '-progress', 'pipe:1', '-f', 'null', '-'], timeout=1800)
    log = result.stderr.decode(errors='replace')
    progress = result.stdout.decode(errors='replace')
    durations = re.findall(r'out_time_us=(\d+)', progress)
    duration = int(durations[-1]) / 1e6 if durations else 0
    volume = re.search(r'mean_volume: ([\w.+-]+) dB', log)
    mean_db = float(volume[1]) if volume else float('-inf')
    dimensions = re.search(r'Video:.*?\b(\d{2,5})x(\d{2,5})\b', log)
    black = re.findall(r'black_start:([\d.]+) black_end:([\d.]+) black_duration:([\d.]+)', log)
    freezes = re.findall(r'freeze_start: ([\d.]+)', log)
    checks = {
        'duration': abs(duration-expected_duration) <= max(0.75, expected_duration*0.01),
        'portrait_1080p': bool(dimensions and dimensions.groups() == ('1080', '1920')),
        'audio_present_and_audible': 'Audio:' in log and mean_db > -70,
        'no_black_runs': not black,
        'no_frozen_runs': not freezes,
    }
    return {'passed': all(checks.values()), 'checks': checks, 'duration': duration,
            'mean_volume_db': mean_db if np.isfinite(mean_db) else None,
            'black_runs': black, 'freeze_starts': freezes}


def extract_frames(video, times, folder):
    folder.mkdir(parents=True, exist_ok=True)
    paths = []
    for i, time in enumerate(times):
        path = folder / f'{i:02d}-{time:.3f}.jpg'
        run(['-y', '-ss', time, '-i', video, '-frames:v', '1', '-q:v', '2', path])
        if not path.is_file():
            raise RuntimeError(f'No encoded frame at {time}')
        paths.append(path)
    return paths
