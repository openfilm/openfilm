---
"openfilm": patch
---

The OpenFilm agent starts lighter and answers faster: every request carries the same short system prompt and five tools, whatever plugins are on. Skills are listed in the conversation, and a plugin turned on or off mid-chat is told in a note. Plugins' commands are now `openfilm <plugin> <action>` (`openfilm film look`, `openfilm cut add`, `openfilm browser open`); the old `openfilm look`, `render` and `get` are gone, so a skill or script that used them says `openfilm film look`, `openfilm film render` or `openfilm media get` instead. The browser and signed-in services (connectors) are commands for every agent, Claude Code and Codex included.
