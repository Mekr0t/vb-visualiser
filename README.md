# VB Visualizer

Browser-first 9:16 music visualizer for TikTok / Reels. Drop in a track,
get reactive visuals with synced lyrics, screen-record the clean view.
No backend, no build step — plain ES modules.

## Run it

ES modules don't load from `file://`, so serve the folder:

```bash
cd vb-visualizer
python -m http.server 8000
# open http://localhost:8000
```

Any static server works (VS Code Live Server, `npx serve`, GitHub Pages,
Netlify). There is no build step and no npm install — `package.json`
exists only to mark the project as `"type": "module"` for tooling.

## Tests

Open `test.html` on the same server. No framework, no install, no network —
test audio is synthesised in the page, so it runs offline. The tab title
shows the result, so you don't have to read the page to know.

It covers the invariants that aren't obvious from reading the code and that
break everything downstream when violated: word segments rejoining to exactly
the drawn text, line times staying ordered while lyric order never re-sorts,
prefs refusing malformed storage, estimates never overwriting hand-tapped
work, the framing/pan maths, onset detection including melisma rejection, and
the post-effect passes.

The effects group drives the frame loop by hand rather than through
`requestAnimationFrame` — a hidden tab throttles timers to a couple of frames
a second, far too coarse to observe anything that accumulates over frames.

Not covered, deliberately: LRCLIB, and the DOM wiring in `main.js`.

## Features (v2.0)

- **Local audio** — MP3/WAV via drag & drop anywhere or file picker.
  ID3 tags fill title / artist / cover art (editable, replaceable).
  Drag & drop routes by file type: audio loads as the track, images become
  the custom background, `.lrc`/`.txt` become lyrics.
- **Four modes** — Bars, Orbit (spectrum around rotating cover disc), Ring
  (waveform), and **Wave**: a DAW-style scrolling history where peaks enter
  at the right and travel left past a playhead. Time runs along the frame
  instead of everything radiating from a centre, which is the point — it's a
  different silhouette rather than a fourth spectrum shape. Columns are
  pushed on a clock rather than per frame, so a 30 fps and a 60 fps export
  scroll at the same speed; the history keeps running while another mode is
  showing, so switching to it never starts from a blank screen, and a seek
  clears it rather than leaving seconds of the wrong audio on screen.
  Or **off** entirely (`V`), leaving background + lyrics + overlays for the
  plain lyric-video look. Beat flash and particles keep their own toggles and
  still fire from where the visual would have been.
- **Six themes** — Studio (default), Neon, Ember, Soda, plus two that aren't
  fixed. **Auto** derives a palette from the cover art: it downscales the
  image, throws away near-black, near-white and near-grey pixels (album art
  is mostly those, and they make mud), buckets what's left by hue, and ranks
  by how much of the image each occupies. Winners are placed by *perceived*
  brightness rather than HSL lightness — a saturated red tops out far darker
  than a yellow, so matching them numerically would bleach the red — with a
  luminance floor applied only where a hue would otherwise be too dark to
  carry. A genuinely monochrome cover falls back to a grey ramp instead of
  inventing colour. **Custom** is three accent pickers plus a background,
  with a *From art* button that seeds them from Auto so it's a starting
  point rather than an all-or-nothing switch.
- **Spectral-flux beat detection** on a dedicated unsmoothed analyser;
  beats drive flash, particle bursts, and optional screen shake.
