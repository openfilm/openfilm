---
"openfilm": patch
---

OpenFilm's own agent no longer writes a whole file over changes it has not seen. If the file changed since it last read it (your edit in Studio, or another conversation's agent), it reads it again and makes its change with an edit, so the other change stays.
