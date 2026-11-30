---
"openfilm": patch
---

Agents and exports work on Intel Macs again (#549). On an Intel Mac, the Node the desktop app brings stopped as it started, with "Check failed: 12 == (*__error()).". In 0.5.0 and 0.5.1 no agent could start (Codex, Claude Code, OpenFilm's own), nor the `openfilm` command the agents run. In 0.5.1 every export failed too. The app signs that Node with only what it needs, and the Intel build got only what an Apple chip needs. On an Intel chip, JavaScript's compiler also needs to make memory executable, as the Node.js Foundation's own signature allows. The Intel app's Node now may; the Apple-chip app's is signed as before. Each release now checks the Node it signed: the entitlements meant for its chip, and that it starts. The Intel build is started under Rosetta for that.
