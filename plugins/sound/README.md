# Sound

Sound ships enabled and adds **Mix** to Cut's inspector. Open it with an empty selection to mix a film. When clips are
selected, the scope menu also offers the time between the first selected start and the last selected end, across
tracks. This includes the music behind the selected dialogue.

1. Check the clip roles. Leave location sound as **Mixed** to preserve it. For a single voice recorded on camera,
   choose **Use as dialogue** when prompted. This applies processing to the entire recording, including its background.
2. Run the analysis. Click the suggested time to hear the place where dialogue competes with music. Seek in the
   waveform and switch between the original and the preview while the film plays.
3. Adjust the dialogue target, cleanup, music reduction and recovery time as needed. Apply once to save the edit,
   or dismiss the preview to keep the film as it was.

## Repair a recording

In **Mix → AI repair**, select a recording or a video with sound. **Repair & listen** auditions up to ten
seconds from the playhead. The preview plays just this source at its recorded speed. **Original**, **Repaired**
and **Removed** share a playback clock. Loop a difficult word and listen for lost syllables as you adjust the
strength. For a longer clip, move the playhead and use **Preview at playhead** to check another passage.

Natural, Indoor and Outdoor set starting values for the four controls. Speech noise suppression uses
[RNNoise](https://github.com/xiph/rnnoise) through [Shiguredo's WASM build](https://github.com/shiguredo/rnnoise-wasm).
The installed model runs in a local worker at 48 kHz, with separate state for each channel. A two-frame delay
is removed and the tail flushed. The other three controls use signal processing before neural inference.
They suppress low-frequency wind, reduce late room reflections and interpolate short clipped peaks. They cannot
recover sustained overload or separate every speaker or instrument. The removed signal can contain voice.

The audition stays in memory. **Apply to clip** writes a new, full-length floating-point WAV to
`assets/repairs/` so later trim extensions remain aligned. A clip's `audioRepair` override associates the
WAV with the original source path and stream. Processing the same clip again starts from its original source.
If the WAV goes missing, playback falls back to the source. **Restore original audio** clears the binding.
The WAV stays in the project for undo and other clips that reference it. If a take is overwritten in place
after a repair, restore its original audio and run repair again. Only mono and stereo streams are supported.
The WAV must fit within the 4 GB RIFF size limit.

## Agent tools

Sound exposes the same local processing through Studio actions, MCP and the CLI. From a project folder, use
`openfilm sound analyze assets/take.mp4` to measure a source without changing it. Use `--stream 2` to select its
second audio stream or `--from 5 --to 15` for a time range in source seconds. The result shows up to 32 activity
ranges and the total count. Without a current transcript, activity can include music and effects.

`openfilm sound repair interview` applies Natural to the clip with ID `interview` in film.html. To adjust it,
repeat with `--denoise`, `--wind`, `--room` or `--declip` (0–100). Omitted controls use the Natural defaults.
`openfilm sound restore interview` removes that clip's repair. These actions work with Cut closed.

## How the mix works

The server reads the selected stream and source trim locally with FFmpeg. A current VTT sidecar for the first stream
can identify dialogue. Otherwise, the analysis estimates activity from the signal level. Review the proposed roles and
listen before applying, especially for noisy recordings. The target is the RMS level of active speech in dBFS.
Voice cleanup reduces low frequencies and turns down quiet gaps. It cannot isolate a voice from a finished soundtrack.

Sound writes ordinary volume levels, source-time volume keys and a clip's `voiceClean` override in one Cut edit.
Cleanup applies only to entire clips. A range crossing a clip boundary uses volume keys to leave the rest of that
clip unchanged. Muted, disabled and locked clips keep their settings. A locked dialogue track can still cue music.
Existing manual curves are protected. After moving a scene, run the analysis again to update the music timing.

The film player and exporter handle the saved mix with Sound disabled. To run the plugin tests, use
`pnpm --dir plugins/sound test`. With the Studio UI built, FFmpeg and FFprobe on the path and Chromium
installed, run the browser and export checks from the repository root.

```sh
node --test --test-concurrency=1 e2e/studio/sound*.test.mjs e2e/src/sound-*.test.mjs
```
