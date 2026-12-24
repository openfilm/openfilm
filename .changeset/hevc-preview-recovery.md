---
"openfilm": patch
"@openfilm/desktop": patch
---

Multi-camera HEVC preview on Windows recovers by itself after a passing decoder failure, instead of staying on the slower path until the film is opened again. Reads for a new position wait briefly for those of the position just left, and pictures already decoded are checked without reading them again. Playback keeps an even pace while its clock is corrected, and Play starts at once during a drag.
