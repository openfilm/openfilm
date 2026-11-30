---
"openfilm": patch
---

Exports work again in the desktop app. In 0.5.0, every render failed in the installed app with "child_process.fork() is not supported when the runAsNode fuse is disabled". That covered videos, GIFs and image sequences, Premiere Pro XML and 剪映 drafts, and the preview's cached frames. Studio started each render in a child process with `fork()`, which runs the app itself as Node, and 0.5.0 turned that off. Renders now start on the Node the app brings, the way it already runs its other programs. A plugin's actions and the first download of the browser films are drawn in start the same way.
