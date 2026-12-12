---
"openfilm": patch
---

Sounds, music and other things of the Community's library download sooner and more surely on a slow or distant line. They come over Studio's kept connection to the service (one HTTP/2 connection, through the system's proxy when one is set) instead of a new one each time, straight from the CDN once the library has sent there (saving a redirect and a second connection per file), a pack's files side by side; a download no longer waits for the catalog to be read again a minute after the last time; and a file is given up on only when nothing of it has come for 20 seconds, not after a fixed 30, so a long piece of music on a slow line is not cut off.
