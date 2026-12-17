---
"@openfilm/desktop": patch
---

An export goes on after a failure instead of losing what it had finished. When a browser or the render process crashes, an encoder stops partway or memory runs out, Studio starts again from the parts already finished, with fewer browsers when memory was short or it fails a second time, and gives memory time to come back first. Adding the cover, and the last encode of a GIF or a transparent HEVC, wait for memory the same way instead of losing the film just drawn. It fails only once several tries in a row have finished nothing more, and keeps the finished parts then: the same export asked again continues from them, and the export list says so. Exports on Windows are no longer stopped for being low on memory while there is still memory to use (#675); the number of browsers follows the free memory as a video renders. The export window no longer asks for a render concurrency: Studio always picks it. `openfilm film render --workers` stays.
