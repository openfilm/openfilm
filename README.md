<p align="center">
  <img src="docs/logo-light.svg#gh-light-mode-only" alt="OpenFilm" height="48">
  <img src="docs/logo-dark.svg#gh-dark-mode-only" alt="OpenFilm" height="48">
</p>
<p align="center">An open source AI video agent. Describe your first cut, then refine it on the timeline.</p>
<p align="center">
  <a href="https://www.npmjs.com/package/openfilm"><img alt="npm" src="https://img.shields.io/npm/v/openfilm?style=flat-square" /></a>
  <a href="https://github.com/openfilm/openfilm/actions/workflows/ci.yml"><img alt="Build status" src="https://img.shields.io/github/actions/workflow/status/openfilm/openfilm/ci.yml?style=flat-square&branch=main&label=build" /></a>
  <a href="LICENSE"><img alt="License" src="https://img.shields.io/github/license/openfilm/openfilm?style=flat-square" /></a>
</p>

<p align="center">
  <a href="https://openfilm.dev"><strong>Download desktop app</strong></a> ·
  <a href="#installation">Connect your agent</a> ·
  <a href="#how-it-works">Film format</a> ·
  <a href="#community">Community</a> ·
  <a href="README.zh-CN.md">简体中文</a> ·
  <a href="#languages">All languages</a>
</p>

