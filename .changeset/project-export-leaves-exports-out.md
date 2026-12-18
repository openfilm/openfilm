---
"openfilm": patch
---

A project exported into its own folder no longer packs the exports already there (#707). Each project zip took the one made before it, so every export came to twice the size of the last, and a video, picture or editing project exported into the project's folder went in too. What OpenFilm exports into a project's folder is now noted in the project, and a project export leaves it out unless a timeline uses it; the film's own render, which Publish makes there for the Community, stays. A project zip exported before this update is known by what it holds and left out as well.
