---
name: sound
description: Set a film's sound right (voices equally loud, music lower while someone speaks), measure project audio and repair noisy dialogue locally. Read this when asked to fix, balance or mix the sound, and for source levels, noise, wind, room reflections, clipped speech or restoring a recording.
---

# Sound

- `openfilm sound mix`, in the film's folder, sets the whole film right in one step: every voice at one loudness, music under them, and music that goes down by itself while someone speaks (`"audio": {"duck": 10}` on its clip: do not draw volume points for that). `--target -16` is how loud the voices are (LUFS), `--duck 10` how far music goes down (dB, 0 for not at all). It says what it took each clip for. If it took one wrongly, write `data-sound-role="voice"`, `"music"`, `"sfx"` or `"ambience"` on that clip in film.html and run it again. Volume points a person drew are left as they are.
- `openfilm sound analyze assets/take.wav --from 2 --to 8` measures part of a file. Omit the times for the whole recording. Times are source seconds. An energy estimate can include music and effects. A missing noise estimate means the recording has too little quiet material to measure it.
- `openfilm sound repair interview` attaches a repaired WAV to the clip with ID `interview` in film.html. Repeating the command starts from the original take. Use `--denoise`, `--wind`, `--room` and `--declip` for independent amounts from 0 to 100. Defaults are 80, 0, 0 and 50. Speech isolation can attenuate wanted background sounds.
- `openfilm sound restore interview` switches just that clip back to its original recording. The derived WAV remains available for other uses.

A noisy take is repaired first, then the film is mixed: a repaired recording is measured as it sounds.
