# Contributing

Thanks for helping. Issues and pull requests are welcome. Everything here runs on your machine with your own keys:
nothing else is needed to run it, change it or test it.

## Quick start

Use the version of Node bundled with the desktop app (see `NODE_VERSION` in
`apps/desktop/scripts/bundled-node.mjs`) for the full suite. The desktop proxy tests need
`http.setGlobalProxyFromEnv`. Node 22.18 or later works for Studio and the quick checks.
You also need pnpm 9 (`corepack enable` gives you the version this repository names in package.json),
ffmpeg on the PATH, git and a stable Rust toolchain with Cargo. Studio's build compiles the color ledger from
`crates/openfilm-color-ledger`. To rebuild just that helper, run `pnpm --filter openfilm build:color-ledger`.

```sh
git clone https://github.com/openfilm/openfilm && cd openfilm
pnpm install                 # also builds Studio's editor (packages/openfilm: build:ui)
pnpm --filter openfilm exec playwright-core install chromium-headless-shell
pnpm dev                     # Studio from this checkout, with a sample film
pnpm test
```

From the root:

| Command | What it does |
| --- | --- |
| `pnpm dev` | Studio from source (packages/openfilm's `dev`), apart from an installed OpenFilm |
| `pnpm dev:desktop` | the desktop app from source, as "OpenFilm Dev" |
| `pnpm test` | every package's tests |
| `pnpm test:quick` | all the quick PR tests, without a browser, FFmpeg or GPU |
| `pnpm typecheck` | every package's types |
| `pnpm build` | Studio's editor and the desktop app's window |
| `pnpm audit:public` | what must not be in a public repository: secrets (gitleaks), home folders, paths out of the repository, prose in another language than English outside the translations, dependencies outside this workspace |
| `pnpm check:notices` | after `pnpm build`, checks both editor license indexes, desktop packaging and runtime records |
| `pnpm check:pack` | packs `openfilm` as npm would get it, lists its files and checks them |
| `pnpm check:local` | local tests, type checks, public audit, Git history scan and package checks (requires gitleaks) |
| `pnpm pr` | open a pull request using GitHub CLI |
| `pnpm changeset` | adds a changeset to your pull request (below, Releases) |

`pnpm --filter <package> <script>` runs one package's script; the packages are `openfilm`, `@openfilm/shared` and
`@openfilm/desktop`.

## Layout

```
packages/openfilm/   npm `openfilm`: the format, the CLI and Studio
  SPEC.md              the film format
  SYSTEM_PROMPT.md     what `openfilm` prints for agents: where they are and how to work with the person
  manual/              OpenFilm's own skill that goes with no plugin, listed after it: the media
  plugins/             OpenFilm's own plugins, each a folder: its workbench, its skills (skills/<name>/), its commands
  bin/                 the `openfilm` command
  src/                 reading film.html, the host that draws frames in a headless browser, look and render
  studio/server/       Studio's server: projects, edits, history, exports, media providers
  studio/ui/           Studio's editor (React, built with Vite into studio/ui/dist, which the server serves)
  studio/client.mjs    how the command finds or starts Studio
  test/                pages the tests draw
  scripts/             `pnpm dev`; product.mjs (which build the package is, below)
packages/shared/     `@openfilm/shared`: what the desktop app's chat shares with its main process (not published)
apps/desktop/        the desktop app (Electron)
  src/                 the main process: windows, Studio, the agents, updates
  shell/               the window's page: Studio's editor (from packages/openfilm) with the chat beside it
  chat/                the chat (React)
  scripts/             start (from source) and release (a build)
skills/              the skill that points coding agents to the manual
scripts/             the public audit, the package check
docs/                pictures for the README
```

## packages/openfilm: the format, the CLI and Studio

`pnpm dev` runs Studio on port 4848, with its state and exports in `packages/openfilm/.dev/` (git-ignored), beside an
OpenFilm you have installed; its projects are in the library every OpenFilm shares. It opens a sample film in your browser, rebuilds the editor
when `studio/ui` changes (reload the page), and restarts Studio when `studio/server` or `src` change. Ctrl+C stops it.

`pnpm --filter openfilm test` runs its tests and `pnpm --filter openfilm typecheck` checks the server's and the
editor's types (and `pnpm --filter @openfilm/film typecheck` the film library's; its tests, in its own folder
`plugins/film`, run with the package's). One file, or one test in it, from the repository's top:

```sh
node --test plugins/film/lib/film-doc.test.mjs
node --test --test-name-pattern="split" plugins/film/server/film.test.mjs
```

### Trying a change with a coding agent

While `pnpm dev` runs, `packages/openfilm/.dev/bin/openfilm` (`openfilm.cmd` on Windows) is your checkout's command
on that Studio. Ask Codex, Claude Code or any coding agent for a film and tell it to run that command instead of the
skill's `npx -y openfilm@latest` (the release); the manual names the same command, so it keeps using it. Your films
appear in the Studio `pnpm dev` opened. Its state is in `packages/openfilm/.dev/` and its port is its own, so an
installed OpenFilm, its Studio on port 4747 and `~/.openfilm` are left alone; projects are the one thing they share:
every OpenFilm uses the same library, the one Studio's Settings chose (kept in `~/.openfilm/prefs.json`, which
`OPENFILM_SHARED_HOME` points it at), by default `~/Movies/OpenFilm/Projects` on macOS. A test that must stay apart
sets `OPENFILM_LIBRARY` and leaves `OPENFILM_SHARED_HOME` unset.

