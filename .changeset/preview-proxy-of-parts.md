---
"openfilm": patch
---

Opening a project with a long recording no longer makes a preview proxy of the whole file. A video longer than ten minutes of which the film plays some parts gets a proxy of those parts alone: for a 46-minute interview, 12 s and 47 MB instead of 3 minutes and 989 MB, which also slowed an export started meanwhile. The preview plays a clip from it only when the clip's part is in it (a clip trimmed past it plays the file until the film's new parts have their proxy, a moment later), and it is removed a day after its last use. Preview proxies also keep every frame at its time for footage whose frames are not on its frame rate's grid (screen recordings at 30.3 frames a second had nearly every frame moved by up to a frame); existing proxies are made again once.
