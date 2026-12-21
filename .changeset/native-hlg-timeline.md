---
"openfilm": patch
"@openfilm/desktop": patch
---

Stream synchronized original 4K HEVC video through the Windows Rust decoder. Use D3D11 float composition automatically for supported multi-camera HLG previews on standard-range displays. Keep per-camera P010 for isolated seeks and unsupported scenes, prioritize current pointer positions, and reuse verified compressed samples across seeks.
