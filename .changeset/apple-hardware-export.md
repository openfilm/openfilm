---
'openfilm': minor
'@openfilm/desktop': minor
---

On Apple silicon, choose Apple hardware only for SDR H.264 and HEVC exports with a quality setting or an average bitrate target. Automatic selection remains the default. Exports show their encoder and composition path. Supported repeated camera cuts can now use Metal without opening a separate player for each shot.

Apple-only exports default to a single draw worker. Local Apple silicon builds can precompile the Metal helper once for multiple clean export profiles.
