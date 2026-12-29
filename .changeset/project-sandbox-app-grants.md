---
'openfilm': patch
'@openfilm/desktop': patch
---

Isolate built-in agent commands on macOS and supported Linux systems. When isolation is unavailable, show the command and require one-time consent. Computer Use now asks for each running app once or for the session and offers pause, resume and revoke controls in chat. Existing Computer Use connections may need to reconnect.

Linux Computer Use reads and operates controls through the system AT-SPI service. Browser actions include table row context and support finding passages in long pages with `browser text --query`. Plugin commands accept repeated or comma-separated numbers in numeric list arguments.