To make your checkout the `openfilm` your agents use everywhere, `npm link` in `packages/openfilm` (`npm unlink -g
openfilm` undoes it). That one shares `~/.openfilm` and port 4747 with an installed OpenFilm; of two Studios, the
newer version replaces the older.

## packages/shared: what the clients share

`@openfilm/shared` holds what the desktop app's chat reads: a chat turn and its events, how an agent's activity
reads, prompt references, title limits and Markdown parsing.

`pnpm --filter @openfilm/shared test`, `pnpm --filter @openfilm/shared typecheck`. It is not published: the
workspace reads its TypeScript in `src/` as it is, and the desktop app bundles it.

## apps/desktop: the desktop app

```sh
pnpm dev:desktop                              # builds the window's page, then runs the app as "OpenFilm Dev"
pnpm --filter @openfilm/desktop test
pnpm --filter @openfilm/desktop typecheck
```

Run from source, the app is its own "OpenFilm Dev": its own name, data folder, Studio home and port, so it never
shares a window or a Studio with an installed OpenFilm. Its projects are in the same library as every OpenFilm's.
Its renamed copy of Electron lives in `apps/desktop/.dev/` (git-ignored), signed only for this machine: you need no
certificate to run or change it. Its window's page imports Studio's editor
from `packages/openfilm` as source, so a change to Studio shows in the app at its next start.

`pnpm --filter @openfilm/desktop release` builds an installable app into `apps/desktop/.release/` (git-ignored),
unsigned unless `OPENFILM_SIGN_IDENTITY` and `APPLE_TEAM_ID` are set. A build you make is yours to try; before you
distribute one, read [TRADEMARK.md](TRADEMARK.md): a fork published as its own needs its own name and icon.

## The update feed and product.json

`packages/openfilm/product.json` says where the desktop app looks for updates. It is empty in the repository, so a
desktop build of your own never looks for them. The official feed is in `product.official.json`; the package npm
publishes and the official desktop app carry it. Media services are connected with your own keys: in Studio,
Settings → Services, or each service's variable in the environment (`ELEVENLABS_API_KEY`, `OPENAI_API_KEY`, …).

## Releases

