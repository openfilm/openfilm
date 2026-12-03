---
"@openfilm/desktop": patch
---

The preview follows files changed outside OpenFilm even when the system does not say so: Studio reads the project's files again every couple of seconds and takes in what changed that its watcher was not told of (Windows drops such notices now and then). A page rewritten by an agent in another app no longer stays as it was.
