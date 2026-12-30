# Local video pipeline

This is an optional Python runner around the existing browser app. The static
site still works without Python or dependencies. Run commands from the repo root.

## Install

Python 3.11+ is required. On Windows PowerShell:

```powershell
python -m venv .venv
.venv/Scripts/python -m pip install -r pipeline/requirements.txt
.venv/Scripts/python -m playwright install chromium
```

On macOS/Linux use `.venv/bin/python` in place of `.venv/Scripts/python`.
FFmpeg is taken from PATH when available, otherwise from the bundled
`imageio-ffmpeg` wheel. No separate ffprobe installation is required.
You can skip the Chromium download and pass `--browser-channel msedge` or
`--browser-channel chrome` to use a browser already installed on your machine.

## Try without an API key

```powershell
.venv/Scripts/python -m pipeline.run demo/track.wav --lyrics demo/track.lrc --no-ai --seconds 8
```

This analyses the track, estimates/snaps word timings, captures up to eight
preview stills, renders an eight-second excerpt offline, muxes it with the song
into an MP4, checks the entire video, and samples frames from that MP4. A
dedicated Chromium window opens; `--headless` works for unattended environments.

`--no-ai` deliberately ends in `needs-a-look` with exit code 2, even if media
checks pass. It does not pretend a subjective review took place. For just
analysis use `--analyse-only`; for stills use `--preview-only`.

## Style variants

```powershell
.venv/Scripts/python -m pipeline.run 'song.mp3' --lyrics 'song.lrc' --excerpt --variants 3 --headless
.venv/Scripts/python -m pipeline.run 'song.mp3' --lyrics 'song.lrc' --excerpt --styles wave,vinyl,minimal --cover 'cover.jpg'
```

`--variants N` (1..5) renders the same excerpt in N clearly different styles so
you can pick one. No model is called and no API key is needed. It works with
`--excerpt`, `--from`/`--seconds` and the whole song, and cannot be combined
with `--settings`, `--preview-only` or `--render realtime`. No real-time
previews are captured.

The run folder gets `variants/1-<style>/` (`video.mp4`, `settings.json`,
`hard-checks.json`, sampled `frames/`) and `variants/overview.jpg`: one row per
variant, four frames each at the same song times. `report.json` records
`intensity` and, under `variants`, every pick with its settings, score and
reasons. To reuse a look, pass its `settings.json` to `--settings`.

| Style | Look | Preferred intensity | Needs |
| --- | --- | --- | --- |
| `impact` | ember bars, huge popping words, shake and flash | 0.65-1.0 | |
| `neon` | neon ring with long trails, spotlit words | 0.5-0.85 | |
| `kinetic` | one giant word at a time, no visualiser | 0.7-1.0 | word-timed lyrics |
| `vinyl` | spinning cover disc with a song card, karaoke sweep | 0.2-0.55 | |
| `wave` | scrolling waveform, serif words fading in | 0.0-0.4 | |
| `poster` | the title as huge spectrum-filled type | 0.35-0.7 | title of at most 12 characters |
| `minimal` | blurred cover background, serif words only | 0.0-0.4 | cover art and word-timed lyrics |
| `glitch` | neon waveform with glitch slices and shake | 0.65-1.0 | |
| `blackhole` | tilted accretion disk and kinetic poster lyrics | 0.45-0.8 | |
| `crystal` | refracting gemstone with layered serif lyrics | 0.2-0.6 | |
| `galaxy` | spiral star field with serif phrases | 0.18-0.52 | |
| `tunnel` | neon tunnel with rolling words | 0.53-0.8 | |
| `shatter` | fracturing sphere with poster lyrics | 0.6-0.85 | |

