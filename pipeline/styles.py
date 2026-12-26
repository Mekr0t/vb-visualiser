"""Hand-tuned visual styles and the heuristic that ranks them. No model calls, deterministic."""
import numpy as np

# Every style starts from this, so nothing leaks from one variant into the next.
BASE = dict(mode='bars', theme='studio', lyrFont='grotesk', lyrAnim='sweep', visualiser=True,
            flash=False, particles=False, shake=False, card=False, artBg=False, lyrics=True,
            sensV=60, bgDarkness=50, shakeIntensity=50, fxTrails=0, fxZoom=0, fxGlitch=0,
            fxVignette=0, fxGrain=0, lyrSize=110, lyrPos=50, lyrOutline=70, lyrColor='#FFFFFF',
            lyrThemeColor=False, lyrCaps=False, safe=False, wm=True)

# name: (look, preferred intensity range, changes to BASE). Values were checked by eye.
STYLES = {
    'impact': ('ember bars, huge popping words, shake and flash', (0.65, 1.0), dict(
        theme='ember', lyrFont='anton', lyrAnim='pop', lyrCaps=True, flash=True, particles=True,
        shake=True, shakeIntensity=35, fxZoom=45, fxGlitch=45, fxVignette=45, fxTrails=30,
        lyrSize=114, lyrPos=35, sensV=65)),
    'neon': ('neon ring with long trails, spotlit words', (0.5, 0.85), dict(
        mode='ring', theme='neon', lyrFont='bebas', lyrAnim='spotlight', lyrCaps=True, flash=True,
        particles=True, fxTrails=65, fxZoom=30, fxVignette=35, lyrSize=114, lyrPos=35)),
    'kinetic': ('one giant word at a time, no visualiser', (0.7, 1.0), dict(
        visualiser=False, theme='neon', lyrFont='anton', lyrAnim='oneword', lyrCaps=True,
        flash=True, particles=True, shake=True, shakeIntensity=25, fxZoom=60, fxVignette=50,
        fxGrain=25, lyrSize=140, lyrPos=0)),
    'vinyl': ('spinning cover disc with a song card, karaoke sweep', (0.2, 0.55), dict(
        mode='orbit', theme='soda', card=True, fxZoom=15, fxVignette=30, lyrSize=114, lyrPos=40)),
    'wave': ('scrolling waveform, serif words fading in', (0.0, 0.4), dict(
        mode='wave', lyrFont='serif', lyrAnim='reveal', fxVignette=45, fxGrain=25, lyrSize=114,
        lyrPos=35)),
    'poster': ('the title as huge spectrum-filled type', (0.35, 0.7), dict(
        mode='type', theme='ember', lyrFont='bebas', lyrAnim='spotlight', lyrCaps=True, fxZoom=20,
        fxVignette=40, fxGrain=30, lyrSize=114, lyrPos=38)),
    'minimal': ('blurred cover background, serif words only', (0.0, 0.4), dict(
        visualiser=False, theme='auto', artBg=True, bgDarkness=70, lyrFont='serif',
        lyrAnim='reveal', fxVignette=60, fxGrain=35, lyrSize=114, lyrPos=0)),
    'glitch': ('neon waveform with glitch slices and shake', (0.65, 1.0), dict(
        mode='wave', theme='neon', lyrFont='anton', lyrAnim='pop', lyrCaps=True, flash=True,
        shake=True, shakeIntensity=30, fxGlitch=80, fxTrails=20, fxGrain=35, fxVignette=40,
        lyrSize=114, lyrPos=35)),
    'blackhole': ('lensed ember disk with poster lyrics', (0.45, 0.8), dict(
        mode='eclipse', theme='ember', lyrFont='anton', lyrAnim='poster', lyrCaps=True,
        lyrThemeColor=True, lyrOutline=32, flash=True, fxVignette=30)),
    'crystal': ('faceted crystal with layered serif lyrics', (0.2, 0.6), dict(
        mode='crystal', theme='soda', lyrFont='serif', lyrAnim='editorial', lyrSize=106,
        lyrThemeColor=True, lyrOutline=32, flash=True, fxVignette=30)),
    'galaxy': ('spiral star field and serif phrases', (0.18, 0.52), dict(
        mode='galaxy', theme='soda', lyrFont='serif', lyrAnim='phrase', lyrSize=118,
        lyrThemeColor=True, lyrOutline=32, flash=True, fxVignette=30)),
    'tunnel': ('neon fly-through and rolling words', (0.53, 0.8), dict(
        mode='tunnel', theme='neon', lyrFont='bebas', lyrAnim='roll', lyrSize=114,
        lyrCaps=True, lyrThemeColor=True, lyrOutline=32, flash=True, fxVignette=30)),
    'shatter': ('exploding triangular shell and poster lyrics', (0.6, 0.85), dict(
        mode='shatter', theme='ember', lyrFont='anton', lyrAnim='poster',
        lyrCaps=True, lyrThemeColor=True, lyrOutline=32, flash=True, fxVignette=30)),
}

COVER_PALETTE = ('vinyl', 'minimal', 'wave')   # take theme 'auto' when there is cover art
# Blurred cover behind the words, and how much to darken it. Only where nothing else is
# drawn: behind bars or a ring it fought the colours and buried the dimmed words.
COVER_BACKDROP = {'kinetic': 60}
NEEDS_COVER = ('minimal',)
NEEDS_WORDS = ('kinetic', 'minimal')           # without a visualiser there is nothing else to see
WORD_ANIMATED = ('kinetic', 'impact', 'neon', 'poster', 'wave', 'minimal', 'glitch',
                 'blackhole', 'crystal', 'galaxy', 'tunnel', 'shatter')
