# VB Visualizer

Browser-first music visualizer, 9:16 for TikTok, Reels and Shorts or 16:9 for
YouTube. Drop in a track, get
reactive visuals with synced lyrics, export the video. No backend, no build
step — plain ES modules.

**[Live demo](https://mekr0t.github.io/vb-visualiser/)** — loads with sample content so you can try it immediately.

## Run it

For automated audio analysis, Director/Critic review and local MP4 production,
see [the optional Python pipeline](pipeline/README.md). The browser app below
continues to run independently.

ES modules don't load from `file://`, so serve the folder:

```bash
python -m http.server 8000
```

Then open <http://localhost:8000>. Any static server works (VS Code Live
Server, `npx serve`, GitHub Pages, Netlify). There is no build step and no npm
install — `package.json` exists only to mark the project as `"type": "module"`
for tooling.

## Features

- Beat-reactive visual modes, color themes and effects.
- Synced lyrics from LRCLIB or your own file, timed to the word.
- MP4 export in the browser, in 9:16 or 16:9.
- Projects with autosave, versions and backups.
- Style presets, Smart Create, a timeline with cuts, and undo.

The [user guide](docs/guide.md) describes each of them.

## Browsers

| | App | Export MP4 | Record in real time |
|---|---|---|---|
| Edge, Chrome (desktop) | yes | yes | MP4 or WebM |
| Firefox | yes | no, it can't encode AAC | WebM |
| Safari on iPhone | yes | yes, its faulty sound description is repaired | not tested |
| Safari on Mac, Android | not tested on real devices | needs WebCodecs with AAC | depends on the browser |

Tested with Edge 159, Chromium 149 and Firefox 157 on Windows, and in Safari on
a real iPhone over HTTPS: MP4 export with sound, and playing and seeking after a
refresh. Android has not been tried on a real phone, and phone layouts are
checked by emulation. Held sideways, a phone shows the picture and the
panel side by side. To try a real phone, open the deployed site
(encoders need HTTPS), then: play the sample, turn the phone on its side, open
every panel, export a 10s clip and play the file from the gallery.

On a weak computer Galaxy, Bars and Shatter are the first to drop frames while
playing. **Safe mode** (Adjust → Beat reactions) helps. An export draws frame by
frame outside real time, so it only takes longer and loses nothing.

## Folders

```
index.html   The app's page
css/         Styles, in parts joined by global.css
js/          The app, grouped by job (core, audio, lyrics, render, edit, export, projects, ui)
assets/      Fonts and the link preview image
demo/        The placeholder track and sample lyrics
pipeline/    Optional Python pipeline
tools/       Scripts that generate the preview image and the demo track
tests/       Tests
docs/        Documentation
```

## Documentation

- [User guide](docs/guide.md): using the app.
- [Development](docs/development.md): demo mode, deploying, tests and code structure.
- [Python pipeline](pipeline/README.md): automated analysis, review and MP4 production.

## Credits

Lyrics data from [LRCLIB](https://lrclib.net) — free, open synced-lyrics
database. YAML parsing via [js-yaml](https://github.com/nodeca/js-yaml), vendored
with its licence in `js/vendor/`. ID3 reading via [jsmediatags](https://github.com/aadsm/jsmediatags),
loaded from cdnjs at runtime under a pinned SRI hash; the app degrades
gracefully without it.