With cover art `vinyl`, `wave` and `minimal` take their colours from it, and
`kinetic` gets the blurred cover as its background; the others keep their own
palette and do not show the cover, so variants stay apart. All styles but `vinyl`
animate single words, so they are left out if shown lyrics have no word timings
(estimated timings count). With `--instrumental` only `kinetic` and `minimal`
drop out. Cover art may be `--cover`, embedded in the file or found online (see
[Cover art](#cover-art)).

How the styles are chosen (a heuristic, not a judgement of the song):

- Intensity 0..1 describes the rendered range only: 65 % loudness (-24 dBFS is
  0, -10 is 1) and 35 % spectral brightness (1000 Hz is 0, 3500 Hz is 1).
  Tempo and rhythmic punch are not used.
- Each style scores highest in its preferred range. Picks are made one at a
  time, with a penalty for repeating a visual mode (0.2), theme (0.15) or lyric
  animation (0.15). The same input gives the same picks.
- Glitch, zoom, shake and trails are scaled from 0.7x to 1.15x with intensity.
  Below 0.3, flash and shake are off. Font, size, position and outline are never
  changed.

`--styles a,b` renders exactly the named styles (this implies variant mode). A
name the track cannot use is skipped with a warning; if none is left the run
fails. An unknown name is a command-line error.

A variant that fails to render is recorded and the others still run. The status
is `variants-ready` (exit 0) when every rendered variant passed the video
checks, otherwise `needs-a-look` (exit 2). It is never `approved`.

`--no-ai` without `--settings` also uses the best-ranked style.

## Fonts

The pipeline serves Anton, Bebas Neue, Playfair Display and Space Grotesk
(latin and latin-ext) from `assets/fonts/`, so renders do not depend on
Google Fonts. All four are under the SIL Open Font License 1.1; the licence
texts are next to the files. If the lyric font or Space Grotesk (song card,
watermark) still fails to load, the report and console name it (`render.font`). The website itself still loads Google
Fonts.

## Lyrics and LRCLIB

The first source that applies is used:

1. `--instrumental`: no lyrics and no lookup.
2. A `--lyrics` file already word-timed on most lines: kept as is, no lookup.
3. A word-timed record from [lrclib.net](https://lrclib.net) that passes
   verification against the audio.
4. Your `--lyrics` file.
5. Without `--lyrics`: LRCLIB line-synced lyrics of the matching record with the
   closest duration. Their timing is **unverified** (the report says so) and
   words are estimated as usual. With no match either, the lyric gate fails.

The lookup needs a title and artist: `--title`/`--artist`, else the audio
file's tags, else an `Artist - Title` filename. Otherwise it is skipped. A
record must match title and artist (ignoring case, punctuation and feat. or
remaster suffixes), be within 3 s of the audio's length and, if you gave
`--lyrics`, have similar text. Its word starts are then compared with where new
sound appears in the voice band; it is accepted only if they fit clearly better
than the same timings moved anywhere from 0.3 to 5 s, and a correction of at
most 0.2 s is applied.

The lyrics actually used are saved as `lyrics.lrc` in the run folder.
`lyrics_source` in `report.json` records the source, record id, score `z`,
shift, why other records were rejected, and why a lookup was skipped.

**Privacy:** the lookup sends the title and artist to lrclib.net. Audio and your
lyrics file are not sent. `--no-lrclib` turns the lookup off; network errors
only cause a fallback.

**Limits:** the verification thresholds were tuned on one song. Accepted means
the timings fit the audio's onsets, not that they are proven correct; a dense
or very steady mix can mislead it in either direction. Listen before posting.

## Cover art

The first source that applies is used:

1. `--cover`.
2. A picture embedded in the audio file.
3. A search by title and artist: the iTunes Search API, then the Deezer API if
   iTunes has no usable match (or the request or image fails). No key is needed.
4. No cover.

The title and artist are found as for LRCLIB (below); if unknown, the search is
skipped. `--no-cover-lookup` turns it off, and `--analyse-only` never searches.
A found image is saved as `cover.jpg` or `cover.png` in the run folder and used
exactly like `--cover`, including for style choice and, in AI mode, by the
Director. `cover_source` in `report.json` records `source` (`file`, `embedded`,
`itunes`, `deezer` or `null`), the matched title, artist, release and image URL,
and in `skipped` why there is no cover.

A release is accepted only if the title matches (ignoring case, punctuation and
suffixes such as "from ...", feat. or remaster), your artist is one of those
credited and the length is within 3 s of the audio. Remixes, mixes, edits,
live, acoustic, instrumental, sped up, slowed, cover, karaoke and similar
versions, named in the track or the release, are rejected unless your title says
so too. The single (release named like the track) is preferred, then albums,
then compilations.

**Privacy:** the search sends the title and artist to Apple and, for the
fallback, to Deezer; the image is then downloaded from their image hosts. Audio
and lyrics are not sent.

**Limits:** matching relies on what the services say, so a wrong or missing
cover is possible; check it. Rejecting on doubt also loses some right ones, for
example a song whose album title contains "Live" or "Mix", or a credit spelled
differently from yours. Images under 500 px are refused.

Found artwork is normally copyrighted, and using it is your decision.

## Automatic excerpt

```powershell
.venv/Scripts/python -m pipeline.run 'song.mp3' --lyrics 'song.lrc' --analyse-only
.venv/Scripts/python -m pipeline.run 'song.mp3' --lyrics 'song.lrc' --excerpt --no-ai
```

Every run writes up to three ranked, clearly different candidates to
`excerpts` in `analysis.json`, each with `start`, `end`, `score`, `kind`
(`chorus`, `drop` or `energy`) and the component scores in `reasons`, so
`--analyse-only` shows them without rendering. `--excerpt` renders the first
one and records it as `excerpt` in `report.json`; it cannot be combined with
`--from` or `--seconds`. To use another candidate, pass its values to `--from`
and `--seconds` (`end - start`). `--excerpt-length MIN MAX` sets the length in
seconds, default 15 30.

This is a heuristic, not proof that it found the chorus or the drop; listen
before posting. It combines repeated lyric lines, repeated harmony and timbre,
loudness relative to the song, energy rises, and penalties for silence and long
unsung stretches. Lyric edges are inferred: LRC gives line starts only, so a
line is assumed to last until the next timestamp, capped by its word count.
A held note can outlast that guess. If no window of the requested length avoids
every line, the length wins and `reasons.cuts_no_line` is `false`. Without
lyrics (or with `--instrumental`) the choice rests on audio alone and is
noticeably less reliable, and `cuts_no_line` is `null`.

## Render modes

`--render offline` (default) steps through the take frame by frame at 30 fps.
Nothing plays and no clock is involved: the track is decoded, the analysers are
emulated over the samples, random effects come from `--seed`, and each canvas
frame is encoded with WebCodecs (H.264, about 12 Mbps, keyframe every 2 s).
ffmpeg copies that video stream and adds the matching stretch of the song as
AAC; if the copy fails it re-encodes with libx264, and the attempt's `mux`
field in `report.json` says which happened. The same track, settings, range, seed, browser and machine give
pixel-identical canvas frames; the encoded bytes are not guaranteed to match.
The window does not need to stay visible. Speed depends on the GPU and the
effects used; `report.json` records `render.wall_seconds`.

It needs a browser whose WebCodecs can encode 1080x1920 H.264. It fails with an
explicit error otherwise; use another `--browser-channel` or `--render realtime`.

An excerpt starting mid-song would begin with an empty waveform and no trails.
The pipeline therefore draws, without encoding, the 9 seconds before the start
for the `wave` mode and 1 second otherwise, as far as the song allows. The
first encoded frame and the audio still start exactly at `--from`.

What is still approximate, compared with watching the app play:

- The analyser emulation follows the Web Audio processing steps but is not
  bit-identical to the browser's. Smoothing is scaled to the export frame rate,
  and beat detection compares frames 33 ms apart instead of one display frame,
  so it can pick slightly different beats.
- A video background is seeked for every frame, which is slow, and its frame
  accuracy depends on the browser's decoder.
- Identical frames are not promised across different GPUs, drivers, browser
  versions or audio output sample rates. A font that fails to load falls back,
  which changes the text.

`--render realtime` is the previous path: MediaRecorder captures real playback
and ffmpeg re-encodes it. Keep the window visible while it records. Rendering is
not repeatable there.

The page function is also usable directly from `automation.html`:
`pipeline.renderOffline({from, to, fps, seed, warmup})` downloads `offline.h264`;
add `encode:false, hashFrames:true` to get per-frame pixel hashes instead.

## Director and Critic

Set credentials in your environment, never in a checked-in file:

```powershell
$env:OPENAI_API_KEY = '<your API key>'
$env:OPENAI_MODEL = '<vision model supporting Responses structured outputs>'
.venv/Scripts/python -m pipeline.run 'song.mp3' --lyrics 'song.lrc' --cover 'cover.jpg'
```

The model is explicit: choose one available to your API account. Optionally use
`--critic-model` or `OPENAI_CRITIC_MODEL` for a separate model. Director and Critic
always use separate stateless calls, even when using the same model. Analysis,
lyrics, metadata, cover art, and review frames are sent to OpenAI in AI mode;
the source audio stays local. Requests use `store=False`.

Responses use strict JSON schemas through the
[Responses API](https://developers.openai.com/api/docs/guides/structured-outputs).
Settings are additionally validated in JavaScript before any mutation. The
Director's schema derives enums and numeric limits from the app, and exposes
only creative settings. Custom palettes are currently available through an
explicit settings file, rather than the Director schema.
Director and Critic replies are also checked locally against that schema before
use: missing/extra fields, wrong types, invalid scores and out-of-range values
fail the run. The Director receives the render range; its schema fixes the
lyrics toggle for vocal/instrumental tracks and excludes Auto/art background
when no cover is available. The Critic receives cover art as a labelled reference
in addition to the video frames.

Other useful options:

- `--title`, `--artist`: override embedded metadata.
- `--no-lrclib`: do not look lyrics up on lrclib.net.
- `--no-cover-lookup`: do not search for cover art.
- `--settings settings.json`: validated starting settings; AI may revise them.
- `--from 30 --seconds 15`: export a specific excerpt; omission exports the song.
- `--instrumental`: explicitly waive lyric requirements and hide lyrics.
- `--preview-rounds 1..3`: maximum total preview candidates per render attempt.
- `--render-attempts 1..3`: maximum total full renders; default 2.
- `--render offline|realtime`: how the full take is produced; default offline.
- `--seed N`: random seed for offline particles, shake, grain and glitch.
- `--min-onset-coverage 0.6`: required assignment fraction among estimated words.
- `--output PATH`: parent directory for unique run folders; default `runs/`.

## Review and failure behavior

Each run includes `analysis.json`, `track.json`, `report.json`, and attempt
folders with settings, preview frames, reviews, captures, MP4s and final frames.
Each preview's `frames.json` pairs filenames with requested and actual song
timestamps. Every candidate starts from default preferences before its settings
are applied, so omitted settings cannot leak from an earlier candidate into its
review and then disappear in the fresh full renderer.
The report records the input audio hash, configuration, checks and status.
Successful AI-reviewed MP4s are copied to `approved/video.mp4`. Any failure or
skipped review creates `needs-a-look/report.json` and, if available,
`needs-a-look/video.mp4`. No files are uploaded or published.

Vocal tracks need synced lyrics, from `--lyrics` or LRCLIB. Missing or plain
lyrics fail before rendering. Enhanced LRC word timings are preserved;
estimated words can be snapped to onsets. The `onset_coverage` check is the
share of words that are either timed by the lyrics or estimated and assigned
to an onset (`word_timing` in the report has the counts); low coverage routes
to human review rather than trying new visual settings. It measures
assignments, not correctness; the onset detector cannot prove the singer said a
word there.

Code checks duration, 1080x1920 dimensions, audible audio, near-black runs of
100 ms or longer, and frozen runs of two seconds or longer by decoding the
whole encoded video. Audio below -70 dB mean fails the audible check. These are
conservative production gates; a deliberately static or unusually quiet video
may require review. They do not prove exact audiovisual synchronization.

The Critic scores legibility, mood and composition from 1 to 5; code requires
all three to score at least 4. Empty frame sets cannot be reviewed. Stills include
the longest lyric line visible in the selected range, quiet/loud moments,
up to two energy-rise candidates, and distributed moments. Previews clear previous
particle/trail history and use real playback with 1.5 seconds of warm-up (nine
seconds for the scrolling waveform, limited by the track start). They are
appearance approximations: random particles,
trails, waveform history and rotation will differ from a full take. Previews are
still real playback even when the take is rendered offline. The full take starts
with fresh renderer state, and final review samples the encoded video. Motion
taste and precise lyric synchronization need human review; short motion previews
are future work.

Media/lyric failures stop immediately because changing visual settings cannot
reliably fix them. Subjective final-review failures may return to the Director,
within the full-render cap. Exhausting preview rounds skips the expensive take.

Exit codes: 0 analysed/preview-approved/approved/variants-ready; 2 needs human
attention (also the command-line errors).

## Tests

`.venv/Scripts/python -m tests` runs everything, four test processes at a time
(`--jobs N`) at below-normal priority. Words select the tests whose id contains any
of them, e.g. `.venv/Scripts/python -m tests photo migration`. Browser tests draw on
the GPU by default. Single modules also run on their own:

```powershell
node tests/test_settings.mjs
.venv/Scripts/python -m unittest tests.test_pipeline
.venv/Scripts/python -m unittest tests.test_review
.venv/Scripts/python -m unittest tests.test_review_browser
.venv/Scripts/python -m unittest tests.test_browser
```

The existing `tests/test.html` suite remains the regression check for browser code.
`test_browser` runs it and also renders the demo track offline several times to
check that the frame hashes repeat, that warm-up and earlier variants do not
change a take, and that the bundled fonts load. The tests use Playwright's Chromium
(`playwright install chromium`) unless `PIPELINE_BROWSER_CHANNEL=msedge` (or
`chrome`) picks an installed browser.

## Next milestones

- Previews on the offline renderer (they are still real playback) and short motion review clips.
- Tune the LRCLIB verification on more songs.
- TikTok inbox upload after developer app/scope approval and account authorization.
  The local pipeline deliberately stops at a reviewable MP4 in this version.