MAX_TITLE = 12                                 # poster spells the title in huge letters

MOTION = ('fxGlitch', 'fxZoom', 'shakeIntensity', 'fxTrails')
CALM = 0.3                                     # below this intensity: no flash, no shake
# Subtracted once for each of these a style shares with an already picked one.
PENALTIES = {'mode': 0.2, 'theme': 0.15, 'lyrAnim': 0.15}


def intensity(samples, rate, analysis, start, end):
    """0..1 for the chosen range only. A heuristic: loudness and brightness.

    Tempo is left out on purpose (often half or double time), and so is
    rhythmic punch: the cheap envelope measures tried ranked sparse quiet
    music above dense loud mixes."""
    part = np.asarray(samples[int(start*rate):int(end*rate)], dtype=np.float64)
    rms = float(np.sqrt(np.mean(part*part))) if len(part) else 0.0
    dbfs = 20*np.log10(max(rms, 1e-9))
    points = [p for p in analysis['energy_curve'] if start - 0.5 < p['time'] < end]
    weight = sum(p['energy'] for p in points)
    hz = sum(p['energy']*p['brightness_hz'] for p in points) / weight if weight > 0 else 0.0
    loud = float(np.clip((dbfs + 24) / 14, 0, 1))
    bright = float(np.clip((hz - 1000) / 2500, 0, 1))
    return {'intensity': round(0.65*loud + 0.35*bright, 3), 'rms_dbfs': round(float(dbfs), 2),
            'brightness_hz': round(float(hz), 1)}


def unusable(name, *, cover, title, lyrics, words):
    """Why this style cannot be used for this track, or None.

    lyrics: they will be shown. words: they have per-word timings."""
    if name in NEEDS_COVER and not cover:
        return 'needs cover art (--cover, embedded in the file, or found online)'
    if name == 'poster' and not 0 < len((title or '').strip()) <= MAX_TITLE:
        return f'needs a title of at most {MAX_TITLE} characters'
    if name in NEEDS_WORDS and not (lyrics and words):
        return 'needs word-timed lyrics'
    if name in WORD_ANIMATED and lyrics and not words:
        return 'needs word timings'
    return None


def settings(name, level=None, cover=False):
    """The complete settings of a style, motion effects scaled to the intensity."""
    out = dict(BASE, **STYLES[name][2])
    if name in COVER_PALETTE:
        if cover:
            out['theme'] = 'auto'
        elif out['theme'] == 'auto':
            out['theme'] = BASE['theme']
    if cover and name in COVER_BACKDROP:
        out.update(artBg=True, bgDarkness=COVER_BACKDROP[name])
    if level is not None:
        factor = 0.7 + 0.45*min(max(level, 0), 1)
        for key in MOTION:
            out[key] = min(100, max(0, round(out[key]*factor)))
        if level < CALM:
            out['flash'] = out['shake'] = False
    return out


def fit(name, level):
    """1 in the middle of the preferred range, falling quickly outside it."""
    low, high = STYLES[name][1]
    outside = max(0.0, low - level, level - high)
    return max(0.0, 1 - 2*outside - 0.2*abs(level - (low + high)/2))


def _traits(chosen):
    return {'mode': chosen['mode'] if chosen['visualiser'] else 'none',
            'theme': chosen['theme'], 'lyrAnim': chosen['lyrAnim']}


def _entry(name, level, cover, score, reasons):
    low, high = STYLES[name][1]
    place = 'suits' if low <= round(level, 2) <= high else 'is outside'
    return {'name': name, 'settings': settings(name, level, cover), 'score': round(score, 3),
            'reasons': [f'intensity {level:.2f} {place} {low:.2f}-{high:.2f}', *reasons]
            + (['palette from the cover art'] if cover and name in COVER_PALETTE else [])
            + (['cover art as the background'] if cover and name in COVER_BACKDROP else [])}


def pick(count, level, *, cover, title, lyrics, words):
    """Up to `count` usable styles: best fit first, penalised for looking alike."""
    pool = [name for name in STYLES
            if not unusable(name, cover=cover, title=title, lyrics=lyrics, words=words)]
    picks, used = [], {key: set() for key in PENALTIES}
    while pool and len(picks) < count:
        def rated(name):
            traits = _traits(settings(name, level, cover))
            shared = [key for key in PENALTIES if traits[key] in used[key]]
            return fit(name, level) - sum(PENALTIES[key] for key in shared), shared
        name = max(pool, key=lambda n: rated(n)[0])      # ties: order of STYLES
        score, shared = rated(name)
        pool.remove(name)
        chosen = _entry(name, level, cover, score,
                        [f'penalised: same {key} as an earlier pick' for key in shared])
        for key, value in _traits(chosen['settings']).items():
            used[key].add(value)
        picks.append(chosen)
    return picks


def named(names, level, *, cover, title, lyrics, words):
    """(picks, {name: why it was skipped}) for explicitly requested styles."""
    picks, skipped = [], {}
    for name in names:
        why = unusable(name, cover=cover, title=title, lyrics=lyrics, words=words)
        if why:
            skipped[name] = why
        else:
            picks.append(_entry(name, level, cover, fit(name, level), ['requested with --styles']))
    return picks, skipped
