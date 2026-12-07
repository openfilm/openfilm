---
"openfilm": patch
---

The Community keeps up as it changes. OpenFilm now listens to OpenFilm's service for what changes in the Community, and reads again only that, the moment it changes: a film, post, skill or plugin listed or taken down, likes and comments (an open comment thread shows another person's comment as they post it), a new notification or one read on another device, and the outcome of a review. While it listens it no longer asks every few minutes or each time the window comes back; offline, or against a service without this, it asks as before. Likes and comment counts come with the change itself, so nothing is read for them; a changed index is read at an address of its own, so Cloudflare's edge, which now keeps the Community's public pages near you, never gives the copy before; and what is read again is spread over a moment or two, or waits until the window is shown, instead of every OpenFilm asking at the same second.
