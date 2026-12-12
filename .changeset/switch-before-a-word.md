---
"openfilm": patch
"@openfilm/desktop": patch
---

A command's switch may come before its words: `openfilm film render --4k 3-6` renders that stretch in 4K, and `openfilm film look --full a.mp4` watches that video. The word after the switch was taken as its value, so the switch was turned off and the word dropped, without a message.
