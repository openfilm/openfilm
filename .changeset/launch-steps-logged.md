---
"@openfilm/desktop": patch
---

The app's log says how long opening took, step by step: `launch:` lines in studio.log (the app ready, an update to install looked for, the shell's environment read, the window shown, Studio started, the projects listed, the first page drawn), each with the time since the app started. A slow opening can then be told apart from the person's log; an opening handed to an update being installed says so too.
