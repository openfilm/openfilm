# OpenFilm for desktop

Studio, with a chat beside it for Claude Code, Codex and the other agents, as an Electron app.

## Open source licenses

In an installed build, choose **Help → Open Source Licenses and Notices**. On Windows or Linux,
press Alt if the menu bar is hidden. The file manager selects `THIRD_PARTY_NOTICES.md` inside
`Contents/Resources/licenses` on macOS or `resources/licenses` on Windows and Linux.

OpenFilm's [MIT license](../../LICENSE) covers its own desktop code. The folder also contains
Electron's license, [source and patch locations](scripts/ELECTRON-SOURCE.txt), Chromium credits and dependency notices. The adjacent `runtime` directory
contains the notices and source information shipped with the separate programs.

## Run from source

```sh
npm start            # builds the window's page, then runs the app as "OpenFilm Dev"
npm test
npm run typecheck
```

`node bench/media-menu.test.mjs` builds and checks empty and populated media-pane menus in an isolated Electron app, with file pickers cancelled.

`node bench/browser.test.mjs` builds and checks the browser (src/browser.mjs) in an isolated Electron app: what a web
page is kept from (the app, Studio, this computer and its network), what it must ask the person for, and where it is drawn.

`node bench/browser-agent.test.mjs` builds and checks the agents' door to it (src/browser-door.mjs) the same way: an MCP
client opens a test page in its project's tabs, reads it, clicks a link, gets a screenshot, submits a test form,
hands the page back to the user and is refused another project's tab.

`node bench/computer-use.test.mjs` checks the shipped connector against GTK
windows on a private Linux desktop. The test scripts the consent choices, fills and saves a form, and verifies both the
file and the app's status. Pi runs the CLI inside the system sandbox. Use Node 24 or newer with Bash, bubblewrap
with user namespaces, socat, ripgrep, Xvfb, dbus-run-session, AT-SPI2 and Python 3 with PyGObject and GTK 3.

`node --test src/pi-shell.test.mjs` exercises command isolation and explicit one-time permission when the OS sandbox
is unavailable. The sandbox uses macOS Seatbelt or Linux bubblewrap with seccomp, socat and ripgrep. See
[agent permissions](../../docs/agent-tools.zh-CN.md) for the limits of isolation and the separate app grants.

Run from source, the app is its own "OpenFilm Dev": its own name, data folder, Studio home and port, so it never
shares anything with an installed OpenFilm. Its renamed copy of Electron lives in `.dev/` (git-ignored).

Codex, Claude Code, the other agents, your own key, and Studio with your own media keys all work.

## Builds

`npm run release` builds the app into `.release/` (git-ignored). Without `OPENFILM_SIGN_IDENTITY` and `APPLE_TEAM_ID`
it is unsigned. Like a run from source, it never looks for updates: the feed comes from the `openfilm` package's
`product.json`, empty in the repository. Official builds, signed, notarized and
published, are produced by the project's release pipeline; see TRADEMARK.md before distributing a build of your own.

The release script retains the license documents from the Electron archive for the selected platform and architecture.
It reopens each DMG, update ZIP, Windows installer's inner archive, DEB and AppImage to compare the notices and
`app.asar` with the checked application. A mismatch stops the build. The DEB control record and desktop package
metadata must both identify OpenFilm's license as MIT.
