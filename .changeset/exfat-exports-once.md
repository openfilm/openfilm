---
"openfilm": patch
"@openfilm/film": patch
---

On a Mac, an export to an exFAT or FAT drive is saved once. On macOS 27 a finished file could be taken for someone else's, so the same movie or sound was saved again under the next number until the drive was full, each with an "incomplete export" note. An export to a folder (a project folder, Final Cut Pro and the other editors) never finished on such a drive since 0.5.6, on any macOS, and now does. On Windows, an export to such a drive no longer stops with an EISDIR error. If a saved export does change under its name while it is being written, one more name is tried, and then the export stops and says so. The Mac's own `._` files are left out of exported projects and of an export's list of files.
