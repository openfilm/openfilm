---
"openfilm": patch
"@openfilm/film": patch
"@openfilm/cut": patch
---

A video comes onto the timeline as one clip, whatever sounds its file holds. Since 0.5.0, a file with more than one sound (a screen recording that keeps the microphone and the computer's sound apart) came in with each of its other sounds on a track of its own. Now it plays its first sound, and a note says when the file has more: add them from the clip's menu, with Add its other sounds. Clips already on a timeline stay as they are. A sound OpenFilm can't decode, such as the spatial sound recent iPhones record beside the stereo one, no longer counts as one of a video's sounds. It used to come in as a silent clip that made the export fail.
