---
"openfilm": patch
"@openfilm/film": patch
"@openfilm/cut": patch
---

On Windows, OpenFilm now checks that it can write in the export folder before an export starts. A folder you can't write in, such as C:\Users, used to fail only once the movie was being saved, with ffmpeg's "Permission denied". Now the export stops at once. It says Windows won't allow writing there and suggests the Desktop, Videos or a folder of your own.
