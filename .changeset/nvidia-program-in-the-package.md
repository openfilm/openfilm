---
"openfilm": patch
---

The program that exports on an NVIDIA chip comes with the Windows app and the npm package. Up to 0.6.1 both were made without it and nothing said so: these computers exported a slower way, and HDR (HLG) was never offered. On the computer it was timed on (RTX 5060 Ti), a film of 11 seconds with three 4K videos over each other takes 6.2 seconds instead of 15.1. `OPENFILM_CUDA_COMPOSITE=0` turns it off.
