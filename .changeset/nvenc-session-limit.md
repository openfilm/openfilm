---
"openfilm": patch
---

pr: #599
author: @SanguineLoki700
On a computer with an NVIDIA graphics card, a long export no longer falls back to encoding on the CPU partway through: at most five of its encoders use the card's encoder (NVENC) at once, across every export and composing step running in the app, and the rest wait their turn.