- **Lyrics (new)** — auto-fetched from [LRCLIB](https://lrclib.net) on
  track load using title + artist + duration; search picker when the
  exact match misses. Synced LRC renders as a 3-line stack (active line
  centered, neighbors ghosted). Plain-lyrics-only results get evenly
  distributed timing, clearly labelled as approximate. Manual fallback:
  upload or paste `.lrc` / plain text (dragging a `.lrc` anywhere works).
  Sync offset slider ±2 s (also `[` / `]` keys), in-memory only; a file's
  own `[offset:±ms]` header is applied at parse time.
  **Animations** (one picker, was the karaoke-sweep checkbox):
  *Karaoke sweep* fills the line as it plays — word-accurate on enhanced
  `.lrc` (per-word `<mm:ss.xx>` tags), otherwise stretched over the line's
  duration. The rest need real word timings and are the reason to have
  them: *Word pop* punches each word as it lands, *Word reveal* brings them
  in one at a time, *Spotlight word* lights only the word being sung, and
  *One word only* drops the three-line stack for a single huge word. Any of
  them falls back to a plain line on a track without word timings, and none
  will run on approximated (plain-lyrics) timing — an effect keyed to a
  beat that was guessed is worse than no effect.
- **Tap-to-time editor (new)** — for the tracks LRCLIB has never heard of
  (your own music, remixes, anything niche), where pasted plain lyrics
  spread evenly across the song aren't a lyric video. Paste the words, hit
  **Start syncing**, play, and tap once per line as it's sung; each tap
  stamps the cursor row and advances. Switch the grain to **Words** and the
  same tap walks word by word instead, rolling into the next line on its
  own and skipping blank instrumental lines — that's word-accurate karaoke
  on any song, no backend and no transcription. The stamp button names its
  target ("Set *there*") so you can watch the song, not the screen; `←`/`→`
  reposition without stamping when you miss one. A line only counts as
  word-timed once every word is tapped, so a half-finished line falls back
  to the line-duration fill rather than sweeping partway and stalling.
  Has its own transport: a seek bar to jump straight to the part you're
  fixing, and 0.5× / 0.75× playback for sections too fast to tap at speed —
  `playbackRate` doesn't shift the clock, so slowing down costs nothing in
  accuracy, and it resets on close so it can't leak into an export.
- **Estimated word timings (new)** — LRCLIB gives correct *line* timings for
  most mainstream tracks, so **Estimate word timings** divides each line's
  real window among its words by syllable count rather than evenly:
  "incredible" takes four times the share of "and". That's enough to make
  the word animations read on any line-synced track, without a backend, ASR
  or tapping anything. Latin words use the vowel-group heuristic, CJK counts
  characters, everything else falls back to a length proxy. A short line in
  front of a long instrumental is capped at a plausible singing rate instead
  of being smeared across the gap. Lines that already carry real word
  timings — enhanced `.lrc` or hand-tapped — are left alone, and the whole
  thing refuses to run when the *line* timing was itself approximated, since
  guessing inside a guess isn't worth having. Estimated lines are flagged
  amber in the editor (real ones are teal) so you know what to check;
  tapping any word in a line clears its flag.
  The estimate is then **refined against the audio**: the track is decoded
  offline, band-limited to the vocal range and reduced to an energy envelope,
  vocal onsets are picked out of it, and each line's words are assigned to
  real onsets by a small dynamic program. Syllable weighting alone assumes a
  steady rate inside a line, so it drifts on held notes and mid-line tempo
  changes; matching actual onsets doesn't care about rate. On synthetic
  material with known ground truth this takes a held-note line from 320 ms to
  30 ms of mean error and a fast run from 840 ms to 20 ms. Still no backend,
  no ASR — a couple of hundred milliseconds of `OfflineAudioContext`.
  Onsets must be preceded by a real drop in energy, which is what separates a
  new word from **melisma** — "wo-o-o-ow" makes an onset per inflection, and
  since each word takes exactly one onset those extras get eaten by the
  following words and the line races to its end. Sustained-vowel runs are
  filtered out (2350 ms → 20 ms on that case). A melisma re-articulated hard
  enough to genuinely break the vowel still reads as separate words; that
  needs pitch continuity or a vocal stem, so those lines are for the editor.
  Which passes run is a **switch**, not a fixed pipeline: *Audio* wins on most
  lines, *Syllables* is instant and evenly paced and is the better answer when
  the audio pass misreads a section. Re-estimating replaces the previous
  machine placement either way, so flipping between them is non-destructive —
  hand-tapped lines are never touched by either.
  Also: click any timestamp to set it from the playhead, ±100 ms nudges,
  inline text editing, add/delete lines, and **Export .lrc** (word timings
  included as enhanced tags, so it round-trips).
  Timestamps are lower-clamped against the line above, so a stray early tap
  can't scramble the running order — rows that still conflict are flagged
  rather than silently re-sorted. Work autosaves to `localStorage` against
  the audio file (not the title fields, so renaming doesn't orphan it) and
  is restored on reload *in preference to* the LRCLIB auto-fetch.
- **Lyrics typography (new)** — five faces (Grotesk, Anton, Bebas, Serif,
  System), size, height on screen, ALL CAPS, and an active-line colour that
  can either be picked directly or follow the theme accent. Each face
  carries a scale factor so switching doesn't change the apparent size, and
  names the weights it actually ships so nothing gets synthetically bolded.
  The active line wraps to as many rows as it needs (three above ~115%), so
  asking for bigger text actually gets bigger text instead of being shrunk
  back to whatever fits; the ghost lines move out of the way to match.
  Plus a **dark outline behind the glyphs, on by default** — with the
  album-art background enabled and the darkness slider low, plain white
  lyrics were previously invisible against light artwork, and the beat
  flash makes it worse by design (it brightens the background exactly when
  the text needs the most separation).
- **Effects (new)** — five post passes, all off by default: **trails**,
  **beat zoom**, **glitch on beat**, **vignette** and **film grain**. Trails
  echo the visualiser *only* — the spectrum and its particles go to a layer
  that's faded rather than cleared between frames, so the lyrics and song card
  composite over the top and stay sharp instead of smearing into unreadable
  double images. That layer runs at half resolution (trails are soft enough
  that the detail buys nothing, and it quarters the fade and rasterisation
  work), and its fade erases a moving scatter of pixels outright as well as
  fading multiplicatively — 8-bit alpha decay has a floor, so a plain fade
  leaves a permanent haze wherever the visual has been and the layer never
  becomes transparent again. Zoom and glitch fire on detected beats; glitch displaces
  horizontal bands of the finished frame by reading the canvas back onto
  itself, so it needs no buffer. Grain is transparent-centred noise composited
  normally rather than grey noise under `overlay`, which is very nearly a
  no-op on a dark stage. Safe mode switches the whole pass off.
- **Overlays** — Spotify-style song card, watermark text, custom
  background image, custom cover art, album-art blurred background
  with live darkness control (beat flash punches through).
- **Video background (new)** — drop or upload a clip and it loops silently
  behind everything, with the same Fill/Fit, zoom and position controls as a
  still, plus 0.25× / 0.5× / 1× speed for the slow-motion look. It is always
  muted (the track is the audio; a second source would be recorded over it)
  and it mirrors the audio's play, pause and seek — so two takes of the same
  range produce the same frames. Nothing special is needed to export it:
  `captureStream` is already reading the canvas. Sits above the image
  background when both are enabled. Video is routed before audio on drop,
  since `.webm` and `.ogg` are containers that can hold either.
- **Framing (new)** — uploaded backgrounds and cover art are no longer just
  centre-cropped to fit. Each gets **Fill** or **Fit whole**, zoom, and
  horizontal/vertical position; the pan sliders disable themselves when the
  whole image already fits, since there'd be nothing to move. Panning is
  clamped to the overflow so you can't drag an image off its own edge and
  open a gap. Cover framing applies to the song card, the Orbit disc *and*
  the blurred backdrop together, so a crop you chose isn't undone behind
  you. Framing resets on each new upload — a crop belongs to the picture it
  was made for.
- **Record video (new)** — exports the finished clip from the browser, no
  screen recorder involved. `cv.captureStream()` pulls frames straight off
  the 1080×1920 canvas and the Web Audio graph feeds a
  `MediaStreamDestination`, so the file contains the render itself: the
  console, the cursor, the window size and any notification that arrives
  mid-take all stay out of it. Rewinds to the top, stops at the end of the
  track, and saves MP4 (H.264/AAC) where the browser supports it, WebM
  otherwise. **Record a section only** takes in/out points (`1:25` to
  `1:45`, or the playhead via **Set**) so a 20-second clip costs 20 seconds
  rather than the whole song. 30 or 60 fps. Recording is real time — a 3-minute song takes
  3 minutes — and the tab must stay visible, since a hidden tab pauses
  `requestAnimationFrame` and freezes the canvas mid-recording.
- **Clean screen** — full-screen preview with the UI hidden; tap to exit.
  Still there as the fallback if you'd rather use your own recorder.
- **Resizable console (new)** — drag the panel edge (240–640 px), or focus
  it and use arrow keys; double-click resets. Width persists. The preview
  sizes itself from `--panel-w`, so the 9:16 frame tracks the drag.
- **Collapsible sections (new)** — eleven `<details>` groups rather than one
  unbroken scroll of ~60 controls (3400 px fully expanded, 720 px folded).
  Track, Playback and Lyrics open by default; which are open persists.
  Native `<summary>` so keyboard and screen-reader behaviour comes free.
  A folded section still shows what's set inside it where that isn't
  obvious from the canvas — *Visuals* reads "Ring · Ember", *Lyrics style*
  "Bebas · 130%", *Background* which layer is winning.
  Regrouped along the way: all three background types sit together instead
  of being split across two sections, beat sensitivity moved next to the
  things it drives, and the old catch-all "Layers" became *Beat reactions*
  and *Overlays*.
- **Settings stick (new)** — mode, theme, layers, sliders, watermark text,
  lyric styling and the capture frame rate are remembered on the device, so
  you set your handle once rather than every session. Deliberately *not*
  remembered: per-track data (title, artist, cover), the lyric sync offset
  (an alignment for one file, wrong to reapply to the next), and anything
  backed by an upload — the image can't survive a reload, so restoring the
  toggle would leave a switch on with nothing behind it. Everything is
  validated on the way back in; a stale or hand-edited entry falls back to
  defaults rather than wedging the app. **Reset settings to defaults** at
  the bottom of the panel clears them — it leaves saved lyric syncs alone.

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

Module dependency rule of thumb: everything may import `config`,
`state`, `utils`; `render` imports the feature modules; `main` imports
everything and owns the DOM. `audio.js` stays lyrics-agnostic — the track
load signals `loadedmetadata` and `vb:tagsdone`, and `main.js` waits on
both before restoring a saved sync or asking LRCLIB. `editor.js` owns only
its modal; every line mutation goes through `lyrics.js` so the playback
view and the autosave can't drift from what's on screen.

Two arrays, deliberately: `lyr.lines` is authoring order (what you read,
possibly with untimed rows mid-sync) and `lyr.timed` is the sorted,
timed-only view the render loop binary-searches. Sorting `lines` in place
would scramble the lyrics the moment a timestamp went backwards.

## Roadmap

- **v2.5** — ~~inline lyrics editor~~ done (tap-to-time, line and word grain)
- **v3** — ~~in-browser export~~ done (`captureStream` + `MediaRecorder`)
- **Next** — ~~refine word timings against the audio~~ done (onset snapping).
  Beyond that, the remaining accuracy is in source separation: onsets from a
  full mix still include percussion, and an isolated vocal stem would remove
  most of what's left. That needs a real model, so it's the first thing here
  that would justify a backend.
- **Later** — offline/faster-than-realtime export via WebCodecs, which needs
  the render loop decoupled from the audio clock so frames can be produced
  on demand rather than as they play. Worth it only if waiting out the song
  becomes the bottleneck. WhisperX stays optional rather than load-bearing:
  word timing is reachable by hand for anyone willing to tap through a song
  once, so transcription would only be saving that effort.

## Credits

Lyrics data from [LRCLIB](https://lrclib.net) — free, open synced-lyrics
database. ID3 reading via [jsmediatags](https://github.com/aadsm/jsmediatags)
(loaded from cdnjs at runtime; the app degrades gracefully without it).
