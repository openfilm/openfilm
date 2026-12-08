---
"openfilm": patch
---

Retry processing, in a video's Effects, works the first time. When a local model failed to load (its first download cut off, no connection), the picture OpenFilm was loading again behind the one shown, after an edit or a resize, could fail as well. Retry reached only the picture on screen, so moments later the other one replaced it with the same error and Retry seemed to do nothing. Retry now reaches both.
