---
"openfilm": patch
---

Return an empty 200 response from Studio sendMedia for 0-byte files without a Range header instead of passing end: -1 to createReadStream.
