---
"openfilm": patch
---

On a Mac, the diagnostic file (Settings → Developer → Diagnostic file) now holds the system's reports of the desktop app's crashes in the last two weeks, the newest five: the app's own process, its helpers and what it started. A crash of the app leaves no problem and no line in a log, so until now the file said nothing of it. Each report keeps what the app was doing when it quit (the crashed thread's frames); this Mac's identifiers in it are taken out, and the home folder shows as ~.
