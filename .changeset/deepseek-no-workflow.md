---
"@openfilm/desktop": patch
---

DeepSeek Harness no longer piles captions or clips into a film until it stops at "total agent cap (1000)": in OpenFilm's chat it starts without its workflow tool, with which the model wrote a script that started a subagent for each caption or clip, each adding its own. Delegating to a subagent stays.
