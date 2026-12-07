---
"openfilm": patch
---

Exports compose footage and stills that move by CSS animation in ffmpeg, as they already composed ones that stand still: a Ken Burns push, a picture sliding or popping in, one that scales, and clips with fades, where before any of them sent every frame it was on to be drawn by the browser. Each frame lands where the preview draws it, to a twentieth of a pixel, and each way of moving is still checked against a frame the browser draws before it is used. A clip that turns, flips or moves in 3D is drawn by the browser as before.
