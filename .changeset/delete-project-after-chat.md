---
"openfilm": patch
"@openfilm/desktop": patch
---

On Windows, a project can be deleted right after a chat in it. The agent's process stays in the project's folder between messages, and Windows will not move a folder a process works in, so deleting said "Could not delete" until the agent's session closed on its own. Deleting now closes it first, as renaming does.
