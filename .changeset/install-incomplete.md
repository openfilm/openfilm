---
"@openfilm/desktop": patch
---

An OpenFilm installation that is missing files no longer stops with "A JavaScript error occurred in the main process" ("Cannot find module '…\app.asar\node_modules\openfilm\problems'"). The app now says it is not fully installed, names the folder, and offers to download the installer: installing again keeps projects, conversations and settings. The Windows installer also checks, once its files are in place, that what OpenFilm needs to start arrived (the `openfilm` package beside the archive, the app's own Node), and unpacks the app into the folder once more when it did not.
