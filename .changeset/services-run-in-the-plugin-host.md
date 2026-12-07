---
"openfilm": patch
---

OpenFilm's own media services (ElevenLabs, OpenAI, Google, fal.ai, Doubao and the rest) run in the plugin host, as any service plugin does, through the same door: Studio keeps every key and puts it into a request only on its way to that service's own address, and the service's code never sees it. What Studio needs of a service before its code runs (its models and what each makes, its voices for the library, where its official samples are) is read from its plugin.json, so Studio starts without loading any service's code: about 18 ms sooner and 9 MB lighter. A run goes through the host in about 2 ms more than before; the first in a session also starts the host (about 0.13 s), which the other plugins share.
