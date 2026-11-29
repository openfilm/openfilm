---
"openfilm": minor
---

Change voice: a clip's speech spoken in another voice, with how it was said kept (its pace, pauses and feeling), as CapCut's voice changer does (#546). Right-click a sound clip, or a video with its own sound, and choose Change voice…, or use Change voice in the inspector's Sound. Pick one of your own voices (My voices) or one of ElevenLabs' voices, each heard by its sample; the new sound is made and heard in the dialog first, and Use it in the clip puts it in the clip's place, one step to undo. It is as long as what it changes, so nothing on the timeline moves and its captions stay in time; a video's own sound is taken off it onto a sound track linked to it. It runs on ElevenLabs' voice changer with your own ElevenLabs key (Settings › Services, where Voice changer is a kind of its own); a recording longer than five minutes goes in pieces cut where it is quiet, up to twenty minutes at once.

Agents can do it too: `openfilm get sts --src <recording> --voice <voice>` (with `--from`/`--to` for a part, `--track` for another of its sounds) lands the changed voice, with the recording's own words of that part as its transcript.
