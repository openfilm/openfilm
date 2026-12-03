---
"@openfilm/desktop": patch
---

DeepSeek Harness runs with full access in OpenFilm, as every other agent does, so it no longer fights its own sandbox: its default mode refused every write outside the project without asking, and OpenFilm's commands write Studio's settings, the library and caches. A mode set in the person's own shell (DSH_PERMISSION_MODE) is kept.
