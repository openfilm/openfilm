---
"openfilm": patch
"@openfilm/film": patch
---

A film whose pages fail to load no longer opens to an empty timeline. Each clip stays where film.html puts it, and a page that failed is marked on its clip with the reason, such as the picture it loads that isn't in the project. The viewer names that page while the playhead is on it, and the stage keeps the film's own size. A page is checked again as soon as the missing file is back.
