---
"openfilm": patch
---

Kill full process trees on Windows cancellation in direct renders and preview cache workers, fall back to `SIGKILL` if `taskkill` fails, and retry transient Windows file locks (`EPERM`/`EACCES`/`EBUSY`) when moving finished proxy and preview cache files into place.
