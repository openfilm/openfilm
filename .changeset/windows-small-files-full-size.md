---
"openfilm": patch
---

On Windows, Storage counts a small file at its full size. Windows keeps a file under about a kilobyte inside the disk's own index, and OpenFilm counted it as 512 bytes, as if part of it had never been written. Sizes were a few hundred bytes short for each such file.
