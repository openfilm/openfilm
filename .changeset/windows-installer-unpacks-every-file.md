---
"@openfilm/desktop": patch
---

OpenFilm installs and updates on Windows again. 0.5.4's installer stopped on every computer with "Not all of its files could be written (15422/15425)" and kept the version installed: three files of the package, ARM programs a part of the agent brings, were packed in a way the installer cannot unpack. Nothing on the computer was at fault, security software included. Every file is now packed in a way the installer unpacks, and a build that is not is refused before it is released.
