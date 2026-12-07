---
"@openfilm/desktop": patch
"openfilm": patch
---

Every agent in the chat, OpenFilm's own and Claude Code, Codex or any other, is told OpenFilm the same way: how to work here in its own system prompt where it has one (with the first message otherwise), and with its first message the project, the skills given and the services signed in. What changes (a skill or plugin turned on, a service signed in) is told in a note with the next message, and everything again after the agent compacts its conversation. Skills are named the same everywhere (`openfilm/film`, `project/brand`), and every one turned on is listed whole: OpenFilm's own first, then the project's, yours and those installed; `openfilm skill a b` reads several at once. Plugins, skills and services that are off, and skills not installed, are never mentioned to an agent, and `openfilm skill` does not read them; other agents no longer get OpenFilm's skills as their own skills.