[![OpenFilm motion study of an Arabian horse in stride](docs/openfilm-motion.webp)](https://openfilm.dev)

## About

Give OpenFilm a few clips and tell it what you want to keep. The agent puts together a first cut. You can point to a
moment and ask for a change, or adjust the cut yourself.

> Make a 15-second film from these three clips. Put “Saturday” over the opening shot, keep the original sound,
> and hold the last shot for three seconds.

**Coming in 0.6.0** · The desktop preview introduces **Chat** and **Studio**. The current stable release doesn't
include the mode switch. New users will start in Chat. If you already use OpenFilm, you'll stay in Studio until you
choose to switch.

1. **Start in Chat.** Drop the clips into a new project and send the request above. You can also send just the files.
2. **Watch and revise.** Click above the thumbnail strip to mark a moment, drag along it to select a range, or draw
   a box around the title. Try “Move this to the top left.” You can export an MP4 right there.
3. **Fine-tune in Studio.** Switch at the top of the sidebar. Drag the last cut onto a beat or edit a single
   caption. The project, timeline and conversation stay together. Switch back to Chat to review the result.

## Installation

**Desktop app** · [Download OpenFilm](https://openfilm.dev/) for Apple silicon, Windows or Linux. The last release
for Intel Macs is 0.5.6. The app includes the tools you need to edit and export locally, free of charge and without
an OpenFilm account.

Sign in to use the built-in OpenFilm agent, or connect Claude Code or Codex under **Settings → Agents**.
Cloud models and media generation may use credits. Services you connect directly bill you under your own plan.

**Your own coding agent** · With Node.js 22.2 or later and FFmpeg installed, add the OpenFilm skill.

```bash
npx skills add openfilm/openfilm
```

Open your agent in a project folder, add your clips and ask for the film. If your agent doesn't support skills,
ask it to run `npx openfilm` and follow the [agent manual](plugins/film/skills/film/SKILL.md).

From the folder containing `film.html`, run any of these commands.

| Command | What it does |
| --- | --- |
| `npx openfilm open` | Opens the local Studio editor in your browser. The mode switch is desktop only. |
| `npx openfilm film look 4.5` | Checks the film and draws the frame at 4.5 seconds. |
| `npx openfilm film render` | Writes an MP4 next to `film.html`. |

See the [CLI reference](https://openfilm.dev/docs/cli/) for render settings and media commands.

## Install as an agent plugin

For [Codex](.agents/plugins/marketplace.json), add the marketplace and install the plugin.

```bash
codex plugin marketplace add openfilm/openfilm
codex plugin add openfilm@openfilm
```

In [Claude Code](.claude-plugin/marketplace.json), run `/plugin marketplace add openfilm/openfilm` followed by
`/plugin install openfilm`.

## Editors

- **Canvas** brings notes, reference images, video and sound together on a storyboard. Arrange the shots and send
  your selection to the timeline.
- **Cut** lets you trim and reorder clips across tracks, adjust speed and fades, edit titles and captions, mix
  sound and grade footage. Link a folder to use your original media in place.

Export the whole film or a selected range. To continue in another editor, export a timeline for Final Cut Pro,
Premiere Pro or DaVinci Resolve, a CapCut draft, or an OpenTimelineIO project. Some effects need to be rendered,
and moving a project can require relinking media.

## How it works

The edit is a file you can read, diff and version. Here's the timeline for the 15-second film in `film.html`.
Each `<section>` is a track. The first track puts a title over the opening two seconds.

```html
<section>
  <iframe src="title.html#t=0,2" overrides='[{"at":"#title","text":"Saturday"}]'></iframe>
</section>
<section>
  <video src="assets/morning.mp4#t=4,9"></video>
  <video src="assets/market.mp4#t=0,7" at="5"></video>
  <video src="assets/train.mp4#t=2,5" at="12"></video>
</section>
```

`#t=4,9` selects five seconds from the first recording. The next clip starts at second five on the timeline.
`title.html` can use CSS, SVG, canvas or WebGL to draw the title. Its `frame(t)` function must draw the same picture
each time it receives the same time in seconds.

```js
window.film = {
  frame(t) {
    document.querySelector("#title").style.opacity = Math.min(1, t / 0.4);
  },
};
```

When you edit the title in Studio, the clip's `overrides` record the change in `film.html`. Keep the `#title`
selector when revising the page so that the edit still applies. See the [film format](plugins/film/SPEC.md).

## Community

Explore [community projects](https://openfilm.dev/community/) to learn from a complete edit, remix a shared film,
or add templates, music, sound effects and transitions. [Plugins](plugins/README.md) add editors and connectors.
[Skills](https://openfilm.dev/docs/community/skills/) teach agents new workflows.
Read the [sharing guide](https://openfilm.dev/docs/community/) before publishing your own work.

<p align="center">
  <a href="https://openfilm.dev"><img alt="Visit our website" src="docs/buttons/website.svg" /></a>
  <a href="https://discord.gg/a462Rs88hF"><img alt="Join our Discord" src="docs/buttons/discord.svg" /></a>
  <a href="https://www.youtube.com/@riverisbuilding"><img alt="Watch on YouTube" src="docs/buttons/youtube.svg" /></a>
</p>

## Contributing

[Run OpenFilm from source or send a pull request](CONTRIBUTING.md). Ask questions in
[Discussions](https://github.com/openfilm/openfilm/discussions). For bugs, open an
[issue](https://github.com/openfilm/openfilm/issues) and include the report from **Settings → Developer → Copy report**
after checking it for private information. Follow [SECURITY.md](SECURITY.md) to report security issues privately.

## Languages

<p align="center">
  <a href="README.md">English</a> |
  <a href="README.zh-CN.md">简体中文</a> |
  <a href="README.zh-TW.md">繁體中文</a> |
  <a href="README.ko.md">한국어</a> |
  <a href="README.de.md">Deutsch</a> |
  <a href="README.es.md">Español</a> |
  <a href="README.fr.md">Français</a> |
  <a href="README.it.md">Italiano</a> |
  <a href="README.da.md">Dansk</a> |
  <a href="README.ja.md">日本語</a> |
  <a href="README.pl.md">Polski</a> |
  <a href="README.ru.md">Русский</a> |
  <a href="README.bs.md">Bosanski</a> |
  <a href="README.ar.md">العربية</a> |
  <a href="README.no.md">Norsk</a> |
  <a href="README.pt-BR.md">Português (Brasil)</a> |
  <a href="README.th.md">ไทย</a> |
  <a href="README.tr.md">Türkçe</a> |
  <a href="README.uk.md">Українська</a> |
  <a href="README.bn.md">বাংলা</a> |
  <a href="README.el.md">Ελληνικά</a> |
  <a href="README.vi.md">Tiếng Việt</a>
</p>

## Star History

<a href="https://www.star-history.com/#openfilm/openfilm&Date">
  <picture>
    <source media="(prefers-color-scheme: dark)" srcset="https://api.star-history.com/svg?repos=openfilm/openfilm&type=Date&theme=dark">
    <img alt="Star History of openfilm/openfilm" src="https://api.star-history.com/svg?repos=openfilm/openfilm&type=Date">
  </picture>
</a>

---

“Arabian Horse” by [vinish.dev](https://vinish.dev/free-3d-models/horses), [CC BY 4.0](https://creativecommons.org/licenses/by/4.0/). Rendering, color and timing by OpenFilm.
