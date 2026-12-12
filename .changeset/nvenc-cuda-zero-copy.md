---
"openfilm": patch
---

Prefer CUDA decoding on Windows when an NVIDIA GPU is present, add a zero-copy `NVDEC -> scale_cuda -> h264_nvenc` pipeline for non-rotated proxy transcodes, guard `proxies`, `seekable`, and draft `opaqueH264` encodes with `withNvencSlot`, and keep hardware decoding/encoding enabled on narrow per-file format or transient NVENC session-limit errors.
