---
"@openfilm/desktop": patch
---

On Windows, an agent that runs its commands in Git Bash, as Claude Code does, finds the app's own `openfilm`. The app wrote it only as `openfilm.cmd`, which Git Bash does not find by the name `openfilm`: the command was missing there, or was another, older one installed with npm.
