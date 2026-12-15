---
"@openfilm/desktop": patch
---

The chat's agent now finds a large video dragged into the media pane from another drive on Windows. Where Windows doesn't allow a link in the project folder (no Developer Mode), OpenFilm leaves such a file where it is and lists it in the project with no copy in assets/, so the agent looked in assets/, found no video and asked for it to be added. The agent is now told which of the project's media is kept elsewhere and where each file is: with a conversation's first message, and again with the next message whenever one is added or removed.
