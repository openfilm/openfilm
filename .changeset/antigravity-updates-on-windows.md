---
"openfilm": patch
---

Updating Google Antigravity from Settings › Agents works on Windows. It always failed with "The update terminal was closed before completion." OpenFilm ran Antigravity's installer to update it, and the installer leaves an installed agy as it is. It also left PowerShell in strict mode, so reading the update's exit code was an error. OpenFilm now runs Antigravity's own `agy update`. The exit code of any update is read in a way strict mode accepts.
