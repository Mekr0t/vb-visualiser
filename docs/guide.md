# User guide

How to use the app. See also the [README](../README.md) and the [development notes](development.md).

## Features

**Audio and metadata** — MP3, WAV, M4A, FLAC and friends, by drag & drop
anywhere or file picker. ID3 tags fill title, artist and cover art, all
editable. Dropping routes by what the file actually is: audio becomes the track,
video and images become backgrounds, `.lrc`/`.txt` files and dragged text become
lyrics. A picture the browser can't read, such as a HEIC outside Safari, is named and
leaves the one there was.

**Thirteen visual modes** — Particle Galaxy projects 6,500 stars along
three spiral arms. Infinity Tunnel accelerates through neon rings on strong
attacks. Shatter splits a sphere into 128 pieces that reassemble in 2.2 seconds.
These three styles use the same local track analysis even when the optional
Director camera is off. Quiet passages can have no bursts. Safe mode or
reduced motion holds their geometry still.

Black Hole pairs a stylised gravitational lens and a
tilted accretion disk with Kinetic Poster. Crystal traces reflections and
refraction through a cut gemstone, paired with Cover Story. Both use a
simpler Canvas drawing if WebGL is unavailable. Knot and Alloy are reactive WebGL surfaces with a
wireframe fallback. Silk draws a ribbon of light. Other modes include Bars;
Orbit, a spectrum around a rotating cover disc;
Ring, a waveform; Wave, a DAW-style scrolling history where time runs along the
frame rather than radiating from a centre; and Type, which makes the letters the
visualiser, cutting big text out of a live spectrum. Or off entirely (`V`) for
the plain lyric-video look, with flash and particles still firing from where the
visual would have been. Pausing holds the last frame drawn rather than
collapsing to a flat line. A few seconds later the app stops drawing
altogether, film grain included, until something changes.

**Seven themes** — Studio, Neon, Ember, Soda, plus **Auto**, which extracts a
palette from the cover art — discarding the near-black, near-white and near-grey
pixels album art is mostly made of, and placing the winners by *perceived*
brightness so a saturated red isn't bleached to match a yellow — and **Custom**,
three accents and a background, seedable from Auto. A monochrome cover gets a
grey ramp rather than invented colour. **Image** takes its colours from your
background photo, in the same way.

**Composing around a photo** — with a background image loaded, *Background*
offers a **Focus point**: click or tap what matters in the photo, or move the
point with the arrow keys. Both formats are then cropped to keep it in view, and
**Protected area** says how much room it needs. **Text position** puts the lyrics
below, above, beside or across the middle, separately for 9:16 and 16:9, with an
optional shade behind them. **Suggest from photo** picks a position and shade for
both; nothing changes until you press it. Only some animations can move (Simple
lines, Phrase focus and the word effects). The position sliders still correct the
crop; placing the point anew with a click or tap sets them back to 0.

**Camera movement** — the photo slowly pushes in and drifts along one path for
the whole song: calm in the verses, closest in the chorus or drop, with a small
punch on a few strong hits. Cuts and style changes don't restart it, and
**Movement amount** sets how far it goes. The photo never shows a bare edge, the
focus point stays in view, and where there isn't room it simply moves less; with
*Fit whole* the photo stays whole, starting a little smaller. It stands still in
Safe mode and while your system asks for reduced motion. A video background
covers the photo; **Show the photo instead** switches the video off. A song that
can't be analysed gets even movement, and the panel says so; switching movement
off and on tries again. An export or a recording waits for whatever analysis its
picture goes by, the Director's and that of the scenes with depth included, says
so, and can be cancelled meanwhile. If the song can't be analysed the video is
made all the same: the photo moves evenly, the Director's camera stands still and
Particle Galaxy, Infinity Tunnel and Shatter move without their bursts, just as in
the preview. The message about the saved file mentions it.

