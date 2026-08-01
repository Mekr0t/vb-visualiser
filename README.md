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
js/lyrics.js        LRC parsing, LRCLIB fetch/search, timing, ingestion
js/render.js        Frame loop, visual modes, lyrics stack, overlays
js/main.js          Entry point — all DOM bindings and orchestration
```

Module dependency rule of thumb: everything may import `config`,
`state`, `utils`; `render` imports the feature modules; `main` imports
everything and owns the DOM. `audio.js` stays lyrics-agnostic — the
LRCLIB auto-fetch is wired in `main.js` off `loadedmetadata`.

## Roadmap

- **v2.5** — inline lyrics editor (fix lines/timings before recording)
- **v3** — WhisperX backend for word-level karaoke timing (Flask,
  GPU transcription with CPU fallback) — now only needed for tracks with
  no enhanced `.lrc`, since word tags are honoured when present; real export pipeline
  (OfflineAudioContext + WebCodecs) if screen recording stops being
  good enough

## Credits

Lyrics data from [LRCLIB](https://lrclib.net) — free, open synced-lyrics
database. ID3 reading via [jsmediatags](https://github.com/aadsm/jsmediatags)
(loaded from cdnjs at runtime; the app degrades gracefully without it).
