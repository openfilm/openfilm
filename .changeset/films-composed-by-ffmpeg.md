---
"openfilm": minor
---

An export no longer draws footage and stills in the browser frame by frame when the film is what an editor composes. Clips placed in boxes, fitted (cover, contain, fill) at a position and colored by CSS filters that change each pixel alone (brightness, contrast, saturate, grayscale, sepia, hue-rotate, invert) are composed by ffmpeg, decoded on the graphics chip, as CapCut or Premiere composes them. Pages and captions over them are drawn by the browser alone, with alpha, only when they change: a title that stands for four seconds is drawn once, not 240 times.

Their colors are the browser's own. How the browser shows each kind of file through each filter (an iPhone's HDR HLG footage through its own tone mapping, which neither ffmpeg's nor the Mac's conversion matches) is learned from the browser once, as a 3D table from patches it shows, and kept in OpenFilm's shared cache. On an iPhone 4K HLG frame the composed picture is 0.5 levels of 255 from the browser's on average.

What goes this way is decided before anything is drawn, from the film: a frame with anything else on (a page under footage, a mask, a fade, an effect, a still with alpha) is drawn in the browser, and so is a stretch whose pages change so often that drawing them alone costs more. Each way a clip is composed is also checked on one frame against the browser's picture, and a stretch ffmpeg fails at is drawn after all. A 43 s film of fifteen iPhone 4K clips under a title and subtitles, at 2160 × 3840 and 60 fps, exported in 4 min 8 s at master quality (14 min 41 s before) and in 1 min 45 s with the graphics chip's encoder; 2520 of its 2589 frames were composed and its pages drawn 36 times. `render(…, { compose: false })` draws every frame as before.
