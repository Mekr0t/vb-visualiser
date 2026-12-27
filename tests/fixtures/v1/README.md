# Stored data as v1.0 wrote it

Made by v1.0 with `tools/make_fixture.py`. **Never regenerate these files**: they
stand for what people already have, and later versions must keep reading them.

- `project.vbproject` – the app's own export: a synthesised 44 s mono song, a
  cover, a background image, a Smart Create edit with a built-in scene, a scene
  carrying the user's own preset, a built-in scene with only its lettering
  changed, several transitions, edited lyrics with word times, and two history
  versions that differ from each other and from the current edit.
- `record.json` – the same project's IndexedDB record. Its file ids are those in
  the backup, so the media come from there.
- `library.json` – the `vb.library.v1` value: two own presets and two favourites.
- `cuts.json` – the `vb.cuts.1.*` key and value of the same song.
