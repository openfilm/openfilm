---
"@openfilm/shared": patch
---

A table in a chat reply keeps an escaped pipe (`\|`) inside its cell, instead of splitting the row there and shifting the columns after it.
