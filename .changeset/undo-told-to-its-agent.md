---
"@openfilm/desktop": patch
---

What you undo in a conversation (its last turns, or an earlier turn's changes) is told only to the agent that ran those turns, with its next message there: going on with another agent after an undo no longer tells that one a turn of its own was taken back, and an agent with several turns undone is told how many.
