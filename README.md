# VB Visualizer

Browser-first 9:16 music visualizer for TikTok / Reels. Drop in a track, get
reactive visuals with synced lyrics, export the video. No backend, no build
step — plain ES modules.

**[Live demo](https://mekr0t.github.io/vb-visualiser/)** — loads with sample content so you can try it immediately.

## Run it

ES modules don't load from `file://`, so serve the folder:

```bash
python -m http.server 8000
```

Then open <http://localhost:8000>. Any static server works (VS Code Live
Server, `npx serve`, GitHub Pages, Netlify). There is no build step and no npm
install — `package.json` exists only to mark the project as `"type": "module"`
for tooling.

## Demo mode

`demo/` holds a synthesised placeholder track and its `.lrc`. When the app is
served from a `github.io`, `vercel.app` or `pages.dev` host it loads them on
boot and hides the controls that would replace them — the Track section, and the
lyric *sources* (LRCLIB, upload, paste, Edit & sync). Everything visual stays:
modes, themes, effects, typography, backgrounds, cover art and the video export.

Add `?demo=1` to try it on a local server, or `?demo=0` on a deployed build to
get the full app back. It's a guardrail, not a boundary — devtools can restore
any control, and the source is public anyway.

The bundled lyrics carry **line** times only, on purpose: that leaves *Estimate
word timings* something to do, which is the most interesting thing to
demonstrate. On this track it pulls mean word error from 302 ms down to 37 ms,
with 20 of 21 words inside 100 ms.

`demo/make_track.py` regenerates both files from one timing table, so they can't
drift apart. The audio is sine waves and filtered noise — no licensing question
attached — arranged so the pipeline has something real to chew on: kick and
snare land in the beat detector's band, and each sung syllable decays nearly to
silence so the onset detector can tell one articulation from the next. To ship
real music instead, replace `demo/track.wav` and `demo/track.lrc` (a synced
`.lrc`) and update `fileName` in `js/demo.js`; nothing else changes.

## Deploying

No build step, all paths relative, so any static host works as-is:

- **GitHub Pages** — Settings → Pages → deploy from `main`, root. The subpath
  (`user.github.io/repo/`) is fine. `.nojekyll` is committed.
- **Vercel** — import the repo, framework preset "Other", no build command,
  output directory `.`.

Both serve HTTPS, which is what `MediaRecorder`, `captureStream` and the Web
Audio APIs need. LRCLIB, cdnjs and Google Fonts all send
`access-control-allow-origin: *`, so nothing is blocked cross-origin.

One trap if you swap in your own demo assets: serve them from the same origin.
A cross-origin image or video without CORS taints the canvas, and while the
palette extractor handles that, `captureStream()` then throws and the recorder
— the headline feature — dies silently.

## Tests

Open `test.html` on the same server: 128 assertions, no framework, no install,
no network. Test audio is synthesised in the page, so it runs offline, and the
tab title carries the result so you don't have to read the page to know.

It covers the invariants that aren't obvious from reading the code and that
break everything downstream when violated: word segments rejoining to exactly
the drawn text, line times staying ordered while lyric order never re-sorts,
prefs refusing malformed storage, estimates never overwriting hand-tapped work,
the framing/pan maths, onset detection including melisma rejection, and the
post-effect passes.

The effects group drives the frame loop by hand rather than through
`requestAnimationFrame`, which a background tab throttles to a couple of frames
a second — far too coarse to observe anything that accumulates over frames. For
the same reason the suite takes appreciably longer to finish when its tab isn't
visible; it isn't stuck.

Not covered, deliberately: LRCLIB, and the DOM wiring in `main.js`.

## Features

**Audio and metadata** — MP3, WAV, M4A, FLAC and friends, by drag & drop
anywhere or file picker. ID3 tags fill title, artist and cover art, all
editable. Dropping routes by what the file actually is: audio becomes the track,
video and images become backgrounds, `.lrc`/`.txt` files and dragged text become
lyrics.

**Five visual modes** — Bars; Orbit, a spectrum around a rotating cover disc;
Ring, a waveform; Wave, a DAW-style scrolling history where time runs along the
frame rather than radiating from a centre; and Type, which makes the letters the
visualiser, cutting big text out of a live spectrum. Or off entirely (`V`) for
the plain lyric-video look, with flash and particles still firing from where the
visual would have been. Pausing holds the last frame drawn rather than
collapsing to a flat line.

**Six themes** — Studio, Neon, Ember, Soda, plus **Auto**, which extracts a
palette from the cover art — discarding the near-black, near-white and near-grey
pixels album art is mostly made of, and placing the winners by *perceived*
brightness so a saturated red isn't bleached to match a yellow — and **Custom**,
three accents and a background, seedable from Auto. A monochrome cover gets a
grey ramp rather than invented colour.

**Beat reactions** — spectral-flux detection on a dedicated unsmoothed analyser
drives flash, particle bursts and optional screen shake, with a sensitivity
control over how many beats count. Motion scales by the frame delta, so a
project looks the same at 60 Hz, 120 Hz, or on a machine dropping frames.

