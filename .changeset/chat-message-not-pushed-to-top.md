---
"@openfilm/desktop": patch
---

A message sent in the chat goes under the last one instead of to the top of the view. Each message used to take at least the whole height of the chat, so sending scrolled the conversation away above it and left an empty screen below; now the conversation stays one column that follows its latest line, as Claude's and Codex's apps do, and a running reply still never shrinks back while it works.
