---
"openfilm": patch
---

A transparent VP9 WebM that was remuxed, or exported by a tool that writes its alpha tag as `ALPHA_MODE`, keeps its alpha in a render. ffprobe gives a tag's key in the file's own case, and only the lowercase `alpha_mode` that ffmpeg's encoder writes was read, so such a file with key frames more than 0.5 s apart got an H.264 copy for seeking and was drawn opaque, hiding the clip under it. The tag is now read whatever its case, also where `openfilm look` picks the decoder for a media sheet and where an editor export notes a source's alpha (#603).
