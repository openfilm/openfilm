---
"openfilm": minor
"@openfilm/desktop": minor
---

Add WorkBuddy as a chat agent. OpenFilm finds the CLI inside the WorkBuddy desktop app (macOS and Windows), starts it with its loopback server carrying ACP over stdio, and shows its mark and sign-in state in Settings → Agents. A prompt refused for WorkBuddy's sign-in now marks the agent as signed out so Settings can prompt to sign in.
