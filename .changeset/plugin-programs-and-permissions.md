---
"openfilm": minor
---

A plugin anyone makes can do what OpenFilm's own do with their server code: an element with a program has the program as its server. What the element asks of `pluginApi('<its uid>', { project })` goes to the program started for that project (`/api/plugins/<uid>/…`, JSON both ways), once the person lets it run, and what the program posts to `OPENFILM_EVENTS` with its run's own token reaches the project's pages as `events`; turned off, its routes are gone. Two permissions join the others: `files`, the files of a project a plugin writes (its page writes nothing else), and `spend`, that it spends money through the services the person connected (each spending asked as an agent's is); a plugin's page shows both with what it reaches.