**Lyrics** — auto-fetched from [LRCLIB](https://lrclib.net) on track load, with
a search picker when the exact match misses. Synced LRC renders as a 3-line
stack, active line centred and neighbours ghosted; plain-lyrics results get
evenly distributed timing, clearly labelled as approximate. Manual fallback:
upload, paste or drop `.lrc` or plain text. Sync offset ±3 s, also on `[` / `]`.

**Six line animations** — *Karaoke sweep* fills the line as it plays,
word-accurate on enhanced `.lrc`. *Word pop*, *Word reveal*, *Spotlight word*
and *One word only* need real word timings and fall back to a plain line without
them. None will run on approximated timing: an effect keyed to a beat that was
guessed is worse than no effect.

**Tap-to-time editor** — for the tracks LRCLIB has never heard of. Paste the
words, hit **Start syncing**, and tap once per line as it's sung; switch the
grain to **Words** and the same tap walks word by word, rolling into the next
line on its own. Its own seek bar and 0.5× / 0.75× playback, which costs no
accuracy since `playbackRate` doesn't shift the clock. Timestamps are clamped
against the line above so a stray early tap can't scramble the running order —
rows that still conflict are flagged, never silently re-sorted. Work autosaves
against the audio file and is restored in preference to the auto-fetch, and
exports as enhanced `.lrc` so word timings round-trip.

**Estimated word timings** — each line's real window is divided among its words
by syllable count ("incredible" takes four times the share of "and"), then
optionally snapped to vocal onsets detected offline. Syllable weighting assumes
a steady rate inside a line and drifts on held notes; onsets don't care about
rate, but have to follow a real drop in energy, which is what separates a new
word from melisma. Which passes run is a switch, not a fixed pipeline, and
hand-tapped lines are never touched by either. No backend and no ASR.

**Lyric typography** — five faces, each carrying a scale factor so switching
doesn't change the apparent size, plus size, height on screen, ALL CAPS and an
active-line colour that can follow the theme accent. A dark outline behind the
glyphs is on by default: the beat flash brightens the background exactly when
the text needs the most separation.

**Effects** — trails, beat zoom, glitch on beat, vignette and film grain, all
off by default. Trails echo the visualiser *only*, on a half-resolution layer
that's faded rather than cleared, so lyrics and the song card stay sharp
instead of smearing. Safe mode switches the whole pass off.

**Backgrounds and overlays** — a song card, watermark text, custom cover art, a
blurred album-art backdrop, a still image, or a looping muted video slaved to
the audio's play, pause and seek. Topmost enabled layer wins: video, then image,
then album art. Live darkness control that the beat flash punches through. Each
image layer gets Fill or Fit whole, zoom and position, and framing resets on each
new upload — a crop belongs to the picture it was made for.

**Export** — `captureStream()` pulls frames off the 1080×1920 canvas and the Web
Audio graph feeds a `MediaStreamDestination`, so the file contains the render
itself: no console, cursor, window size or mid-take notification. MP4
(H.264/AAC) where the browser supports it, WebM otherwise, at 30 or 60 fps, with
optional in/out points. Recording is real time and the tab must stay visible,
since a hidden tab pauses `requestAnimationFrame`. **Clean screen** remains as
the fallback for an external recorder.

**Console** — 12 collapsible sections over ~85 controls, resizable from 240 to
640 px. Folded sections still say what's set inside them where the canvas
doesn't make it obvious. Look, layers and lyric styling persist per device and
are validated on the way back in, so a stale entry falls back to defaults rather
than wedging the app. Deliberately not persisted: per-track data, the sync
offset, and anything backed by an upload.

## Keyboard

| Key | Action |
|---|---|
| Space | Play / pause |
| M | Cycle visual mode |
| V | Toggle the visualiser on / off |
| T | Cycle theme |
| L | Toggle lyrics |
| Enter | Stamp the current line / word (lyrics editor) |
| ← / → | Move the tap cursor without stamping (lyrics editor) |
| [ / ] | Nudge lyrics offset ∓100 ms |
| C | Clean screen |
| Esc | Exit clean screen |

Shortcuts stand down for whatever control has focus, so Space activates a
focused button or checkbox and the arrows drive a focused slider.

## Structure

```
index.html          UI markup (console panel + phone stage)
css/style.css       UI chrome styling
js/config.js        Canvas size, themes, lyric faces, modes, reduced-motion
js/state.js         Single shared mutable state object
js/prefs.js         Settings persistence (localStorage, validated on load)
js/utils.js         Canvas + color + misc helpers
js/audio.js         <audio> element, Web Audio graph, file/tag loading
js/assets.js        Prerendered backgrounds, effective-cover-art logic
js/palette.js       Auto theme extracted from the cover art
js/onsets.js        Offline vocal-onset detection for word timing
js/videobg.js       Looping muted video background, slaved to the audio
js/beat.js          Spectral-flux onset detection (per-frame dynamics)
js/particles.js     Burst + ambient particle system
js/lyrics.js        LRC parsing, LRCLIB fetch/search, timing, editing, autosave
js/editor.js        Tap-to-time lyrics editor (modal UI)
js/recorder.js      Canvas + audio capture to MP4/WebM (MediaRecorder)
js/render.js        Frame loop, visual modes, lyrics stack, overlays
js/main.js          Entry point — all DOM bindings and orchestration
```

Module dependency rule of thumb: everything may import `config`, `state`,
`utils`; `render` imports the feature modules; `main` imports everything and
owns the DOM. `audio.js` stays lyrics-agnostic — the track load signals
`loadedmetadata` and `vb:tagsdone`, and `main.js` waits on both before restoring
a saved sync or asking LRCLIB. `editor.js` owns only its modal; every line
mutation goes through `lyrics.js` so the playback view and the autosave can't
drift from what's on screen.

Two arrays, deliberately: `lyr.lines` is authoring order (what you read,
possibly with untimed rows mid-sync) and `lyr.timed` is the sorted, timed-only
view the render loop binary-searches. Sorting `lines` in place would scramble
the lyrics the moment a timestamp went backwards.

## Credits

Lyrics data from [LRCLIB](https://lrclib.net) — free, open synced-lyrics
database. ID3 reading via [jsmediatags](https://github.com/aadsm/jsmediatags),
loaded from cdnjs at runtime under a pinned SRI hash; the app degrades
gracefully without it.
