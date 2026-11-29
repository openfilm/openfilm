---
"openfilm": patch
---

Safer by default, from a security review of OpenFilm and its Community:

- **Trust comes from OpenFilm's own signature.** A plugin runs its program and its element from the start only when the list of plugins OpenFilm trusts carries OpenFilm's signature. That key is kept offline. A version that runs outside a page's sandbox (a program, an element in the editor, scripts an agent runs) updates by itself only when OpenFilm signed its approval. Any other update waits for you to press Update. Neither the Community's server nor a reviewer's key can make OpenFilm trust a plugin, or install a new version of one on your computer by itself.
- **A connector opens only web pages to sign in.** The desktop app hands a connector's sign-in page to your browser only when it is a web page (https). A server that names a file, a network share or another app's address has nothing opened.
- **Studio's cookie stays with Studio.** Studio takes its sign-in cookie only from its own pages. A film's or a plugin's page, served from another port of your computer, can no longer read Studio with it.
