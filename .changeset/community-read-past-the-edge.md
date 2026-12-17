---
"openfilm": patch
---

The Community no longer says most times it opens that its plugins and skills could not be read. Since 0.5.6 a read of the Community's index failed whenever openfilm.dev gave the copy it keeps while it reads the index again, which it does once that copy is 15 seconds old; such a read now keeps the index read before. The service is waited for 12 seconds, not 6, and a list read less than a day ago that could not be read again says nothing, as the films say nothing.
