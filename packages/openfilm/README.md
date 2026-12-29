# openfilm

The open source AI video agent: films as web pages, the manual that teaches your coding agent to make them, the
`openfilm` command, and Studio, the editor to change anything in them.

Ask Codex, Claude Code or any coding agent to make a film. It writes the film as web pages (`film.html` cuts them
together with footage, pictures and sound), and Studio, a local editor in your browser (Chrome or Edge: films are drawn with Chromium), shows it taking shape. Then
change anything you like, by hand or by asking.

## Install

Requires Node 22.2+ and ffmpeg, on macOS, Windows or Linux; the first run downloads a headless Chromium.

```sh
npx skills add openfilm/openfilm
```

Then ask your agent for a film. If your agent has no skills, tell it: "Run `npx -y openfilm@latest` and follow the
manual it prints."

## Commands

```sh
openfilm                          # the manual, and the skills it names: all an agent needs to know
openfilm open   [folder | url]    # show a film in Studio (a GitHub address fetches it first)
openfilm film look   [what] [t | a-b]  # check the film, a page or a media file
openfilm film render [a-b]             # the MP4; --4k, --blur, --alpha
openfilm media get    [what]            # voice-over, music, sound effects, transcripts, images, video, from your services
openfilm doctor                   # what this computer has for OpenFilm, to paste into an issue
```

A long render that stops (a crash, a full memory, the computer switched off) goes on from the parts it finished when you
run the same command again: they are kept in `.openfilm/cache/render` in the project. On Windows a virus scanner or a
backup can hold files there for a while; the render waits for them or works around them. If it still slows your renders
down, that folder is the one to leave out of its scan: it holds only what OpenFilm makes itself, and can be deleted at
any time.

`SYSTEM_PROMPT.md` (in this package) is what `openfilm` tells your agent, and `SPEC.md` is the film format, for anyone
building a player, renderer or editor. Settings, how it works and the source:
[github.com/openfilm/openfilm](https://github.com/openfilm/openfilm).

## License

OpenFilm's own code is under the [MIT licence](LICENSE). The OpenFilm name and logo are trademarks
([TRADEMARK.md](TRADEMARK.md)).

In the installed `openfilm` package, see `THIRD_PARTY_NOTICES.md` and the bundled editor's
`studio/ui/dist/THIRD_PARTY_LICENSES.txt`. In a running Studio, open `/THIRD_PARTY_LICENSES.txt` on
the same local host and port to read the editor licenses in your browser. See also the
[repository notices](https://github.com/openfilm/openfilm/blob/main/THIRD_PARTY_NOTICES.md) and
[design references and media credits](https://github.com/openfilm/openfilm/blob/main/docs/provenance.md).
Check each asset's licence and your project's `CREDITS.md` before publishing a film.
