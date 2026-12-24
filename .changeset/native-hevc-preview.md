---
"openfilm": patch
"@openfilm/desktop": patch
---

Use an independent Rust HEVC decoder and shared D3D11 textures for eligible multi-camera 4K HLG scrubbing on Windows x64. Studio checks each camera's requested timestamp before presenting a group, releases unused textures independently, and keeps the existing preview path for unsupported media and devices.
