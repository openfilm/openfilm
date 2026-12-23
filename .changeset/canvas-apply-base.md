---
"openfilm": patch
---

Guard agent canvas writes with the board's revision. Reading the canvas reports its `rev`; `canvas apply` requires it as `--base` and refuses with nothing written when the board changed since.
