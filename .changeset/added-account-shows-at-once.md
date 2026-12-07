---
"openfilm": patch
---

Adding another OpenFilm account (or signing in) shows the account in the app as soon as the browser says it is connected. OpenFilm kept the new account but showed it only after reading every service again, several seconds or more on a slow connection, so the app looked as if nothing had happened and people signed in a second time. It now saves the account before anything else and notices the sign-in ended within a second.
