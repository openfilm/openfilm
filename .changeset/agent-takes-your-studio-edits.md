---
"openfilm": patch
---

When you change something in Studio while an agent works (a volume keyframe, a fade, a clip moved), the agent now takes your change as the current state instead of undoing it, and says so in its reply if it looks wrong for what you asked. OpenFilm's own agent is told in the result of its next step, once; other agents are told on the last line of their next `openfilm` command. Before, the note came first in a command's output, where an agent that kept only the end of it never saw it, and it named only changes that collided with the agent's own. `openfilm film look` calls a clip's overrides overrides, no longer changes made in Studio, as an agent writes them too.
