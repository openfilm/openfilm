---
name: media
description: Find or acquire media. Read before searching, importing library items, generating pictures, video, speech, music or effects, or transcribing. For footage and sounds already in the project, use the film guide.
---

# Media

`openfilm media get` brings media into the project, under `assets/`. Alone it lists what works now; `openfilm media get <what> --help` says what one takes. Look in this order:

1. The person's own: `openfilm media get my-media --prompt "<words>"` searches what they keep for every film and what they linked in from this computer (`--kind video|image|audio`; without words, the newest). What they shot or already paid for comes before anything new. The people, things and places they keep to come back the same in every film are there too (`--kind role`): when a message names one, `--take role:<id>` brings its pictures, how it looks and the voice it speaks with; give the pictures as references in every shot it is in. Their brands too (`--kind brand`): a film of one takes `--take brand:<id>` before anything else is made, and keeps to what it says.
2. For OpenFilm's own packs and other Community items available in the library, use `openfilm media get music-search`, `openfilm media get sfx-search` and `openfilm media get sticker`, each with `--prompt "<what>"` in any words and language. Each match says what of the prompt it has and lacks. When a message points at something of the library, a title, a filter, a sticker, a transition or a song, `openfilm media get my-media --take library:<id>` brings that very one and says how it goes into the film. Check each item's licence, including the files that come with it.
3. A service the person connected in Studio: voice-over, music and sound effects made to your prompt and length (`openfilm media get music`, `openfilm media get sfx`), a voice in a recording changed for another's with its delivery kept (`openfilm media get sts`, as long as what it changes, so it takes that part's place), transcripts, images, image and video search, video, and web search. Make music or a sound when the person asks for something original, when it must fit the picture exactly, or when the library lacks it. A video costs a lot: the person confirms it in Studio first. For a kind nothing makes yet, `openfilm media get` names the services that do: tell the person.

Before sharing the film or its project, check the rights to the footage, audio, artwork and any reference clips shown in a comparison.
Review `CREDITS.md` in the project. Some imports add credits automatically. Keep the supplied notices, and for CC BY
items include the creator, source and licence links. Record changes on a separate line. Make the required credits
available to viewers in the film or its published description. If the terms are missing, verify them with the source
or choose an alternative with clear permissions.

`--take <id>` brings the match you chose into the project and says how to use it. Media can also come from any service the person has a key for (with its API docs), or from your own code. A service not built in can be added as a provider: `openfilm media get` ends by saying how.

Once a file from the person's library is in the project (`--take` answers its project path, such as `assets/…`), you can
put it on a canvas with `openfilm canvas add <path>` or pass it as a reference picture to
`openfilm media get image --ref <path>`; both take project paths only, never a `saved/…` library path or a disk path
outside the project. `my-media` searches plain video, image and audio files by name, folders and generation prompt;
saved clip/page bundles and non-media files are not in it. To save a file or made result from the canvas back into the
person's resource library, run `openfilm canvas save-library` (see the canvas skill) — it saves independent copies into
an existing library folder or the default place.

When you call Studio's personal-library routes directly (for `saved/<place>` paths, starred/tag views or bundles that
`my-media` does not list), their exact contracts are:

- Take into a project: `POST /api/projects/<id>/saved/take` with `{ path: "saved/..." }`. It returns `{ path }` (a project
  path) for a file or page, or clip data for a timeline clip or group.
- Bind a library item to a project: `POST /api/projects/<id>/library/add` with
  `{ path: "saved/...", mode: "copy" | "link" }` — the key is `path` (a `saved/…` path in the personal library), never
  `source` and never a project path. Adding the same item again reuses its existing binding, including the first call's
  `copy`/`link` mode and project path: a later `mode` change does not turn an existing copy into a link or vice versa.
  `mode: "link"` points at the original file in the library, so an unplugged disk breaks the link.
- Save a project file into the library: `openfilm canvas save-library` (`POST /api/projects/<id>/saved` with
  `{ files: [{ path }], into }` under the hood). Use the command rather than hand-written HTTP calls; `into` must name
  an existing library folder.

The services and models are the person's choice: `openfilm media get` uses the one they chose for each kind. Name another with `--via` or `--model` only when they ask, or when theirs cannot do the job (a picture changed in part needs a model that redraws where a mask says), and say which you used and why. Services, their keys, and which plugins and skills are on are theirs to change in Studio: tell them what to change.

Music and sound effect generation can use the selected service's credits. If the person sets that kind to None in Studio, use existing audio or the free library. If a generation fails, tell the person what happened and wait before making another request or changing services. If the result is uncertain, collect the original job when recovery is available. Otherwise check the original request with the provider before trying again.

To recover a paid job that supports recovery, use the exact same command (the same output, prompt, model and files). Use `--fresh` only when the person explicitly wants to pay for another take.
