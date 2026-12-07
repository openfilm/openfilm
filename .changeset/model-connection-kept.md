---
"@openfilm/desktop": patch
---

OpenFilm's own agent keeps its connection to the model open for a minute between requests, pinged every 15 seconds, where it was closed after 4 seconds idle. A request after a tool call that ran longer than that (a look, a search, a render) no longer opens a new connection first, which on a far or proxied route took about 2 seconds each time, and every connection error the agent-loop bench saw was on such a new connection.
