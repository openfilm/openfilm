---
"openfilm": patch
---

The app's own agent tries a model request again without a word in the chat: a dropped connection, a service that sent nothing in time or that failed no longer leaves "Connection interrupted, retrying the model request…" or "trying again (1 of 1)" rows between the agent's steps. Only when every try fails does the chat say so, as before, with Continue to pick the task up. A request refused as too large still says it is sent again with fewer pictures.
