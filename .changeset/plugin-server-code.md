---
"openfilm": patch
---

A plugin can bring server code of its own, a `server.mjs` beside its `plugin.json`: its routes under `/api/plugins/<uid>/`, its answers to the kernel's hooks (merging its files, what it made, its notes) and Studio's helpers, as OpenFilm's own Canvas has. Every plugin's server code runs in one plugin host beside Studio, loaded the first time it is used, so a plugin that fails or holds the host never stops Studio, and one that holds it is named in the log with the code it was running.
