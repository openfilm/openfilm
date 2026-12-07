---
"openfilm": patch
---

A video put on the timeline shows and plays its sound at once. Studio now works out an imported file's waveform and the sound the preview plays as it imports it, and its file list says which videos have sound. Before, a long video could stand on the timeline for seconds with an empty sound band and play silent until its whole sound was decoded, which read as the original sound being removed. While a sound is still being decoded, the preview streams it, then switches to the decoded copy. A sound that cannot be decoded whole is streamed every time it plays, where before it stayed silent. A waveform still being worked out pulses on its clip.
