# Sound

Sound ships enabled. In Cut's inspector it adds **AI voice repair** to the voice section of a clip's Sound tab, and it
gives the chat's agent, MCP and the CLI the actions that measure, repair and set right a film's sound.

## Repair a recording

Select one sound, or a video with sound, and turn on **AI voice repair** under **Sound**. Up to ten seconds from the
playhead are repaired and played at once, at the recorded speed. **Original**, **Repaired** and **Removed** share a
playback clock: listen for lost syllables as you adjust the strength. To check another passage, turn it off, move the
playhead and turn it on again. **Apply** repairs the whole recording for this clip. Turning the switch off brings the
original sound back.

Natural, Indoor and Outdoor set starting values for the four controls. Speech noise suppression uses
[RNNoise](https://github.com/xiph/rnnoise) through [Shiguredo's WASM build](https://github.com/shiguredo/rnnoise-wasm).
The installed model runs in a local worker at 48 kHz, with separate state for each channel. A two-frame delay
is removed and the tail flushed. The other three controls use signal processing before neural inference.
They suppress low-frequency wind, reduce late room reflections and interpolate short clipped peaks. They cannot
recover sustained overload or separate every speaker or instrument. The removed signal can contain voice.

The audition stays in memory. **Apply** writes a new, full-length floating-point WAV to
`assets/repairs/` so later trim extensions remain aligned. A clip's `audioRepair` override associates the
WAV with the original source path and stream. Processing the same clip again starts from its original source.
If the WAV goes missing, playback falls back to the source. The WAV stays in the project for undo and other clips
that reference it. If a take is overwritten in place after a repair, turn the repair off and apply it again. Only mono
and stereo streams are supported. The WAV must fit within the 4 GB RIFF size limit.

## Set a whole film right

Say so in the chat ("set the sound right"), or run `openfilm sound mix` in the project folder. In one step of the
film's history:

- Every voice is brought to one loudness, −16 LUFS (`--target`), measured as each clip is heard. The pieces of one
  recording get one volume.
- Music louder than 4 LU under that is turned down to it. Quieter music keeps its volume.
- Music goes down by 10 dB (`--duck`) while someone speaks. That is the clip's own `audio.duck`, the switch in the
  inspector: the film keeps no moments, so a voice moved later is still given way to.

What a clip is comes from its `data-sound-role`, else its file's folder and name, else from what is heard in it. Volume
drawn over time stays as it is, and so do effects and clips that are locked, muted or turned off.

## Agent tools

From a project folder, use
`openfilm sound analyze assets/take.mp4` to measure a source without changing it. Use `--stream 2` to select its
second audio stream or `--from 5 --to 15` for a time range in source seconds. The result shows up to 32 activity
ranges and the total count. A current VTT beside the first stream's file says where its speech is. Without one, activity
is estimated from the signal level and can include music and effects.

`openfilm sound repair interview` applies Natural to the clip with ID `interview` in film.html. To adjust it,
repeat with `--denoise`, `--wind`, `--room` or `--declip` (0–100). Omitted controls use the Natural defaults.
`openfilm sound restore interview` removes that clip's repair. These actions work with Cut closed.

The film player and exporter handle everything Sound writes with Sound disabled. To run the plugin tests, use
`pnpm --dir plugins/sound test`. With the Studio UI built, FFmpeg and FFprobe on the path and Chromium
installed, run the browser and export checks from the repository root.

```sh
node --test --test-concurrency=1 e2e/studio/sound*.test.mjs e2e/src/sound-*.test.mjs
```
