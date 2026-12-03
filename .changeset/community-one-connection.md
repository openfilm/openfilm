---
"@openfilm/desktop": patch
---

The Community answers sooner: Studio keeps one HTTP/2 connection to OpenFilm's service while it is used, so its pages' requests no longer each wait to connect (1–3 s apiece from far away) when asked together or after a few seconds' quiet.
