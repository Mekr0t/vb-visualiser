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

## Features (v2.0)

- **Local audio** — MP3/WAV via drag & drop anywhere or file picker.
  ID3 tags fill title / artist / cover art (editable, replaceable).
  Drag & drop routes by file type: audio loads as the track, images become
  the custom background, `.lrc`/`.txt` become lyrics.
- **Three modes** — Bars, Orbit (spectrum around rotating cover disc),
  Ring (waveform). Four themes: Studio (default), Neon, Ember, Soda.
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
  Optional karaoke sweep — **word-accurate** on enhanced `.lrc` files
  (per-word `<mm:ss.xx>` tags), falling back to a line-duration fill when
  the file only carries line timings.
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
  Also: click any timestamp to set it from the playhead, ±100 ms nudges,
  inline text editing, add/delete lines, and **Export .lrc** (word timings
  included as enhanced tags, so it round-trips).
  Timestamps are lower-clamped against the line above, so a stray early tap
  can't scramble the running order — rows that still conflict are flagged
  rather than silently re-sorted. Work autosaves to `localStorage` against
  the audio file (not the title fields, so renaming doesn't orphan it) and
  is restored on reload *in preference to* the LRCLIB auto-fetch.
- **Overlays** — Spotify-style song card, watermark text, custom
  background image, custom cover art, album-art blurred background
  with live darkness control (beat flash punches through).
- **Clean screen** — hides all UI for screen recording; tap to exit.

## Keyboard

| Key | Action |
|---|---|
| Space | Play / pause |
| M | Cycle visual mode |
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
js/config.js        Canvas size, themes, mode list, reduced-motion flag
js/state.js         Single shared mutable state object
js/utils.js         Canvas + color + misc helpers
js/audio.js         <audio> element, Web Audio graph, file/tag loading
js/assets.js        Prerendered backgrounds, effective-cover-art logic
js/beat.js          Spectral-flux onset detection (per-frame dynamics)
js/particles.js     Burst + ambient particle system
js/lyrics.js        LRC parsing, LRCLIB fetch/search, timing, editing, autosave
js/editor.js        Tap-to-time lyrics editor (modal UI)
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
- **v3** — in-browser export via `canvas.captureStream()` + `MediaRecorder`
  (audio tapped off the existing graph through a `MediaStreamDestination`),
  to replace screen recording; WebCodecs only if that proves not good
  enough. WhisperX remains optional rather than load-bearing: word timing
  is now reachable by hand for anyone willing to tap through a song once.

## Credits

Lyrics data from [LRCLIB](https://lrclib.net) — free, open synced-lyrics
database. ID3 reading via [jsmediatags](https://github.com/aadsm/jsmediatags)
(loaded from cdnjs at runtime; the app degrades gracefully without it).
