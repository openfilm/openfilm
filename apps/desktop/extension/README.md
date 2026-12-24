# OpenFilm for Chrome and Edge

Keeps what one sees on the web in the Library of the OpenFilm that is open on the same computer: the pictures of a page,
one of them, a part of the page, what is in view, all of it, or a video's link with its cover and title.

What it asks and draws over a page is the same as in the app's own Browser, from the same code
(`packages/openfilm/src/page-keep.mjs`, `page-keeper.mjs`, `page-finds.mjs`). Only what is its own is here:

| | |
|---|---|
| `manifest.json` | what it may do; the version, the languages and where the app listens are put in by the build |
| `src/worker.mjs` | reaches the app, takes pictures of the page, the menu of a right click |
| `src/page.mjs` | put on a page when the person presses the extension there |
| `src/home.*` | its own page: whether it is connected, how it is used, the button on pictures |
| `i18n/words.mjs` | what it says of its own |

The app's side is `../src/extension-door.mjs`: a small server on this computer that answers only this extension, and only
once the person said yes in the app.

## Build and try it

```sh
pnpm --filter @openfilm/desktop build:extension
```

Then `chrome://extensions` or `edge://extensions` › Developer mode › Load unpacked › `apps/desktop/extension/dist/openfilm`.

`node --test e2e/studio/extension.test.mjs` tries it in a real browser without a window, with a folder of its own
(`OPENFILM_CHROME`: which one).

## What it may do

| Permission | For |
|---|---|
| `activeTab`, `scripting` | The page the person presses it on, from then until they leave that page. No other page. |
| `contextMenus` | The entry of a right click |
| `storage` | The key it reaches the app by, the folder chosen last |
| `http://127.0.0.1:21736` to `21740` | The app on this computer. It reaches nothing else. |
| Every site, asked for by the browser only when the person turns on the button on pictures | That button |

A platform's video is not taken: its link, cover and title are.

## The stores

`pnpm --filter @openfilm/desktop build:extension --zip` makes the file they take. Each store gives the extension an id of
its own, which goes into `EXTENSION_IDS` (`../src/extension-known.mjs`) and out with a release of the app before the
extension is published there: the app answers no other.
