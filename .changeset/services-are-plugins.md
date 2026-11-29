---
"openfilm": minor
---

Every service OpenFilm makes media with on your own key is a plugin of its own, a folder beside Cut, Canvas and the connectors: ElevenLabs, Inworld, Cartesia, OpenAI, Google, fal.ai, OpenRouter, Volcengine (its Ark and its Doubao Speech), Alibaba, Xiaomi MiMo, Groq, Microsoft Azure, Pexels, Pixabay, Brave Search, Tavily and Keenable. Each one's plugin.json says what it makes and with which models, where its key goes (and nowhere else), its own pages, and its name and what it is in five languages. Studio runs every plugin that brings a service, and Settings › Services and the Community's Services list them as before.

A plugin anyone makes can bring a service too: its manifest's `service` says the same things, and its program makes what it is asked. The program reaches the service through Studio's door. Studio puts your key in, sends it only to the hosts the plugin declares, and blanks it out of what comes back, so the program never has your key or any key in its environment. A service declared wrong (no hosts for its key, say) is refused when the plugin is installed and before it is published. plugins/README.md says how to make one.
