"""
Generates the demo track and its .lrc from one timing table.
Run from the repo root: python tools/make_track.py

Everything here is synthesised from sine waves and noise, so the demo ships
with no licensing question attached. Replace demo/track.wav and demo/track.lrc
with real music and a real synced .lrc and nothing else has to change.

Deliberate choices, because the demo has to exercise the whole pipeline:
  - kick at 55 Hz and a noise snare land in bins 1-24 of the beat detector's
    1024-point FFT (~43-1030 Hz), so flash, shake and particles have something
    to fire on.
  - the "vocal" sits at 330-660 Hz, above the 300 Hz highpass onsets.js uses,
    and every syllable decays nearly to silence before the next one starts.
    That dip is what separates an articulation from melisma, and without it
    the onset detector would find nothing to snap words to.
  - the .lrc carries LINE times only. That leaves "Estimate word timings"
    with something to do, which is the most interesting thing to demo.
"""
import math, struct, random, wave

SR   = 32000          # 16 kHz of spectrum is plenty and halves the file
BPM  = 100
BEAT = 60.0 / BPM     # 0.6 s
BAR  = BEAT * 4

random.seed(7)        # reproducible output

# --- the one timing table both outputs come from -----------------------------
# (line start, text, [syllable offsets in seconds from the line start], pitches)
A3,C4,D4,E4,F4,G4,A4,C5 = 220.0,261.63,293.66,329.63,349.23,392.0,440.0,523.25
LINES = [
    (5.40, "This track is a placeholder",
     [0.00,0.40,0.80,1.20,1.55,1.90,2.50,3.10],
     [A4,A4,G4,E4,E4,G4,A4,E4]),   # long word last: one onset per WORD, so a
                                    # multi-syllable word mid-line drags the next
                                    # one early. Trailing is the forgiving shape.
    (12.60, "Every word is just a tone",
     [0.00,0.35,0.70,1.10,1.50,1.90,2.45,3.05],
     [C5,A4,G4,A4,G4,E4,D4,E4]),
    (19.80, "Incredible words take longer",
     [0.00,0.30,0.60,0.90,1.30,1.75,2.30,2.95],
     [E4,F4,G4,A4,G4,F4,E4,D4]),
    (27.00, "Drop your own song to begin",
     [0.00,0.45,0.90,1.35,1.80,2.35,2.95],
     [A4,G4,E4,D4,E4,G4,A4]),
]
DUR = 35.0
n   = int(SR * DUR)
buf = [0.0] * n

def add(t, samples):
    i = int(t * SR)
    for k, v in enumerate(samples):
        if 0 <= i + k < n:
            buf[i + k] += v

def kick(t):
    L = int(0.28 * SR)
    # pitch sweep 110 -> 45 Hz is what gives it a beater attack, not just a thud
    out, ph = [], 0.0
    for k in range(L):
        p = k / L
        f = 110 * math.exp(-6 * p) + 45
        ph += 2 * math.pi * f / SR
        atk = min(1.0, k / (0.004 * SR))   # 4 ms ramp kills the click
        out.append(math.sin(ph) * atk * math.exp(-5.5 * p) * 0.9)
    add(t, out)

def snare(t):
    # Lowpassed noise: an open-band snare puts as much energy into 300-4000 Hz as
    # the vocal does, and onsets.js then finds a backbeat between every syllable.
    L = int(0.18 * SR)
    out, lp = [], 0.0
    a = 0.10                       # one-pole coefficient ~ 550 Hz at this rate
    for k in range(L):
        p = k / L
        lp += a * (random.uniform(-1, 1) - lp)
        tone = math.sin(2 * math.pi * 190 * k / SR) * 0.40
        out.append((lp * 1.9 + tone) * math.exp(-16 * p) * 0.42)
    add(t, out)

def hat(t, open_=False):
    L = int((0.10 if open_ else 0.035) * SR)
    d = 30 if open_ else 90
    add(t, [random.uniform(-1, 1) * math.exp(-d * (k / L)) * 0.085 for k in range(L)])

