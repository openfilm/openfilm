---
name: sound
description: Measure project audio and repair noisy dialogue locally. Read this for source levels, noise, wind, room reflections, clipped speech or restoring a recording.
---

# Sound

- `openfilm sound analyze assets/take.wav --from 2 --to 8` measures part of a file. Omit the times for the whole recording. Times are source seconds. An energy estimate can include music and effects. A missing noise estimate means the recording has too little quiet material to measure it.
- `openfilm sound repair interview` attaches a repaired WAV to the clip with ID `interview` in film.html. Repeating the command starts from the original take. Use `--denoise`, `--wind`, `--room` and `--declip` for independent amounts from 0 to 100. Defaults are 80, 0, 0 and 50. Speech isolation can attenuate wanted background sounds.
- `openfilm sound restore interview` switches just that clip back to its original recording. The derived WAV remains available for other uses.
