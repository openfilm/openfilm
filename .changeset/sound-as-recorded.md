---
"openfilm": minor
---

The timeline plays a sound as loud as it is in the Library: a film is played and exported as it is mixed, each sound at its clip's volume, unless you pick a loudness when you export (-14 LUFS for online video, -16 a podcast, -23 broadcast), and then the timeline plays at that loudness too. Until now a film was brought to -14 LUFS by default, so a voice recorded quietly, with OpenFilm's Record or elsewhere, was heard some 20 dB louder on the timeline than in the Library, its room noise with it. A clip's Normalize loudness still brings one sound to a loudness of your choosing.

Recordings made in Voice Memos or QuickTime at their lossless quality (Apple Lossless) play on the timeline and in previews: no browser decodes them, and the timeline stayed silent. Voice Memos recordings from an iPhone on iOS 26 (.qta) and Core Audio files (.caf) can be imported and played too. The timeline is given a copy it plays and a preview a WAV, each made once; exports read the files themselves. A sound the timeline's browser does not decode as it is given is asked for again as that copy.
