---
"openfilm": patch
---

Exports on Windows no longer fail with "EBUSY: resource busy or locked, rename … resume.json.new -> … resume.json". Some people's exports (剪映 drafts among them) failed that way again and again. A render keeps the parts it has drawn, so a stopped one can go on where it stopped, and it renamed a small file beside them after every part. On Windows another program can hold a file just written for a moment (a virus scanner, the search indexer, a program backing the folder up), and the rename was refused. Such a rename is now tried again for a few seconds, and the small file is written only when it changes. A file held longer never stops the export: the part is used where it was drawn, and only the ability to resume that export is lost.
