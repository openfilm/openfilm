---
'openfilm': patch
'@openfilm/desktop': patch
---

The models that run on your computer (cutouts, face retouching, tracking, object removal, voice input) now come from OpenFilm's own server, so they download where Hugging Face and Google's storage cannot be reached. The publisher is still tried when our server does not answer. A download that breaks off goes on from where it stopped, even after a restart.

Finer face retouching uses a new model from Google: 16 MB instead of 53 MB, about twice as fast, and it keeps off strands of hair and the frames of glasses.
