---
"openfilm": patch
---

Films cut from long recordings export several times faster, and start drawing frames within seconds. A video longer than ten minutes (an interview, a meeting, a stream) now gets a fast-seeking copy of just the parts the film plays, instead of every frame being decoded from a key frame up to ten seconds back; the same 20 s of a film cut from a 46-minute interview went from 202 s to 56 s. Master exports of films the browser draws use the Mac's chip encoder again when it keeps the picture: a broken check had sent all of them to the much slower x264, and remembered that for later exports. The check now runs beside the first frames, a page still loading no longer fails an export, and a footage kind whose colors can't be learned is no longer tried again for every clip. Copies of footage at 30.3 frames a second (screen and meeting recordings) no longer lose frames and drift late, in the preview and the export; existing copies are made again once.
