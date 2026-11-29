---
"openfilm": minor
---

A master export on a Mac goes to the graphics chip's encoder, at a quality measured to match x264's master: H.264 at 82 and HEVC in 10 bits (Main 10) at 72, which come to x264 slow's PSNR at CRF 14 on 4K footage under titles (VMAF 100 against 99.99), five times faster than x264 slow and some forty times faster than x265 slow. A 43 s film of iPhone 4K clips at 2160 × 3840 and 60 fps exports at master in 2 min 7 s as H.264 (4 min 7 s with x264) and in 1 min 51 s as HEVC (about 16 min with x265, a file of 145 MB instead of about 250).

The chip's encoder holds still a change of a level or two where the picture is flat, a grain or a dither that moves on every frame, so before a master export on the chip a few moments of the film are encoded and their changes from frame to frame compared with the frames' own. A film the chip would not keep as its preview shows it is encoded by x264 or x265 instead, as before. Other makers' chips, whose master quality is not measured, keep x264 and x265 for master.
