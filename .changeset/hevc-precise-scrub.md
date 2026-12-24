---
"openfilm": patch
"@openfilm/desktop": patch
---

Improve multi-camera HEVC frame stepping and release responsiveness. Studio can reuse verified reference pictures, stop obsolete decoding work and avoid copying entire packet responses into temporary buffers.
