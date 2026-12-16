---
"@openfilm/desktop": patch
"openfilm": patch
---

The app's log (logs/studio.log) is written about once a second, what was said together, through a file held open, and starts again past 8 MB with the one before kept as studio.1.log. Each line used to be written alone on the window's own thread, the file opened and closed for it: macOS counts each such write as at least 16 KB, so a Studio saying a great deal (an error for each request that failed) showed as gigabytes written, and the window could answer late. The diagnostic file now also carries the system's reports of the app's processes that wrote a great deal (the app, its helpers and its ffmpeg), with where they wrote from (#680).
