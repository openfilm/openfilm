---
"@openfilm/desktop": patch
"openfilm": patch
---

The chat no longer hands your message to another agent when the one you chose is held up for a moment. While OpenFilm's service can't be reached or turns it away, as can happen just after the app starts, the chat stays with OpenFilm, asks again as you send, and says why if it still can't; only an agent you signed out of, switched off or that can't be found is replaced. Meanwhile its menu says "Can't connect, trying again…", and OpenFilm is asked again after 10 seconds instead of 30 when it couldn't be reached.