Review [the notices and source checklist](THIRD_PARTY_NOTICES.md#verifying-a-release) before publishing.
[Prepare the source archive](THIRD_PARTY_NOTICES.md#retaining-and-verifying-the-reviewed-source-files)
from the release checkout. Set `OPENFILM_SOURCE_CACHE` to the retained directory and
`OPENFILM_PUBLIC_SOURCES` to the public HTTPS base, without the version. Follow the
[desktop source review](docs/media-sources.md) and run `pnpm sources:check --release`.
Keep historical tags immutable. Use a new version with the current checks for a new build.
Restrict the desktop release environment to reviewed release tags, including for manual reruns.
The release checks test availability and file integrity. They cannot establish a right to redistribute
a binary, verify the complete source of every linked library, or grant rights to demo material.
Keep the notices and applicable source downloads accessible beside the binaries, including for older versions.

Every pull request that changes what a package's users get carries a **changeset**: run `pnpm changeset`, pick the
packages it changes (`openfilm`, `@openfilm/desktop`, `@openfilm/shared`) and how much (`patch` for a fix, `minor`
for something new; `major` only by agreement), and write a line for the changelog, as a user would read it. Commit the
file it writes in `.changeset/`. A change to tests, docs or CI alone needs none (`pnpm changeset --empty` says so).
Each line in the changelog links its pull request and thanks its author.

Before a release, run the full Windows and macOS suites from **Actions → ci**. Check Metal, CUDA and WebGPU
on machines with the corresponding hardware. Hosted runners may lack the required devices.

All the packages share one version, and a maintainer releases it from their own computer:

1. A release pull request runs `pnpm changeset version` (with `GITHUB_TOKEN` set, for the changelog's links), which
   bumps the packages and writes the changelogs, and gives the version its entry in
   `packages/openfilm/studio/ui/src/lib/whats-new.ts`. It is merged once `pnpm check:local` passes.
2. Build the color ledger from that commit on Apple silicon, Linux x64 and Windows x64 with
   `node packages/openfilm/scripts/build-color-ledger.mjs`. Collect the three target folders under
   `packages/openfilm/bin/color-ledger/` in the publishing checkout. `pnpm changeset publish` checks the
   packed helpers and publishes `openfilm` to npm with two-factor authentication.
3. The desktop app is built on an Apple silicon Mac with `pnpm --filter @openfilm/desktop release --official` (signed
   and notarized), adding `--platform=win --arch=x64` for Windows and `--platform=linux --arch=x64` for Linux (`.deb`
   and AppImage). There is no Intel Mac build since 0.5.7: openfilm.dev keeps Intel Macs on 0.5.6.
   `apps/desktop/scripts/upload-release.mjs` puts the release whole into OpenFilm's downloads bucket.
4. Nobody gets it until a maintainer publishes it to a channel (beta, or stable, possibly to a share of installs
   first). The website's download links and the apps' update checks follow what each channel names.
5. The tag `v<version>` on that commit records the release. The **release** and **desktop** workflows run only by
   hand, as fallbacks.

A version is released once: whatever is merged after it goes into the next version.

### Versions

OpenFilm follows Semantic Versioning:

- `x.y.0` is a **release**, which brings new things. It gets a GitHub Release with the installers and notes in the form
  below, and an announcement in Discussions.
- `x.y.z` is a **patch**: fixes only, shipped to the desktop app as soon as it is ready. It gets its own short GitHub
  Release.
- `x.y.0-beta.N` and `x.y.0-rc.N` are **test builds** before a release. They go to the beta channel and are marked
  Pre-release on GitHub.

A suffix always comes before the version it names (`0.6.0-rc.1` is older than `0.6.0`), and installed apps update only
to a higher version. So a fix after `0.5.0` is `0.5.1`, never `0.5.0-something`.

### Release notes

Every GitHub Release is written in English, in this form. Leave out any section with nothing in it. A patch has the
summary and the kinds of change it brings, but no highlights.

```markdown
<Summary: one to three sentences on what the release is about.>

## Highlights          (releases only: three to six, each a bold lead and a sentence or two)
## Upgrade notes       (what to know or do before updating, breaking changes first)
## What's changed
### Added             (then Changed, Fixed, Security, Deprecated, Removed)
- **<Area>:** one change a person would notice, in one line. (#123, thanks @author)
## For plugin developers
## Platform            (when a runtime or a system requirement changes)
## Install or update
## Contributors        (Code: outside authors and their pull requests. Reports and ideas: reporters whose issue led to a change.)
### New contributors   (as GitHub says it: "@x made their first contribution in #123")
**Full Changelog**: <compare link>
```

- **Wording.** Say what changes for the person, in the present tense, not what changed in the code. One change goes on
  one line, starting with its area: Desktop, Studio, Cut, Canvas, Browser, Community, Services, CLI, Windows, macOS or
  Linux.
- **Links and credit.** End each line with its pull request or issue. Credit outside authors and reporters on that line
  and again under Contributors. Their @handles notify them, and that notice is the thanks.
- **Leave out** file paths, commit hashes, tests and CI, except under For plugin developers.
- **Title and tag.** The title is `OpenFilm x.y.z` and the tag `vx.y.z`. A release or a patch is marked Latest; a beta
  or an rc is marked Pre-release.
- **Before publishing,** check that every installer matches its update feed (size and SHA-512), that every link opens,
  and that every outside contributor is credited.

## Where to start

Issues labeled `good first issue` are small and say what is needed; `help wanted` ones are bigger. To take one, say so
on the issue and start once a maintainer assigns it to you: an issue with an assignee is taken, so nobody does it
twice. For a large change, open an issue first and take it the same way. Ask questions on
[Discord](https://discord.gg/a462Rs88hF).

## What we keep small

- **The system prompt** ([SYSTEM_PROMPT.md](packages/openfilm/SYSTEM_PROMPT.md)), what `openfilm` prints for agents,
  is a few lines: where the agent is, how to be with the person, and that skills say how each kind of work is done.
  It holds nothing of any one kind of work, not what a film is nor any command: OpenFilm's own skills
  ([manual/](packages/openfilm/manual), and each plugin's in [plugins/](plugins)) hold that, each
  with the commands it uses: how a film is made and seen (the one rule: the picture depends only on t), its media, its
  canvas. A new part of OpenFilm an agent works with gets a skill of its own there, never more words in the system
  prompt. No style advice or methods. If an agent gets
  something wrong, a word is added only when a skill was ambiguous; if a tool behaved oddly, the tool is fixed.
- **The format** ([SPEC.md](plugins/film/SPEC.md)): a new attribute of `film.html` is read in one place,
  [plugins/film/lib/film-doc.mjs](plugins/film/lib/film-doc.mjs), and described in the spec in the same pull request.
- **No adapters.** Pages use the web as it is; libraries load from pinned public CDNs.

## Adding a media provider

### Which services are built in

A built-in provider reads as a service OpenFilm vouches for: people hand it their keys, their prompts and their
footage. So only one kind is built in:

- **A major company, or a well-known name in its field**, offering **its own** service (its own models, its own
  index, its own voices). It can be proposed directly, with a pull request.

No other service is built in, whatever material comes with it, and we don't review proposals for one. Neither is a
service that resells or routes other companies' models, however good its API: those models reach OpenFilm through
their makers, or through a provider that is already built in.

Every service, built in or not, works with OpenFilm today through **Settings › Services › Custom services**: any
HTTP service with its address, a key if it has one, and a few words about it; the agent calls it from there, and the
key stays on the computer.

### What its pull request comes with

A provider is a plugin of its own, a folder in [plugins/](plugins/): its code `<id>.mjs`, which keeps the contract in
[contract.mjs](packages/openfilm/studio/server/providers/contract.mjs) and imports what services share as
`openfilm/service` only; its `plugin.json`, whose `service` says what its code does (what it makes and with which
models, where its key goes, its own pages: `node scripts/service-plugins.mjs --write` writes it from the code) and what
people read of it (its name and what it is in five languages, its website); and its `package.json`. Studio runs every
plugin that brings a service, in the order of their manifests. [plugins/groq/](plugins/groq/) is a small one to start
from. Its pull request comes with:

- **Tests against a fake service** on 127.0.0.1, beside its code, as `groq.test.mjs` does: what is sent, what lands in
  the project, and what the person is told when it fails. The full suite runs them with no key.
- **What the real service did**, in the description: the commands you ran with your own key, what they printed, and
  a sample of what it made (an audio file, a picture). **Never a key**: not in the code, the tests, the description
  or a screenshot. We do not ask for one.
- **Its mark** in [lib/provider-marks.ts](packages/openfilm/studio/ui/src/lib/provider-marks.ts), from
  [Lobe Icons](https://github.com/lobehub/lobe-icons) or [Simple Icons](https://simpleicons.org) (a test holds every
  provider to having one).
- **Its pricing page**, as `pricingUrl` in its code: the service's own page, which Settings › Providers links as
  "Pricing". No price words or numbers of ours: they change on the service's side.
- **Every word it shows in Studio** in all five languages: en, zh-CN, ja, ko and es, its name and what it is in its
  plugin.json (`title`, `summary`). A key in a format of its own (a region with it, say) says so where it is pasted.
- **A changeset**.

Maintainers try a provider with their own key when they have one; otherwise it is merged on its tests and on what you
showed. When a service changes and its provider breaks, whoever added it is asked first.

## Pull requests

Keep each PR to one change, with a test when it fixes a bug. Link its issue and say how you checked it; when it
changes what people see, show it before and after, in screenshots or a recording. Run `pnpm typecheck`, `pnpm test`
and `pnpm audit:public` locally. Use `pnpm check:local` for the full set including the package and Git history.

After pushing your branch, run `pnpm pr --title "…" --body "…"` with GitHub CLI signed in. Add `--draft` for work
in progress or `--base <branch>` for a stacked PR.

For a ready PR, **ci** runs one Linux job on opening, reopening, marking ready or pushing a new commit. It skips
drafts and documentation-only changes. The job runs `pnpm typecheck`, quick tests and `pnpm build` (Studio and the
desktop shell). GitHub runs CodeQL separately.

To reproduce the test selection locally, run `pnpm test:quick "$(git merge-base origin/main HEAD)"` after fetching
the base branch. Shared tests and plugin manifest checks always run. [The test selector](scripts/ci-quick.mjs)
adds groups for the modules changed by the whole PR. Shared code, package manifests, CI and unrecognized paths
run all quick groups. Run `pnpm test` locally for full coverage.

Use **Actions → ci → Run workflow** on your branch and select **quick** to run all quick groups on Linux,
including the build and package checks, while a PR is still a draft. Choose Windows or macOS for the full
suite, including browser, media and rendering tests. The **agents** compatibility check and **desktop** packaging are also manual. Merging into `main`
requires a PR and resolved conversations. Cloud tests are advisory.

A maintainer reviews every pull request, and may ask for changes. It is squash-merged, so its title becomes the
commit's: name the part and the change, as the history does (`Studio: …`, `CLI: …`, `Desktop: …`). Add a changeset
when the change ships (above, Releases).

## License

Your original code contributions are under the [MIT license](LICENSE). There is no agreement to sign.

If you drew on a design, mention the reference and what it informed. For third-party code, data, fonts, artwork
or sample media, give the upstream URL and revision, creator, licence and modifications in the pull request.
Keep the applicable copyright and licence text with the material, update the [notices](THIRD_PARTY_NOTICES.md)
and check that recipients can get any required notices and corresponding source. Check what actually ships,
including compiled assets. For demos, confirm rights to show the reference as well as the result. See
[design references and media credits](docs/provenance.md).

Be kind: see the [code of conduct](CODE_OF_CONDUCT.md). To report a security issue, see [SECURITY.md](SECURITY.md).