**Photo animation** — makes the photo the video. **Animate Image** draws no
visualiser at all, whatever style or scene is active, and the Visuals section
says so; **Image + Visualizer** keeps both. Either switches Camera movement on,
which you can switch off again, and gives the photo transitions of its own, see
[Timeline](#timeline). It needs the photo to be on: with **Custom background**
off or a video background on top, the video looks as it does with **Off**, and
the panel says what it is waiting for.
A photo can be composed without a song; movement and cuts follow the music once
there is one. **Lyrics** is the same switch as Show lyrics, and hiding them keeps
their timings.

**Beat reactions** — spectral-flux detection on a dedicated unsmoothed analyser
drives flash, particle bursts and optional screen shake, with a sensitivity
control over how many beats count. Motion scales by the frame delta, so a
project looks the same at 60 Hz, 120 Hz, or on a machine dropping frames. On
displays faster than 100 Hz the live picture is drawn at an even 50-72 fps;
recording takes every frame.

**Lyrics** — auto-fetched from [LRCLIB](https://lrclib.net) on track load, with
a search picker when the exact match misses. Synced LRC renders as a 3-line
stack, active line centred and neighbours ghosted; plain-lyrics results get
evenly distributed timing, clearly labelled as approximate. Manual fallback:
upload, paste or drop `.lrc` or plain text. Sync offset ±3 s, also on `[` / `]`.

**Word timings from LRCLIB** — many records also carry crowd-sourced per-word
times, often a second or so off, so they are checked against the loaded audio
before being used automatically: word starts have to sit on onsets much better
than at any other shift (the same test the [pipeline](../pipeline/README.md)
applies; it runs locally and the audio never leaves the browser). The
line-synced lyrics appear first; if the record's words don't fit, other records of the same song
are tried, and if none fits the line times stay and the status says so. A record
you pick yourself gets its word timings even if they don't fit or can't be
checked, unshifted and with a warning; only unreadable ones are left out. A new
track, a manual pick, an edit or a restored sync made meanwhile always wins.
In the search list, records are badged **Word sync**, **Synced** or **Plain**;
word-synced ones about as long as your track are then marked ✓ or *off*, and a
length that differs by more than 3 s is flagged. With no track loaded, a picked
record's words are used unverified. The check needs at least 30 words.

**Art styles** — Afterglow pairs a layered mountain landscape and moving
reflections with serif film titles. Rough Print uses torn edges, halftone
dots and stamped words. Liquid Chrome pairs a deforming silver ring with
reflective lettering. Type Helix wraps the active line around a spiral,
with offset pairs of words in front. Without lyrics the helix uses bars.
Each scene takes its visual from its style card; **Lyrics → Animation** changes
the text of the whole video.

**Depth type** — Choose the style card for a neon Alloy scene, or select
**Lyrics → Animation → Depth type** to keep your current visual. When set
on the base style, this animation and its font continue across timeline cuts.
The next word travels behind the object and comes forward on its timestamp.
Time individual syllables in enhanced LRC by placing tags inside a word,
for example `[00:15.05]<00:15.05>po<00:15.41>ma<00:15.83>ly <00:16.20>zmyje`.
Keep a space between distinct words. With word times alone the pulse uses
an approximate vowel-based split. This leaves saved timestamps untouched.
Lines without timed words use the full phrase. Reduced motion keeps a static
foreground word and hides the rear pass.

**Spatial lyrics** — *Satellite* wraps the line around Knot or Alloy with
depth-tested WebGL lettering. The current word stays in front. Without
WebGL the wireframe carries a flat caption instead. *Cover story* places
the main word behind the visual and pairs an italic foreground with a
smaller sans-serif lead-in. Both keep a readable phrase when only line
times are available. Each animation can also be chosen under Lyrics.

**Lyric animation** — Choose Chrome knot for a stacked *Kinetic poster*
or Molten for *Word roll*. For line-timed songs, use **Estimate word timings**
on the Style tab to activate individual word movement. Without word timings
these styles animate a complete line. *Phrase focus* groups up to three
timed words. *Karaoke sweep* fills the line as it plays,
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

**Dynamic Director** — Enable this on the Style tab to analyse track energy
and bass locally. The seek bar shows the amplitude envelope, with white
markers at sustained energy jumps. The camera pulls back for quieter sections,
pushes in around jumps and reframes the lyrics. Intro and outro are timed
relative to the full song. The camera follows energy only; the verse and
chorus labels of the **Sections** lane play no part in it. Safe mode and reduced motion suppress camera movement.

**Format** (in Export) — 9:16 at 1080×1920 or 16:9 at 1920×1080. It belongs to
the project: saved with it, in its versions and backups, and one step in Undo.
Projects from before the choice open as 9:16. A new song starts in the format
used last, like the rest of the look. The wide picture has a layout of its own:
visual above, longer lyric lines in the lower third, the song card in the lower
left corner, and full-width bars, waves and landscapes. Lyrics stay clear of the
card at every size and height. Uploaded backgrounds are cropped anew for each
format, so check their framing after switching. A word too wide for the picture
shrinks to fit, and a very long line takes more rows rather than tiny letters. Style cards and the animation
and transition tiles always show the vertical picture; the photo's transition
tiles, Smart Create, Compare, hover previews and project pictures show the
project's own. The format can't
change during a recording or an export, and the Python pipeline makes vertical
video only.

**Export MP4** — WebCodecs encodes each frame at 30 or 60 fps.
The browser combines H.264 video and AAC audio locally using the bundled
`mp4-muxer` 5.2.2 (MIT, see `js/vendor/mp4-muxer.LICENSE`). Use localhost
or HTTPS and a browser with both encoders; the panel says so where one is missing.
Where only 60 fps can't be encoded, choose 30 fps.
The dialog shows how far it is and about how long is left. You can switch to
another tab meanwhile, but keep the browser open and the computer awake. A full
song is fine: five minutes at 60 fps of a photo with a visualiser and lyrics made a
file of about 440 MB in under six minutes on a laptop-class GPU (Radeon 780M). All
browser processes together took 1.5 GB at most and 1.1 GB at the end. Both formats
took nine to ten and a half minutes and 2.1 GB at most. Animating the photo costs no
time in 9:16 alone and about a minute and a half for such a song with both files.
Memory for the finished file is freed once it is saved, or after several files
with the next export or song.

**Other ways to record**, folded away below, holds two more. **Record in real time**
uses MediaRecorder instead (MP4 or WebM). Keep the tab visible for live
recording. **Clean screen** (also C) hides everything but the
picture for an external recorder.

**Export several files** (a switch above the button, off by default) makes the
9:16 and the 16:9 MP4 with one click, whatever the project's format. Each takes
the **Selected range** (From/To, or the full song without them), the **Full
song**, or **Don't export**: to begin with the selection as 9:16 (a Best part,
say) and the full song as 16:9. The files are rendered one after the other with
the same frame rate, and each downloads as soon as it is done, with ` 9x16` or
` 16x9` after its name. The browser may ask to allow several downloads; the
finished files also stay as links under the button until the next export or
another song. **Cancel** stops the current file and the rest. A file that fails
is named and the other is still made. Real-time recording still makes one file,
in the project's format. The three choices are remembered like the frame rate
and are not undo steps.

**Safe zones** (in Export) shade what TikTok, Reels or Shorts cover with their
own buttons and captions, and outline the clear area. It is an overlay on the
preview, never part of the canvas, so no export or recording contains it; Clean
screen, the full screen player and the start screen hide it. These platforms
are vertical, so in 16:9 it is off and the choice waits. Margins on
1080×1920, in `js/ui/safezones.js`:

| | Top | Bottom | Left | Right |
|---|---|---|---|---|
| TikTok | 240 | 660 | 120 | 120, plus a 180 px button column from y=840 |
| Reels | 269 | 672 | 65 | 65 |
| Shorts | 288 | 672 | 48 | 192 |

They come from the platforms' ad safe-zone templates as reported by third
parties. Ordinary posts have no official numbers, so treat them as approximate.

**Console** — Style, Lyrics, Adjust and Export tabs, resizable from 240 to
640 px. Folded sections still say what's set inside them where the canvas
doesn't make it obvious. Look, layers and lyric styling persist per device and
are validated on the way back in, so a stale entry falls back to defaults rather
than wedging the app. Per-track settings and uploads are part of Projects.

## Projects

Opening a song starts a local project. Wait for **Saved locally** before
closing the editor. **Projects** shows them as cards with a picture of each
look, its length, number of scenes and when it was last edited. Click a card
to open it. Its ⋯ menu renames, duplicates, exports, deletes it or shows its
history. With more than six projects you can search by name and sort by last
edit, name or creation. **Resume** on the start screen opens the latest one.

A card's picture is drawn when the project is saved and something visible has
changed. It is kept beside the project, not in its versions or backups, and is
drawn again from the saved style and lyrics where it is missing (older,
imported or restored projects). Such a picture can't show cover art embedded
in the audio file until the project is opened, and a video background is never
in the picture.

A project stores the audio, background and
cover uploads, framing, typography, lyric and word timestamps, sync offset,
scene cuts, transitions, export range and playback position. Loading another
track starts a separate project. The fixed showcase does not save projects.

Choose **Save version** for a checkpoint. Automatic checkpoints retain the
previous state on changes at least a minute apart. The latest 12 manual and
automatic checkpoints are kept in addition to the current edit. **⋯ → History →
Restore as copy** opens a previous version without overwriting newer edits.
**Duplicate** creates an independent edit sharing the same stored media.
**Delete** asks on the card itself. To delete the open project, switch to
another one or choose **New project** first.

### Portable backups

In **Projects**, choose **⋯ → Export .vbproject** on any saved project. The browser
downloads a single editable backup containing the latest saved edit, retained
checkpoints and all media they reference, including older uploads. Shared files
are included once. The backup is unencrypted and can be as large as the original
media combined. Use the main **Export** button for a finished video.

On the destination device, choose **Projects → Import project** and select
the backup. VB Studio checks the format and CRC32 checksums before saving
the project and its media together. Import opens an independent copy and adds
an “imported” suffix if the name is taken. Keep the backup outside browser
storage and export again after further edits.

Projects live in IndexedDB for the current browser profile and site address.
Changing ports, browsers or devices does not transfer them. Clearing site
data, private browsing or browser storage eviction can remove saved work.
Keep the original media. If another tab saves first, use **Save my edits as
a copy** in Projects to keep both edits.

## Workspaces

On the first screen choose a local audio file, drop it on the page or try
**City of Glass**. This optional sample pairs the bundled instrumental with
word timestamps in `demo/sample.lrc`. It opens at the first line. **Use my
song** replaces it while keeping your style. The fixed showcase above still
uses the original line-timed demo.

The compact player offers **Add lyrics** or **Play first line**. In Export,
**10s clip** selects ten seconds starting at the playhead's whole second,
moving the start back if necessary to fit. **Custom** lets you type From and To
or take them from the playhead. Select **Full song** for the
complete track. Loading a new track clears the previous export range.

**Best part** (15, 30 or 60 s) sets the range to the most interesting stretch of
about that length and moves the playhead there, so you can listen first. It
weighs the sections Smart Create detects (chorus and drop most), words that come
back, energy, and whether the clip opens as a part or a rise begins; silence and
long unsung gaps count against it. It avoids starting or ending inside a sung
line and may run up to a fifth short to do so. Lengths as long as the song are
unavailable. Like the sections, it is an estimate, and lyrics help.

**Manual Editor** starts with your chosen style. Select **Smart Create**
before loading audio to get three edits to choose from as soon as it loads. Selecting a style card
on the start screen switches back to Manual Editor.

**Quick** opens with Style, Audio and Lyrics. Choose a track or drop it on
the app. Open Audio to replace the song or edit the title and artist.
The name in the top bar sets the export filename for this session. It does
not rename the source file or change the song card. Open Export in the
top bar to choose a range and format.
Filter the style cards by 3D, Typography, Art, Minimal, Favorites or My
presets. Some styles fit more than one category. The active style stays
visible above the cards.

**Studio** adds Adjust, detailed lyric settings and the editing timeline.
Click a scene to open its style controls or a lyric block to show the line
and move its onset in 100 ms steps. Word times follow the line.
Click **Timeline** beside the player to open Studio from Quick, or collapse
the editing lanes in Studio for a larger preview. Switching workspaces keeps
your edits and playback position. The app remembers your workspace locally.

**Full screen player** (the expand icon beside the timeline, or F) shows the
picture as large as the screen allows, with play, seek, the song's sections
and an exit button. The controls fade after two seconds and come back when you
move, tap or tab to them. Space plays, ← and → skip 5 s, Escape or F leaves.
Where the browser has no full screen (iPhone), the player fills the page. It
also works before a song is loaded.

**Clean screen** (C, or Export → Other ways to record) is for recording the screen with
another program: the picture and nothing else, no controls at all. Click it or
press Escape to exit.

Double-click a slider or its value, or press Delete on it, to put it back to
the value the app starts with. That is one undo step.

## Preset gallery

Each style card is a frame drawn by the same renderer as the video, from a
made-up beat and a lyric line (your own once lyrics are loaded). Rest the
mouse on a card, or focus it with the keyboard, to see it move. Only one
preview animates at a time, and none with reduced motion. Particles are not
shown in previews.

The star on a card adds it to **Favorites**. **Save look** keeps the style on
screen, including the active scene's, as your own preset under **My presets**.
Its ⋯ menu renames it, updates it to the current look or deletes it, with
Undo. Presets apply to the base style or the current scene and appear in the
timeline's style list for new cuts. Favorites and presets are kept in this
browser for all projects. A scene made from a preset carries its own copy, so
projects, `.vbproject` backups and exports don't depend on the library.

**Lyrics → Animation** shows a tile for every animation, and a selected scene
shows one for every transition, drawn from the two styles on either side of
the cut. With a mouse, resting on a visual mode, color theme, effect slider,
Beat flash or Screen shake shows that change beside the panel before you make
it.

**Compare** puts two designs side by side at the same moment of the song. Pick
the current look, a preset, a favorite or any built-in style on each side,
swap them, and **Use A** or **Use B** to apply one.

## Smart Create

Load a track, then click **Smart Create** in Style. The audio is analysed on
your device and three edits of the whole song open side by side: **Cinematic**
(wide, slow scenes and film titles), **Kinetic** (fast cuts, hard hits, huge
type) and **Graphic** (print, rhythm and moving letters). All three play in
step with the song, starting just before its strongest part. The strip under
each picture shows its scenes across the song. Press Space to play or pause,
seek with the slider or jump to a section by its name. **Show 3 more** offers
other looks for the same three concepts and **Back** returns to the last set.
On a phone, swipe between the pictures. With reduced motion they are still
frames that follow the slider.

Scenes follow the song's sections: intro, verse, pre-chorus, chorus, drop,
bridge, break and outro. A section that returns gets the same look again, and
the chorus hits harder than the verse. A song with little but verse and chorus
lets every second return of the verse take another look, and a part that goes on
for very long gets extra cuts. These labels are estimates from
loudness, tone colour, harmony and repeated words; there is no model behind
them. Synced lyrics help a lot, so load them first if you can. Lyrics that
arrive while the dialog is open (from LRCLIB, say) update the three edits.
Without lyrics, or with approximately timed ones, expect fewer and more
neutral names. Short or steady tracks may keep a single look.

**Use this** replaces the current base style and cuts; the lyrics and their
timestamps stay intact. With **Photo animation** on (see above), the three are
edits of your photo instead, in its own colours: **Cinematic** (a slow push,
closer in the chorus, and a passing light), **Dynamic** (beat accents and a zoom
on every peak) and **Minimal** (almost still, a little darker at the edges at a
peak). Each comes with its own movement amount. With **Image + Visualizer** the
visualisers are chosen to leave the focus point clear in the project's format, as
far as one does. Your focus point, text positions and shade stay as they are, and
the Director is off, as the photo has a camera already.

**Undo** restores the previous style and cuts in one
step; the button in Style is there while Smart Create is the latest change. Closing the dialog changes nothing, and either way
the playhead returns to where it was. **Edit timeline** refines individual
scenes, and export uses the same timeline. No external generation service is
used.

## Templates

**Templates** beside Smart Create offers three ready-made looks by name:
**Golden Hour** (warm light and short phrases), **Dark Trap** (dark, plain type
and one hit on the beat) and **Artist Portrait 2D** (the face stays clear and the
words stand beside it). Pick one of the three cards: the large preview plays it
on your song, starting just before the strongest part. The section names jump to
a verse or a chorus, **9:16** and **16:9** show the other format without changing
your project, and **Another version** gives another take of all three, **Back**
the one before. Arrow keys move between the cards, Space plays or pauses and
Escape closes. Nothing changes until you press **Apply**.

A card says what its template needs, and the dialog offers the way to get it:

- **A photo.** Golden Hour and Dark Trap also have a variant without one, in
  colours of their own, which is what you see and apply until there is a photo.
  Artist Portrait 2D needs the photo.
- **A focus point** on the face or whatever has to stay clear. Without one the
  templates assume a subject in the middle. **Set focus point** takes you to the photo.
- **A video background on top** or **Custom background off.** The photo can't be
  seen then, so you get the variant without it. **Show the photo instead** and
  **Turn it on** change that; nothing is switched off unless you ask.

Where a template can't place a visualiser beside your photo without covering the
focus point or the lyrics, it shows none and says why. If it suggests **Move the lyrics
to a calmer place**, untick it to keep them where they are; a place you chose
yourself is never moved.

**Apply** replaces the base style and the scenes (the dialog says how many),
sets the photo animation, the camera's movement, how dark the photo is and the
Director to what the preview showed, and keeps your lyrics, their timing and your
media. One **Undo** brings all of it back. Afterwards the scenes are ordinary
ones, to edit in the timeline.

## Timeline

The **Sections** lane under the waveform shows the parts Smart Create detects,
filled in shortly after a track loads and updated when the lyrics or the sync
offset change. Click a block to jump to it. It is an estimate to steer by: it
can't be edited, isn't saved in projects, and stays hidden when there is only
one section.

Choose a base style, seek on the waveform, choose a style or one of your
presets in the timeline and click **+ Cut**. That style stays
active until the next cut, including in MP4 exports. Clicking a style card
inside a cut replaces its preset, lettering included. The controls under
**Adjust** change the base style only.

The lyric controls (animation, font, size, height, outline, colour, theme
accent and ALL CAPS) show the scene at the playhead. A change to one of them
applies to the whole video, the base style and every scene, and leaves their
other settings alone.

Click a block to jump to its start. Drag a cut or lyric line to retime it.
Word timestamps move with their line. Focus a block and press left or right
to nudge it by 50 ms, or hold Shift for 500 ms. Zoom with the timeline buttons.
**− Cut** removes the current scene, **Remove all** every scene in one Undo step.
Cuts are
stored locally for each track in this browser.

New cuts use **Auto** transitions. Click a scene block and open **Style**
to change its entrance to **Auto**, **Fly through**, **Fracture**,
**Camera roll** or **Hard cut**. **Snap to hit** moves that cut to the closest detected
strong attack within 0.6 seconds without crossing another cut. Transitions
are centred on the cut and shorten automatically for close edits. Very
short scenes, Safe mode and reduced motion use hard cuts. Existing cuts
keep their original hard cut until you change them.

With an animated photo a cut also has a **Photo transition**, in place of the
others with Animate Image and beside them with Image + Visualizer: **None**,
**Light sweep** (a soft band of light in the photo's colour), **Focus pull** (out
of focus and back) and **Zoom pulse** (a push towards the focus point and back;
where the photo is already as close as it gets, or has to show whole, it pulls
back instead). **Auto** goes by how strong the song is there, how long the scenes
are and how much room the photo has, and leaves calm parts alone; its tile names
what it chose. Where the visualiser moves at the same cut, or a small photo has no
room to zoom, a Zoom pulse plays as a Light sweep. The lyrics, the darkness and
the shade never move or blur with the photo.

## Undo

The arrows in the top bar, Ctrl/Cmd+Z and Ctrl/Cmd+Shift+Z (or Ctrl+Y) step
back and forth through one history of everything that shapes the video: styles,
the format, colours, effects, typography, text, backgrounds and covers with their framing,
Director, Smart Create, cuts, line times, sync offset and lyrics. The tooltip
names the step. A slider drag, a burst of typing, a preset or a whole **Edit &
sync** session is one step each, and quick repeats of a shortcut are one
together. The last 100 steps are kept until the page closes or another song or
project loads.

Lyrics and tags that arrive by themselves after a song loads are not a step.
When lyrics do, earlier steps keep their other changes but forget the lyrics
they knew, so undoing one can neither lose the new lyrics nor mix old lines
into them.

Left out are playback, zoom, panels and workspace, the project name, export
settings, Safe mode (it is about the computer, not the video), and favorites
and presets, which have their own Undo. In a text field Ctrl/Cmd+Z is the
browser's own, and dialogs, the lyrics editor and recording suspend it.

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
| F | Full screen player, with controls |
| C | Clean screen, without controls |
| ← / → | Skip 5 s (full screen player) |
| Delete | Reset the focused slider |
| Ctrl/Cmd+Z | Undo |
| Ctrl/Cmd+Shift+Z, Ctrl+Y | Redo |
| Esc | Leave the full screen player or clean screen; close a menu or confirmation in Projects |

Shortcuts stand down for whatever control has focus, so Space activates a
focused button or checkbox and the arrows drive a focused slider. Undo and
redo work from any control except text fields, which keep the browser's own.
