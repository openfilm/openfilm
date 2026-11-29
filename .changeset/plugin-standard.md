---
"openfilm": minor
"@openfilm/desktop": minor
---

Every plugin and skill, OpenFilm's own included, is read by one standard (openfilm.schema.json, now at the package's top) with one rule for names and one for versions (Semantic Versioning). A plugin that needs a later OpenFilm (`engines.openfilm`), or whose network permission is written wrong, is not installed; what OpenFilm does not know of one is left out, and it is installed anyway. `openfilm publish` lists everything not written as the standard says, all of which is to be put right before sharing.
