---
"@openfilm/desktop": patch
---

Desktop: enforce inactivity timeouts on Electron updater requests so stalled update checks abort cleanly instead of hanging until the OS TCP timeout.
