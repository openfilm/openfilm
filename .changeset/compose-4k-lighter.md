---
"openfilm": patch
"@openfilm/film": patch
---

4K exports with captions over footage are lighter on your computer (#646). Measured on a 2160×2880 film with eight captions over graded footage: about 15% less processor time and about 30% less memory, with every frame exactly the same. Footage that fills the frame is now the base layer at every size, and each caption is laid over only where it draws. Fewer parts are composed at once when there isn't enough free memory, so a 4K export no longer runs the computer out of memory.
