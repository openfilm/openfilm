---
"openfilm": patch
"@openfilm/desktop": patch
---

On macOS, let exports start as soon as the desktop rendering browser is ready. Recover an interrupted video worker once from a saved segment when possible, and stop pending media probes on cancellation.

Reuse repeated cuts and audio during eligible Mac exports. Preserve sample timing across AAC edits and WAV stems, and keep HEIC orientation and color when preparing pictures.

Keep fractional slow-motion cuts aligned in Final Cut Pro exports. Preserve distinct copied filenames on case-insensitive volumes and include the companion files needed for supported OTIO workflows.
