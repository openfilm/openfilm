---
"openfilm": patch
---

Cut: a layout box that paints nothing itself (a row or column around other layers) stays selected after it is aligned or moved. Picked in Layers, it lost its selection about a second after the change was written, because the selection was looked up again as a layer that paints, which it is not.
