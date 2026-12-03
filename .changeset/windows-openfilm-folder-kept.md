---
"@openfilm/desktop": patch
---

Windows: OpenFilm's folder stays where it was first put. Since 0.5.2 it followed the Videos folder where Windows keeps it, but went back to %USERPROFILE%\Videos whenever something was there and away when it was emptied, so with Videos moved to another disk, deleting the last project there and putting one back moved where new projects, Saved and Skills went, and projects seemed lost after reopening OpenFilm. The folder decided is now kept in OpenFilm's shared settings, which Studio and the `openfilm` command both read.
