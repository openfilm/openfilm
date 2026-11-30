---
"openfilm": patch
---

pr: #550
author: @xiezhihu

Exports on Windows no longer repeat parts of the picture. Some films exported to H.264 or HEVC showed shapes copied down the frame, out of place, though the preview was right. The browser that draws the export repeated tiles when it drew with Vulkan or SwiftShader on the GPU. On Windows it now draws those exports without the GPU's rasterization, and exports and background previews drawn before the fix are drawn again rather than reused. The preview and hardware encoding are unchanged.