def bass(t, f, dur):
    L = int(dur * SR)
    out = []
    for k in range(L):
        p = k / L
        env = min(1.0, k / (0.01 * SR)) * math.exp(-1.6 * p)
        s = math.sin(2 * math.pi * f * k / SR) + 0.3 * math.sin(4 * math.pi * f * k / SR)
        out.append(s * env * 0.30)
    add(t, out)

def pad(t, freqs, dur):
    L = int(dur * SR)
    out = [0.0] * L
    for f in freqs:
        for k in range(L):
            p = k / L
            env = min(1.0, k / (0.25 * SR)) * min(1.0, (1 - p) * 6)
            out[k] += math.sin(2 * math.pi * f * k / SR) * env * 0.055
    add(t, out)

def syllable(t, f, dur=0.30):
    """One sung syllable: hard attack, near-silent tail. The tail is the point —
       onsets.js requires a real energy dip before a peak to count it."""
    L = int(dur * SR)
    out = []
    for k in range(L):
        p = k / L
        vib = 1 + 0.012 * math.sin(2 * math.pi * 5.5 * k / SR)
        env = min(1.0, k / (0.012 * SR)) * math.exp(-6.5 * p)
        s = (math.sin(2 * math.pi * f * vib * k / SR)
             + 0.42 * math.sin(4 * math.pi * f * vib * k / SR)
             + 0.18 * math.sin(6 * math.pi * f * vib * k / SR))
        out.append(s * env * 0.46)
    add(t, out)

# --- arrangement -------------------------------------------------------------
bars = int(DUR / BAR)
prog = [A3, F4 / 2, C4, G4 / 2]          # Am - F - C - G, one per bar
def singing(t):
    return any(s - 0.2 <= t <= s + o[-1] + 0.5 for s, _x, o, _p in
               [(l[0], None, l[2], None) for l in LINES])

for b in range(bars):
    t0 = b * BAR
    for beat in range(4):
        tb = t0 + beat * BEAT
        vocal = singing(tb)
        if beat in (0, 2): kick(tb)
        if beat in (1, 3) and not vocal: snare(tb)
        hat(tb)
        if not vocal: hat(tb + BEAT / 2, open_=(beat == 3))
    if b >= 1:
        root = prog[b % 4]
        bass(t0, root, BEAT * 1.5)
        bass(t0 + BEAT * 2, root, BEAT * 1.5)
    if b >= 2:
        pad(t0, [prog[b % 4] * 2, prog[b % 4] * 2.5, prog[b % 4] * 3], BAR)

for start, _text, offs, pitches in LINES:
    for o, f in zip(offs, pitches):
        syllable(start + o, f)

# --- write ------------------------------------------------------------------
peak = max(abs(v) for v in buf) or 1.0
gain = 0.89 / peak
with wave.open('demo/track.wav', 'wb') as w:
    w.setnchannels(1); w.setsampwidth(2); w.setframerate(SR)
    w.writeframes(b''.join(struct.pack('<h', int(max(-1, min(1, v * gain)) * 32767)) for v in buf))

def lrc_time(t):
    cs = int(round(t * 100))
    return f"[{cs//6000:02d}:{(cs//100)%60:02d}.{cs%100:02d}]"

with open('demo/track.lrc', 'w', encoding='utf-8') as f:
    f.write("[ti:Demo Loop]\n[ar:Placeholder Machine]\n[re:VB Visualizer demo]\n")
    for start, text, _o, _p in LINES:
        f.write(f"{lrc_time(start)}{text}\n")
    # a blank terminator so the last line retires instead of hanging over the outro
    f.write(f"{lrc_time(LINES[-1][0] + 4.2)}\n")

print(f"track.wav  {DUR:.0f}s  {SR} Hz mono")
print(f"lines: {len(LINES)}  syllables: {sum(len(l[2]) for l in LINES)}")
