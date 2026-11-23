---
"openfilm": patch
---

A song kept as an `.mp4` (a download that is sound and nothing else) is a sound in Studio, not an empty video. Imported, it is no longer said to be unreadable ("there is no picture in it"); the media pane lists it as a sound, with its waveform; dropped on the timeline, or put in by `openfilm edit add`, it lands on a sound track as the file's sound (`<audio src="song.mp4">`), not as a `<video>` on a picture track. A film that already has one as a `<video>` is left as it is, and plays as before; the timeline now draws that clip as the sound it is, with its waveform, and its track as a sound track when it holds nothing else. `openfilm edit add` counts such a clip as a sound too, so a new shot no longer lands after the music. A cover picture kept in a song is not taken for a picture.
