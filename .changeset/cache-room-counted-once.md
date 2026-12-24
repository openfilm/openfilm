---
"openfilm": patch
"@openfilm/desktop": patch
---

Settings and the diagnostics report count a file once however many links a conversation keeps to it for undo, so a project's cache no longer reads as many times its footage. While a project is open, the cache limit is checked every ten minutes instead of every six hours.
