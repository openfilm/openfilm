# Making a plugin

A plugin teaches OpenFilm one more kind of work. It is a folder: what an agent is taught (a skill), and what shows
outside the conversation (a workbench in Studio, actions). The plugins that come with OpenFilm are the folders beside
this file: Cut (`cut`), Canvas (`canvas`), Avatar (`avatar`), Screening (`screening`), which is also what the app's Chat
shows of a project, and Sound (`sound`), on from the start; the Browser (`browser`), which the person installs from its page (it comes with the
app, so nothing is downloaded); the connectors, an `mcp.json` each, to services' own MCP servers (Dropbox, Frame.io,
Notion, Adobe, Canva, Vimeo, Figma, Miro, Gamma, Airtable, monday.com, ClickUp, Linear, Atlassian, Todoist, Granola,
Fireflies, Cloudinary, Egnyte, Buffer, Mux, Webflow, Wix, WordPress.com, beehiiv, Zapier, Make, GitHub, Epidemic Sound,
Descript, Riverside, OpusClip, HeyGen, Tella, Eddie AI, vidIQ, Metricool, Typefully, Restream, Brightcove, WeTransfer,
Frontify, Kit, Kajabi, Framer, Feishu, Lark, Tencent Docs, Trello, Evernote, Read AI, Hugging Face, Cardboard, VideoDB,
Picsart, Stewdio, Orshot, Moda, Beautiful.ai, Brightdeck, Subframe, Unsplash, Shutterstock, Brandfetch, Mapbox,
SketchUp, Scriptivox, Windsor.ai, Livestorm, Files.com, Craft, Fibery, Grain, tl;dv, Fastmail, Wispr Flow, Jimeng,
Dreamina, Kling AI, Kling AI China, LibTV, Magnific, LottieFiles, 58pic, Aigei, Storyblocks, Vecteezy, Depositphotos, Icons8,
Coverr, Canva China, Gaoding, Huaban, Boords, Zernio, bundle.social, Upload-Post, Filestage, Basecamp, Mailchimp,
Tencent Meeting, Kapwing, invideo, Submagic, sync.so, VEED, Spline, Wistia, HappyScribe, Cleanvoice, Loudly, 1of10,
DeepL, Fathom, Circleback, Krisp, Plaud, Otter.ai, Tactiq, Fellow, Readwise, Lucid, Whimsical, Eraser, Excalidraw+,
tldraw, Mermaid, Flourish, Pixso, MasterGo, FlowUs, flomo, Weibo, Typeform, Tally, Jotform, Bitly, Klaviyo, Brevo,
MailerLite, Wrike, Smartsheet, Composio and CapCut, each in the folder of its name) and to Blender, DaVinci Resolve and Jianying
on the person's computer (`blender`, `davinci-resolve`, `jianying`, with a skill each), the Windows scene and animation
tools for Unreal Engine, Unity, Houdini Apprentice and Godot (`unreal-engine`, `unity`, `houdini`, `godot`), the After Effects XML and snapshot
reader (`after-effects`) and the Premiere Pro interchange XML reader (`premiere-pro`), and those that work through a
company's own command line, with a skill and no `mcp.json` (Box, Asana, Shopify, Baidu Netdisk, iQIYI's creator
accounts and WeCom: `box`, `asana`, `shopify`, `baidu-netdisk`, `iqiyihao`, `wecom`), all of which the Community
lists as OpenFilm's own and the person installs; the services media is made with on the person's own key (ElevenLabs,
OpenAI, Google, fal.ai and the others, a `service` each: below), every one of which Settings › Services lists
(services are not in the Community); and the film and media libraries they build on (`film`, `media`). They are made
the same way as anyone's; OpenFilm's other plugins reach people as anyone's do, through the Community.

Only in the conversation, it is a skill; also outside it, a plugin.

## Desktop and browser editions

Build new editors for the desktop app. Avatar is a desktop editor alongside Cut and Canvas. The browser edition stays at the 1.0 editor set of Cut and Canvas. Leave `web` out of new editor manifests. Studio filters the available editors before listing or loading them, preserving the app's plugin and startup preferences.

## The folder

A plugin is an [Agent Plugin](https://agent-plugins.org/specification) (version 1.0): what any agent takes of it (its
skills and its MCP servers) is written as every agent that reads Agent Plugins reads it, and what OpenFilm adds is under
the namespace the specification gives a client, `extensions["dev.openfilm"]`, which other agents leave alone.

```
my-plugin/
  plugin.json       its manifest: `$schema`, `name` (lowercase letters and digits, words joined by single hyphens),
                    `version` (1.2.3), `description`, `author`, `license`, `repository`, `keywords`; and under
                    `extensions["dev.openfilm"]` how people see it (`title`, `summary`, `icon`, by language; its
                    category and profile), `requires`, `workbench`, `tab`, `blocks`, `opens`, `parts`, where the page
                    has its workbench (`start`, `view`, `kept`, `web`, `chat`, `fixedLayout`, `history`), `formerly`,
                    `extends`, `actions`, `engines` and `permissions`, below. Every field is in one schema, the same for OpenFilm's own plugins and
                    anyone's (packages/openfilm/openfilm.schema.json), checked as a plugin is installed and before it
                    is shared: `openfilm publish <folder>` says what is not as it says
  skills/<name>/    its skills, each a folder with a SKILL.md (front matter with `name` and `description`, then the way
                    to work): what an agent is taught. The one named as the plugin is what an agent is taught it by
  mcp.json          its MCP servers (optional), below
  package.json      what runs (optional): `browser` (and `bin`, commands before actions)
  server.mjs        its server code (optional): its routes and the kernel's questions, run in the plugin host
  index.html        a page shown as its workbench (optional)
```

```json
{
  "$schema": "https://agent-plugins.org/schemas/1.0.0/plugin.schema.json",
  "name": "grade",
  "version": "1.0.0",
  "description": "Color grading: scopes, wheels and LUTs, for the person and the agent.",
  "license": "MIT",
  "extensions": {
    "dev.openfilm": {
      "title": { "en": "Grade", "zh-CN": "调色" },
      "summary": { "en": "Grade the picture with scopes and wheels." },
      "category": "picture",
      "requires": ["film"],
      "workbench": "grade",
      "opens": ["**/*.cube"]
    }
  }
}
```

A folder with only a SKILL.md at its top is a skill, not a plugin (Agent Skills); it says how people see it in an
`openfilm.json` beside it, with the same fields of how it is listed (`title`, `summary`, `icon`, `requires`, its category
and profile). A skill only teaches: it has no actions, workbench, tab or blocks; what does something outside the
conversation is a plugin. A plugin made for another agent is read too, for what it gives any agent: an Agent Plugin
without OpenFilm's namespace, or a Claude Code (`.claude-plugin/plugin.json`) or Codex (`.codex-plugin/plugin.json`)
one, its skills offered to OpenFilm's agents as theirs and its remote MCP servers as connectors (below).

What makes a folder a project is the plugins' to say too. A folder Studio gave an id is one; so is a folder that holds a
file an installed plugin `opens`, named as a plain path (the edit opens `film.html`, so a film cloned from anywhere is
a project before Studio has shown it; a pattern such as `stage/**` marks nothing). `parts`, a list of a project's
folders each written `<folder>/*`, says that a project in one of those folders is a part of the project around it, and
listed with it, not on its own (the film library's `["parts/*", "covers/*"]`: a compound clip's film, a cover). With no
plugin, Studio's id alone makes a project. `shares`, paths (patterns) of the files a plugin keeps in Studio's folder of a
project (`.openfilm/`) that go with the project when it is shared to the Community or fetched from it (the film
library's settings and subtitles' look, the canvas's boards); the rest of that folder (the project's id, its history,
its conversations, caches) never does.

A plugin's keyboard shortcuts are its manifest's too (`shortcuts`), set in the plugin's own settings (its button at the
top bar's right) with the scheme every plugin's keys come from; OpenFilm's Settings have no keys. A plugin turned off
takes its keys with it: `tabs` of its own, listed by `order` beside the
editor's (Player 20, Basic 30, Other 40; Cut's Timeline is 10); `actions`, each an id, the tab it is in, its keys in
OpenFilm's scheme as combinations (`mod+shift+b`: modifiers `ctrl`, `mod`, `alt`, `shift` in that order, then the key;
`mod` is ⌘ on a Mac and Ctrl elsewhere) and in Premiere Pro's (`premiere`) and Final Cut Pro X's (`fcp`) where those
apps have it (one list, or `{ "mac": […], "other": […] }`), and `formerly`, the lists of keys it had in OpenFilm's
scheme before (a custom scheme copied then and still holding one follows OpenFilm's keys now, and a key that frees goes
back to the action it belongs to now); `fixed`, keys that are always the same (`keys`, or `held`:
one action's key held, then another's), listed after the actions of their tab. Each is named by language (`title`).
The editor keeps one key of its own, the way of working (⌘E), which no settings list; an action a plugin before
declared is not taken again (Cut declares the basic edits: play / pause, undo, redo, cut, copy, paste, duplicate,
delete, select all, add to chat). The plugin's code reads a press as an action with
`keyAction(event)` and shows its key with `hintOf(currentKeymap(), id, MAC)` or `useKeyHint()`; its tests check its
table as the editor reads it (`keyTableOf`, `schemeKeymap`, `actionOf`, `conflictOf` from `openfilm/studio`), as
Cut's `src/lib/keys.test.ts` does. A person's custom scheme keeps the keys it gave a plugin's actions while that plugin
is off. Which key the wheel is held with to scroll sideways is the person's (`currentKeyPrefs().wheelSideways`).

Put it in your Skills folder (`~/Movies/OpenFilm/Skills` on macOS, `OpenFilm\Skills` in your Videos folder elsewhere; `OPENFILM_SKILLS`
names another), or in a project's `skills/` folder to keep it with that project. Studio's Community window (the OpenFilm
menu, or the compass beside the chat's "+") lists it under Added with its switch: as a workbench when it has a page,
else as a skill. People see "workbench" and "skill"; "plugin" is the word for those who make them.

### How it is listed: category and profile

The Community window lists workbenches and skills in the order a film is made (each says its category), and opens on a
page that sums it up at the top. OpenFilm's part of its plugin.json says so (each optional; a skill's openfilm.json the same):

| Field | What it says |
|---|---|
| `category` | `material` (shots, pictures, sets to make the film from), `edit` (cutting it, watching it), `picture` (color, motion, compositing), `sound`, `recipe` (a whole way of making one kind of film), `tool` (anything else). None: a skill is a recipe (a look, `kind: "style"`, the picture's), a plugin a tool |
| `difficulty` | how much there is to learn before the first result, 1 (anyone, at once) to 5 (a professional's) |
| `ease` | how little work a result takes once learned, 1 (all by hand) to 5 (a sentence to the agent) |
| `audience` | who it is for, by language: `{ "en": "Designers who tune animation by hand", … }` |
| `cost` | `free`, or `generation` when using it makes media with a paid service |
| `details` | what it is for and how it is used, by language, one thing a line (`When to use it: …`), as many lines as it needs |
| `needs` | what it needs beyond OpenFilm, by language, up to 300 characters (`Node 18 or later, and Box's own command line`): its page says it |

How it is used (its workbench or tab, the conversation, its commands) is read from what it brings, so it is not said.

The long story, with pictures, recordings and tables (what it makes, how, how well), is its README.md at the top of
its folder: its page shows it after what it does, in the language shown when it was written
in it too (README.zh-CN.md beside it). The pictures and recordings it shows are files in its folder (a picture on a line
of its own is shown whole; a recording too, `![](media/demo.mp4)`, though GitHub plays only animated pictures there).

### What an agent is told of a skill: `description`

An agent chooses a skill by its `description` alone. Every agent, OpenFilm's own and any other, is given each skill's
full name and description in a list at the start of a conversation, and reads the SKILL.md only once it has chosen it;
the description is carried in every request. Agent Skills, Claude and Codex read it the same way, so it is written for
all of them:

- **What it is for first,** in a sentence of its own: "Make a video from a reference video, or take one apart." An
  agent reads the start first, and Codex, which shortens a long list, keeps it.
- **Then when to read it,** in the cases a person asks for it, and when not where it could be taken for another: "Read
  it whenever the person gives a video, as a file or a link, to copy, follow, learn from or take apart: …".
- **At most 500 characters,** as every skill on is listed whole in every request, and never past 1,024, the Agent Skills standard's limit, which Claude and Codex hold to.
- **In English,** as everything an agent is told of OpenFilm, and the rest of the SKILL.md too, a person's words only as
  examples in code. An agent understands a request in any language from an English description; a list of the words
  people might ask with, in theirs, only makes every request longer. What people see in their languages is
  `openfilm.json`'s (`title`, `summary`, `details`). A skill may be written in another language; OpenFilm's own are in
  English.
- **Read by any YAML reader:** a description with `: ` or ` #` in it is in double quotes (Pi's and Codex's readers refuse
  it plain), and it has no tags (an agent is given it inside OpenFilm's own).

`openfilm publish` holds every SKILL.md to this (`src/skill-file.mjs`). What an agent would read wrong (a description
past 1,024 characters, a value a YAML reader refuses, a tag, a plugin's skill with none) is installed with a warning and
not ready to share until it is put right; a description past 500 characters and words in another script than English
are low findings (`description-long`, `not-english`), said and let be. OpenFilm's own skills have none (`src/skill-file.test.mjs`).

### What it builds on: `requires`

As a package names the packages it depends on, a skill or a plugin names the skills it builds on, in OpenFilm's part of its manifest:
`"requires": ["film"]`. OpenFilm's own are `film` (how a film is written: film.html, its pages, looking at it) and
`media` (the library and the services that make media). An agent is given the skills of the plugins on and of the
skills on, and the skills these require, and so on, each once, a skill after those it builds on; it is told what each
builds on, and reads those first. Each is told in a line at the start of the conversation, whichever agent it is (its
full name, `owner/name`, and its `description`, written as the section above says),
and the agent reads the SKILL.md when a task needs it (`openfilm skill <name>…`, several at once); a skill turned on
meanwhile is told in a note. Every skill on is in the list, in full, however many: OpenFilm's own first, then the
project's, yours, those installed. One that is off, or not installed, no agent sees: it is in no list, note or message,
and `openfilm skill` does not read it. One that requires nothing is given without them: a plugin that only lays out notes needs no film. No skill
is read by every agent; what every request of the app's own agent carries is the system prompt (a few lines on where
it is, how it is with the person, and how things are pointed at: Links, below) and its five tools (`read`, `bash`,
`edit`, `write`, `ask`), the same whatever is on.

A name in `requires` may also be a library's: a plugin with `"library": true` in its manifest, what other plugins
build on (OpenFilm's `film`: how a film is written, read, played and rendered). Only the plugins OpenFilm comes with
are libraries (`film` and `media`): they are its engine, and their server code
runs in Studio's own process, not the plugin host's. A library has no workbench and no
switch, and is in none of the person's lists: it is on while a plugin on requires it (and what it requires is on with
it), its skills go to agents then, and a plugin's page says what it builds on. Its page side is a module the page's
import map names (`@openfilm/film/page` for the film's), imported by a plugin that requires it as `openfilm/studio` is. The
film's is what a workbench that shows or changes a film builds on instead of making its own: film.html read and written,
its clips, its time (timecode, frames, speeds), how a clip looks and moves, its picture, its subtitles, its timeline and
the edits planned on it, export settings, how two films differ; and on the page what
draws and plays it (`Preview`, `Player`, the player's controls) and asks Studio for it (export jobs, covers, subtitles
made from speech). A library's page side is its package's `./page` export, as npm names a part of a package: what it says
for `browser` is built into the page and named there `<package>/page` (studio/ui/workbenches.ts reads it from the
library's own package.json), `types` is what TypeScript reads, and `default` the part that needs no page
(plugins/film/src/model.ts), which Node and a worker get by the same name. A plugin that builds on the film names
`@openfilm/film` among its dependencies, as Cut does.

So a skill of yours says only what it adds:

- what the system prompt or a skill it requires already says (how film.html is written, looking before saying it
  works, changing only what was asked, how to link) it does not say again: it requires that skill;
- a plugin that adds no way of writing (a new way to see or point at the film) brings no skill at all, only `requires`;
- a skill's sections are its own: one titled as a section of a skill it requires is a test's failure in OpenFilm's own,
  as is a sentence of one skill said again in another (eight words alike: `src/skill-repeats.mjs`). `openfilm publish`
  (and Publish in the Community) says where one of yours repeats one of OpenFilm's own skills, a low finding
  (`repeats-openfilm-skill`): require that skill instead;
- what film.html is, SPEC.md says in full and the `film` skill says for an agent; the reference reading
  (`plugins/film/lib/film-doc.mjs`) is what both name (a test holds the three together: `plugins/film/lib/film-skill.test.mjs`).

A workbench is one of two things, the first one found:

| `package.json` | What it is | What it reaches |
|---|---|---|
| `browser`: a JavaScript module | A custom element, loaded into Studio's own page and put where the workbench is | `openfilm/studio` (below), as OpenFilm's own workbenches do |
| (none) and `index.html` | A web page, shown in a frame on an origin of its own, told where the project's files are by `?project=` | The project's files, read there, and written (PUT) once the person lets it |

An element, or server code, runs only once the person lets the plugin run; nothing writes the project's files before
they say so.

A plugin's server code is its folder's `server.mjs`, written as OpenFilm's own plugins write theirs (below, *A
plugin's own server code*). Studio runs every plugin's, OpenFilm's own and anyone's, in one process of its own beside
Studio, the plugin host: a plugin's is loaded the first time it is asked something, and its routes answer under
`/api/plugins/<uid>/…`, what its element asks of `pluginApi('<its uid>', { project })` (below), anything both ways,
files and a video's ranges too. Each request says its project (`x-openfilm-project`, its id; `x-openfilm-folder`, its
folder, URI-encoded; `studio.projectOf(req)` reads
it), none for the person's own things. What it tells the project's pages (`studio.emit(root, data)`) reaches them as
`pluginApi`'s `events`.

### What it may do: `permissions`

What a plugin may do beyond reading its own folder, each with a `why` people read before they turn it on (under
`extensions["dev.openfilm"].permissions`; a skill's openfilm.json the same):

| Field | What it says | Held to it |
|---|---|---|
| `network` | `domains`: the hosts its page may reach, over https | Yes: its page reaches nothing else |
| `files` | `patterns`: the files of a project it writes (as `opens` writes them) | Yes: its page writes nothing else |
| `project` | whether it reads or changes the project's files | Studio asks before a plugin changes a project |
| `program` | it runs code of its own on this computer (its `server.mjs`) | Studio asks before it runs |
| `spend` | it spends money through the services the person connected | Each spending is asked, as an agent's is |
| `secrets` | the keys it uses, by name | Shown |
| `agent` | `scripts`: its skill has the agent run its scripts | Shown |

### A tab of the library

A plugin's workbench can be a tab of the library drawer instead, beside Media, Templates and the rest: its plugin.json
says `"tab": { "icon": "layers", "title": { "en": "Notes", "zh-CN": "笔记" } }` (each optional: the plugin's own `icon` and
`title` when left out; `"tab": true` is the same as `{}`). The tab comes after the library's own, while the plugin is on, and
is arranged with them in Settings › Advanced. It shows what the workbench would: the element (told the same `project-id`,
`plugin`, `project` and `folder`) or `index.html`. A plugin of OpenFilm's own (`plugins/<id>/`) declares
both if it wants both: its `workbench` and its `tab` show the same element, the one its `browser` module names
(`export { default } from 'openfilm/workbench/<name>'`, built from `plugins/<name>/src/index.tsx`); a tab named
by a plugin's id that is also one of the library's own takes that one's place.

A tab's element is made once for the project and kept for as long as the page is open: while another tab is shown, or the
drawer is closed, it is moved out of sight, and moved back when the tab is shown again. A move calls `disconnectedCallback`
and then `connectedCallback`; keep what the element holds across one (let it go only if `isConnected` is still false a
moment after `disconnectedCallback`, as OpenFilm's own elements do).

### What it does for others: `actions`

What a plugin does for others is declared once, as actions, and OpenFilm makes each into every way to ask for it: a
command (`openfilm <plugin> <action> …`), which every agent runs from its shell, OpenFilm's own, Claude Code and Codex
alike, and whose `--help` says the whole of it (so no agent's requests carry a plugin's tools: it reads one when a task
needs it); a line of Studio's search (⌘K) for one that needs nothing more; and a call from a page or another plugin
(`actions.run` in `openfilm/studio`, Studio's `/api/actions`). An agent host with no shell can have them as tools:
`openfilm mcp` serves them by the Model Context Protocol, beside a few of its own for what such an agent cannot do for
itself (open a project, read the skills, read and write the project's files). A plugin is on the person's Settings, MCP
and command line, by its actions' titles. The input is the same JSON for each, checked by the action's
schema.

```json
"actions": {
  "tint": {
    "title": { "en": "Tint the clips", "zh-CN": "调色" },
    "description": "Tint the clips named, warm or cool, as their style says it: for an agent, when to use it.",
    "effects": "write",
    "args": ["clips"],
    "input": { "type": "object", "properties": {
      "clips": { "type": "array", "items": { "type": "string" }, "description": "the clips' ids" },
      "warmth": { "type": "number", "minimum": -1, "maximum": 1 }
    }, "required": ["clips"], "additionalProperties": false },
    "run": "actions.mjs#tint"
  }
}
```

- `effects`: what asking for it does. `read` nothing; `write` it changes the project (the version history takes it
  back); `spend` it costs money; `send` it sends something out. One that spends or sends runs only once it is said
  yes: a command asks the person at a terminal, and an agent adds `--confirm` once they said yes in the chat; a page
  asks them and says `confirmed`; through `openfilm mcp`, `_confirmed: true`. A yes to spending is the person's alone: the agent is told to
  ask them first, and Studio refuses one an agent says for them. A yes to sending an agent may say, when sending it is
  the work it was given.
- `args`: as a command, its words in order are these fields (the last an array takes the rest): `openfilm grade tint c1
  c2 --warmth 0.4`. Any field is `--field value`, and `--json '{…}'` the input whole; a list or an object is JSON, a
  `.json` file's name, or `-` for standard input. `openfilm grade tint --help` says what it takes, from the schema.
- `run`: the module of the plugin's folder and the function it exports, `async (input, context) => answer`: `context` is
  `{ project, folder, cwd, run, say, signal }` (the project around, its own folder, where it was asked from, how `openfilm`
  is typed, a line said meanwhile, an AbortSignal for when it is no longer wanted; a process of its own is ended then); the
  answer `{ ok, lines, data?, pictures? }` (`usage: true` when what was asked is wrong;
  `pictures`, the files of those it made, are shown whole to an agent that cannot open a path). OpenFilm's own plugins'
  run in OpenFilm; anyone else's in a process of their own, as long as the plugin is on.
- `description`, and each field's: for an agent, what it does and when to use it, read whole in `--help`.
- `where`: `terminal`, only an agent in a terminal has it; `app`, it works only for an agent the app started, so one
  outside is not offered it.
- `default: true`: run by `openfilm <plugin>` alone (the canvas's `read`, the browser's `tabs`). `openfilm <plugin>
  --help` lists a plugin's actions, and every action is only ever `openfilm <plugin> <action>`: no word of its own.

`openfilm actions` lists every action there is now. What an action needs of OpenFilm in Node is `openfilm/plugin-command`:
the Studio running (`ensureStudio()`, `post(run, path, body)`, a plugin's own routes being `/api/plugins/<id>/…`), who
runs it (`agentWho()`, to mark what it adds), a project shown in Studio (`openInStudio`), media got (`getMedia`), what
the person changed meanwhile (`keptNote`), a browser launched as OpenFilm launches its own (`launch`), ffmpeg (`ffmpeg`,
`kill`), the project around a folder (`projectAround`), a library the plugin requires (`library(id)`, below) and the
`openfilm` command's own file (`OPENFILM_BIN`). What it reads or changes of the film is the film library's:
`await library('film')`. Cut's `add` (`plugins/cut/add.mjs`) and the canvas's actions (`plugins/canvas/actions.mjs`)
are written so; the film's own `look` and `render` are its actions (`plugins/film/actions.mjs`).

A plugin's `bin` (package.json) still gives commands the way it did before actions, `openfilm my-plugin <command>`, each
file run with the words typed; but only an action has its `--help` from its schema, says what it changes (`effects`),
asks before it spends or sends, and is in Studio's search: declare actions instead.

A film never depends on a plugin. What a plugin writes into `film.html` is standard HTML and CSS and files of the project,
so the film plays and renders with the plugin off.

### A connector: `mcp.json`

A plugin reaches a service your agent can use when its folder has an `mcp.json`, written as Agent Plugins writes one:

```json
{
  "$schema": "https://agent-plugins.org/schemas/1.0.0/mcp.schema.json",
  "mcpServers": { "notion": { "type": "streamable-http", "url": "https://mcp.notion.com/mcp" } }
}
```

Each server is a remote one (`"type": "streamable-http"`, an `https://` address, optional string `headers`) or a
program to run (`"type": "stdio"`, its `command`, `args`, string `env` and `cwd`; `${PLUGIN_ROOT}` in them is the
plugin's folder); at most eight, each named in lowercase letters, digits, `-` and `_`. Put no keys in the file. A
`.mcp.json` as Claude Code's plugins write one (`"type": "http"`) is read too. OpenFilm's own plugins may also name an
app's own server on this computer (`http://127.0.0.1:<port>/…`, Figma's): Connect asks for no sign-in, only checks that
it answers, and each call reaches it while the app is open. In anyone else's plugin such an address is left out.

The desktop app signs the person in to a remote server once, in their browser (the MCP authorization flow: OAuth with
PKCE, OpenFilm registering itself with the service's authorization server, a loopback redirect), keeps what it gets
sealed with the system's keychain, and refreshes it. An authorization server that lets no client register itself, or
does not register OpenFilm, but reads a client's metadata document gets OpenFilm's
(`https://openfilm.dev/oauth/client-metadata.json`, its address the client id), and the sign-in's answer comes back to
one of the three loopback ports it names (47474 to 47476). Where one does both and the document is the way it wants, the
plugin.json says so in OpenFilm's part (`"signIn": { "document": true }`: Typeform registers only the clients on its
list), and OpenFilm goes by it at once. One that refuses OpenFilm and reads no document is said so on the connector's
page, as nothing the person can put right. A server
that asks for no sign-in (it answers without one and names no authorization server) is connected without one: Connect
only checks that it answers, and should it ask for a sign-in later, the person connects it again. Its plugin.json says
so in OpenFilm's part (`"signIn": false`), so its page says so before it is connected. A sign-in asks for every
permission the server offers, unless the plugin.json names those it is for (`"signIn": { "scopes": ["posts:read",
"posts:write"] }`: Zernio's others run ads and move money), and to stay signed in (`offline_access`) where the
authorization server lists that (once more without it, should it be refused). Every agent the app runs, its own, Claude
Code, Codex and the rest, then has the service as a command, never as tools: `openfilm notion` lists what it does,
`openfilm notion <tool> --help` says what one takes, and `openfilm notion <tool> --field value` (or `--json '{…}'`)
calls it, through a door on 127.0.0.1 that puts the person's token on each request (the session's `OPENFILM_CONNECTORS`
says where), so none holds the credentials and no request carries the service's tools; a tool that may change something
asks the person first, and one a server keeps for its own cards (MCP Apps' `_meta.ui.visibility` without `"model"`) is
left out, as the chat shows none. A plugin with only an `mcp.json` and its plugin.json is listed as a connector in the
Community, with `examples` (a few things a person could say, in each language) offered on its page.

A server that takes a key the service gives the person, in place of a sign-in (GitHub's personal access token,
Epidemic Sound's MCP key), says where it goes with `${user_config.<name>}` in its headers, and what it is under
`userConfig` in the plugin.json's OpenFilm part, as Claude Code plugins' `userConfig` (a Claude Code plugin's own is
read alike; the schema's `userConfig`, `src/user-config.mjs`):

```json
"mcpServers": { "github": { "type": "streamable-http", "url": "https://api.githubcopilot.com/mcp/",
  "headers": { "Authorization": "Bearer ${user_config.token}" } } }
```

```json
"userConfig": { "token": { "title": { "en": "Personal access token" }, "description": { "en": "A fine-grained token…" },
  "url": "https://github.com/settings/personal-access-tokens/new" } }
```

Connect then asks for it on the connector's page, with its words and a link to where to get it (each is secret,
`sensitive`, and needed, `required`, unless it says not), checks it by reading what the server offers, and keeps it as
a sign-in's tokens are, sealed, for that address alone; the door puts it in each request's headers. A key the service
stops taking is said on the page, to be put in again. A person adding a connector by its address gives its key there
when it takes one (sent as `Authorization: Bearer`).

A program (`stdio`) is a connector on this computer: an app's own MCP server, as Blender's, DaVinci Resolve's and
Jianying's are.
It is at the same door, so agents reach it the same way (`openfilm blender …`), but Connect is no sign-in: the app is
looked for and checked, the person says yes once to what the agent may then do in it, what readies it runs (its add-on
put in), and its program is started once to read what it offers. From then on the door starts the program when an
agent first calls it and stops it after five idle minutes and when the app quits. What the plugin.json's OpenFilm
part says under `local` is how (the schema's `local`, `src/local-connector.mjs`):

```json
"local": {
  "app": "Blender",
  "find": { "darwin": ["/Applications/Blender.app/Contents/MacOS/Blender"], "win32": ["${ProgramFiles}/Blender Foundation/Blender */blender.exe"], "linux": ["blender"] },
  "bundle": { "id": "org.blenderfoundation.blender", "program": "Contents/MacOS/Blender" },
  "version": { "args": ["--version"], "min": "5.1" },
  "download": "https://www.blender.org/download/",
  "needs": [{ "command": "uvx", "name": "uv", "download": "https://docs.astral.sh/uv/getting-started/installation/",
    "install": { "darwin": ["/bin/sh", "-c", "curl -LsSf https://astral.sh/uv/install.sh | env UV_NO_MODIFY_PATH=1 sh"] } }],
  "setup": [["${APP}", "--background", "--online-mode", "--python", "${PLUGIN_ROOT}/setup.py"]],
  "consent": { "en": "The agent can then work in Blender…" },
  "allow": ["jump_to_tab_by_name"]
}
```

The app found is `${APP}` in its `mcp.json` (`"command": "${APP}"`, or a variable: `"env": { "BLENDER_PATH": "${APP}" }`)
and in its `setup`, which runs only after the yes and says why it failed by printing `OPENFILM-SETUP failed: <why>`.
A `version` with no `args` is what the app's bundle says (macOS), for an app that would open if it were run to ask it.
A program it `needs` that is not there is put in by its maker's own installer, `install` for that system, also only
after the yes (which says so); with none, Connect says where to get it.
A server that is an npm package (Jianying's `mcp.json` runs `npx -y @capcut/jianying-mcp@0.8.120`, as any agent would)
gives that version's checksum, as npm says it, under `integrity` (`sha512-…`): OpenFilm then fetches the package itself,
after the yes, keeps it only when it is that one, and runs it on the Node it has, so the person needs no Node.js. Name
one exact version, of a package that brings all it runs on: its dependencies are not fetched.
`consent` is what the person is shown; `allow` the tools that yes covers, never asked again (DaVinci Resolve's
sandboxed `run_script`); any other tool that may change something is asked as a remote connector's is. Its program
runs with the login shell's variables (none of OpenFilm's own). Give it a skill: how its work fits the film (the
stage's size, where its files go in the project, `openfilm cut add`), and that long work (a render) runs from the
agent's own shell in the background, never through a tool, which is waited for five minutes at most.

A service with no server the app can sign in to, whose maker has a command line, is a connector too, among OpenFilm's
own (Box, WeCom and four more). Such a plugin has no `mcp.json`: its skill teaches the agent that command line, and its
plugin.json's OpenFilm part names the program (`"commandLine": "box"`), so the Community and the Library list it with
the connectors. The app connects nothing for it and keeps no sign-in: `needs` says what to install, the agent helps the
person with that and with signing in the first time, and its skill says what to ask the person first. In anyone else's
plugin the name is not read, and one that is a skill alone is listed as a skill.

A connector is anyone's: one published to the Community, installed, is signed in to as OpenFilm's own are, and a
person adds one of their own by its server's address (Library › Connectors), kept on their computer alone. Each is at
the door by an id, its sign-in kept under it: OpenFilm's by their name (`notion`), anyone else's `owner--name`; a
sign-in is kept with the address it was got for and never sent to another (`src/connector-list.mjs`,
`apps/desktop/src/connectors.mjs`).

### A service: `service`

A plugin brings a service, somewhere media is made, found or searched for with the person's own account, when its
plugin.json's OpenFilm part has a `service` (packages/openfilm/src/service-manifest.mjs, the schema's `service`):

```json
"service": {
  "name": "Acme Voice",
  "verbs": ["voice", "tts"],
  "models": { "tts": [{ "id": "acme-2", "name": "Acme 2" }] },
  "key": { "env": "ACME_API_KEY", "hosts": ["api.acme.ai"], "urls": ["OPENFILM_ACME_URL"] },
  "links": { "keys": "https://acme.ai/keys", "billing": "https://acme.ai/billing", "pricing": "https://acme.ai/pricing" },
  "site": "acme.ai"
}
```

`verbs` are the kinds of `openfilm media get` it serves (`voice` lists voices for `tts`, `web-fetch` reads pages for
`web-search`); `models` what it makes each with, its default first, by the names people know them by. `key` is how its
key is used, and is held to: the person's key goes to `hosts` and nowhere else (a request to any other address is
refused before it leaves), `env` names the variable it may be read from, `urls` the `OPENFILM_<NAME>_URL` variables a
test server is set in, `shape` how what is pasted is read when it is more than the key (Azure's `<region>:<key>`: its
group `key` is the secret, the others are given to the code), `valid` and `invalid` the secret's pattern and why one
fails it, `sign` a signature the door makes with it (`aws4`, `volc4`, `tc3`, `basic`). `keyless`: it also works with no
key (with no `hosts` it takes none at all, a public collection say). `takes`: the opt-in options of a verb it takes, by verb; the one there is is `web-search`'s `objective`
(`{ "web-search": ["objective"] }`), a sentence or two the agent writes on what the search is for. `openfilm media get
web-search` shows `--objective` to the agent only while a service that takes it serves the search, and sends it only to that
service, as `args.objective` (a string, never blank); for every other service the options and the request are as they were,
and its code never sees it. `links` are its own pages for a key, a balance and its prices; `site` its website as people know it; `group`
another service's plugin id it is shown as part of (one card, a key for each); `comesWith` one that Settings ›
Services shows first, the others behind "N more". The plugin's `title` and `summary` are its name and what it is, in
five languages, and its `icon.svg` (or `.png`, `.webp`) its logo: Settings › Services and the model menus draw it where Studio
has no mark of its own for the service, in the text's color where marks are one color, so draw it as a mark on a
clear ground (24 × 24, like OpenFilm's own services' icons). What else Studio needs of it before its code runs is
said there too: a model's `spec` (what a picture or clip model makes, which the canvas offers), `linkedSpec` (what it
makes where its files can be linked, as OpenFilm's service runs it, where that differs) and `clones`; the
service's `speechFormat` (`mp3`: a recording to write down is sent as a small MP3), `clones` (it makes a voice of a
recording sent with a run), `checksAccount` (its code holds what is pasted beside the key to its rules),
`libraryVoices` (voices of its own the resource library lists) and `samples` (the https folders its official
recordings are in, the only places the library plays one from).

Its code never has the key, and every service's code, OpenFilm's own and anyone's, is written the same way and runs in
the plugin host: its `server.mjs`'s `service` export, made with `service({ … })` from `openfilm/service` (the one module
of OpenFilm a service imports), keeping the contract in packages/openfilm/studio/server/providers/contract.mjs. It
writes `{key}` where the service's docs put the key (a header, the address) and sends through `ctx.door` (`call`
does): such a request goes through Studio's door, which alone has the key, puts it in and sends it to `hosts` only; one
that names no key (a result on a CDN) goes straight. What it reads of the project (`ctx.read`) and the job it keeps
(`ctx.checkpoint`, so a restart waits for a job taken instead of paying twice) are asked of Studio; what it makes, it
returns (`files`, under `assets/`), and Studio has the host write each in place. OpenFilm's own keep their code in
`<id>.mjs` (OpenFilm's cloud runs that with its own keys) and their `server.mjs` gives it to the host.
`node scripts/service-plugins.mjs --write`, from the repository's root, writes their `service` from what their code
says, and e2e's service-plugins test holds the two together; tests run against a fake service on 127.0.0.1 (`groq/` is
a small one to start from). Settings › Services lists every service, OpenFilm's own and those plugins bring, each with
Add a key.

### `look`: what an agent sees of your dimension

A workbench plugin lets an agent check its work without the interface: a `look` action that tells the film as your
workbench sees it, in numbers and pictures, as the film library's `look` tells the picture and the sound.

```json
"look": {
  "title": { "en": "Look at the grade" }, "description": "…", "effects": "read", "args": ["target"],
  "input": { "type": "object", "properties": { "target": { "type": "array", "items": { "type": "string" } } }, "additionalProperties": false },
  "run": "look.mjs#look"
}
```

- `target`: what of yours to look at (a clip's id, a file of the project), then a moment in seconds (`12.5`) or a stretch
  (`3-6`); none, the whole film over its whole length.
- Its lines: what it looked at first, then what it found, every number with its unit (`-14.2 LUFS`, `6500 K`, `12 %`,
  `3.5 s`), what is wrong (`✗ …`), what to watch (`! …`), what is right (`✓ …`), and last the path of each picture it
  saved (`→ …`), under the project's `.openfilm/look/<plugin>/`; its `data`, your numbers, for a program.
- `ok: false` when the film or the look failed (its lines say why), `usage: true` when what was asked is wrong.

`runLook` and `lookArgs` (the film library's, `(await library('film')).drawing()`) read a look's words and draw its
answer as the convention says.

## Links

A link names a thing of the project: a path in its folder and, after `#`, what in that file. After `#` there is only
what the web already has, so agents write links untaught and every plugin's mean the same: an element's id (HTML), and
a time and a part of the picture as W3C Media Fragments write them (`t=`, `xywh=`, joined by `&`), the same `#t=` the
film's sources are cut with.

| Link | What it names |
|---|---|
| `film.html#<clip-id>` | a clip of the film, by its id |
| `film.html#t=12.5` | a moment of the film, in seconds |
| `film.html#t=3,6` | a stretch of it |
| `film.html#t=12.5&xywh=640,200,320,180` | a part of the picture then: x, y, width, height in the stage's pixels |
| `assets/a.mp4` | a file of the project (`#t=3,6` a stretch of it, `#xywh=…` a part of its picture) |
| `.openfilm/canvas.json#<node-id>` | a thing in a plugin's own file, by its id |

The film's links are the film library's (`film.html#…` above: plugins/film/src/lib/film-links.ts); a plugin's are its
own, written the same way. It is one form both ways. What the person points at reaches the agent as numbered links to where it is (`[1: the
logo](film.html#t=12.5&xywh=…)`, and what is there after the message); the agent points back with Markdown links to the
project, which the chat draws as the same pills. An action says the same links (`openfilm cut add` says each new
clip's), and a plugin opens them (`open`, below). Opening one shows the workbench that shows its file (the edit for
`film.html`, the canvas for its boards, a plugin's for the files it claims), which shows the thing and lights it a
moment; a file no workbench claims is pointed out in the library.

So a plugin of yours:

- keeps its things in its own files, each with an `id`; a link to one is its file and `#` its id. No other form.
- shows its files' links in `show(link)` (`provide`, below), read with `links` (`openfilm/studio`): `t=` where its
  things have time, `xywh=` where they have a picture, and lights what the link names for a moment, so it is found.
- leaves the way links are written to the system prompt: a skill of yours says to link what it changed, not how.

## References: your things in the chat

What the person points at in your workbench goes into the app's chat as fully as a clip of the film does: a pill with
your words, mark, colour and picture, a card when the pointer rests on it, lit in your workbench while the pointer is on
its pill (and the other way round), shown when pressed, and for the agent a numbered link with a line of what it is.
Studio's own things (a file of the project, a voice, an example) are references made the same way, and so are those of
OpenFilm's plugins: the film library makes the film's (a clip, a layer, a region of the picture, a moment, a range, a
track, a subtitle line: `filmReference` in `@openfilm/film/page`), the canvas its nodes. The chat knows no kind of thing,
only this.

A reference is an object:

| Field | What it is |
|---|---|
| `link` | Where it is: a link to the project (Links, above), or an `https:` address for a thing outside it. Without one, `id` |
| `id` | Its own id, for a thing that is no place (a band of an equalizer): the chat calls it `<your plugin>:<kind>:<id>` |
| `kind` | What it is, in your words: lowercase letters, digits and `-` (`node`, `band`) |
| `label` | The pill's words |
| `facts` | What the agent is told of it after its link: one line in English, what it is, its numbers with their units, and how to go on with it (`openfilm color look 12.5`, the model to make it again with) |
| `owner` | Your workbench's name (its element's `plugin` attribute) |
| `detail` | Quieter words after the label (a length, a service) |
| `icon` | Its mark: one of `film`, `folder`, `scissors`, `workflow`, `clapperboard`, `audio`, `palette`, `layers`, `projector`, `spline`, `box`, `globe`, `pointer`, `crop`, `clock`, `brackets`, `rows`, `quote`, `paperclip`, `frame`, `shapes`, `video`, `mic`, `waves`, `music`, `captions`, `blocks`, `image`, `pen`, `type`, `sparkles`, `sliders`, `sun`, `wand`, `camera`, `user`, `map-pin`, `file-text`, `table`, `chart`, `square`, `circle`, `star`, `tag`, `bookmark`, `link`, `hash`, `list`, `grid`, `message`; or a picture of your own as a `data:` SVG or PNG |
| `tone` | The colour its mark sits on: a CSS colour, or one of the page's colour variables (`var(--clip-video)`) |
| `image` | Its picture: `{ src }` (an address the page loads, or a `data:` picture), or `{ viewer: true }`, what your workbench shows now, taken by the app as the person points (`frame`, below); `crop` the part meant, in pixels of `stage`, the size the picture shows |
| `card` | Its card: `{ title, rows: [[label, value]…], text?: [paragraph…] }`, in the person's language |
| `data` | Your own fields, kept with the pill (in a conversation too) and given back to you with it |

`chat` (below) takes them, and your workbench says what it knows of its things to the chat through `provide` (below):
`describe(link)` makes a reference of a link to one of your files (the agent's links in its replies, pills kept in a
conversation), `hover(reference)` lights the thing whose pill is under the pointer, `draft(references, numbers)` marks
those in the message being written with the number each has there (the one the agent reads it by); both are told to
the workbench that owns a reference and to every one that shows its link's file (Screening lights the edit's moments
too). `reveal(reference)` shows one when its pill is pressed: `true` when it did (the edit marks a subtitle line so);
otherwise one with a link is opened as that link, and one without is given to its owner alone. `frame(reference)` says what element a
`viewer` picture is taken of (mark the overlays to leave out of it `data-capture-hide`), and `complete(reference)`
finishes one as its message is sent (what is worth measuring only then). A reference dragged out of your workbench
carries `application/x-openfilm-ref`: a JSON array of references, which the chat takes as pills.

## An element: `openfilm/studio`

The module named by `browser` default-exports a custom element (a class that extends `HTMLElement`). Studio defines it,
puts one where the workbench is, and tells it:

- `project-id`: the project shown, for `openfilm/studio`
- `plugin`: its workbench's name, which others put files into it by
- `project`: where the project's files are read and written, as a page is told
- `folder`: the project's folder on this computer

It imports `openfilm/studio` by that name: Studio's page has an import map that names it. It needs no framework and no build.

The module may also export `Preview`, a custom element that draws one file of a kind its workbench opens (its
manifest's `opens`), only to be looked at: Studio shows a file so where it has no project to open it in (an example's
board, on its page in the Community, is drawn by the canvas's). Studio finds it by the manifest, defines it, puts one
in the box the file is shown in and sets two properties, again whenever they change: `content`, the file as read (a
JSON file's value, else its text), and `fileUrl(path)`, where a file it names is read from.

```js
// ui.js
import { project, topBar, toast, chat, addTo } from 'openfilm/studio';

export default class FileCount extends HTMLElement {
  connectedCallback() {
    const id = this.getAttribute('project-id');
    const of = project(id);
    const draw = () => {
      const state = of.get();
      this.textContent = state ? `${state.name}: ${state.files.length} files` : '…';
    };
    draw();
    this.stop = of.subscribe(draw);
    topBar.set(this.getAttribute('plugin'), { tools: [{ id: 'hello', label: 'Say hello', icon: 'film', onClick: () => toast('Hello') }] });
  }

  disconnectedCallback() {
    this.stop?.();
    topBar.set(this.getAttribute('plugin'), null);
  }
}
```

### What it gives

`version`: `1`. A change that would break a plugin written for it comes with a new number.

**The project.** `project(id)` is the project, the same object each time:

- `get()`: the project as it is now, the same value until something in it changes; `null` until Studio has read it.
  `{ id, name, folder, film, files, made, sources, shown, chat }`:
  - `folder`: its folder on this computer
  - `film`: the address its files are served from, ending in `/` (`film.html` and every file beside it, by path)
  - `files`: its media and its pages as the library lists them: `{ path, name, kind, size, mtimeMs, durationMs?, w?, h?, … }`
  - `made`: how files were made by a service (`openfilm media get`), by path: `{ words, by, model?, … }`
  - `sources`: where a file's bytes, poster and waveform are read from: `file(f)`, `poster(f)`, `wave(f)`, `pagePoster(f)`
  - `shown`: the workbench shown, by name (`edit`, `canvas`, a plugin's), or `null`
  - `chat`: the app's chat beside the project, `{ open, toggle() }`, in an app that has one; else `null`
- `subscribe(listener)`: be told each time `get()` changes; returns the way to stop.
- `film.read()`: `film.html` as read: `{ text, rev, value, problems, missing }`; `value` is the film (`{ stage, tracks }`,
  SPEC.md), `null` when the file does not read.
- `film.write(ops, rev)`: write edits, by clip id, as the edit writes them, made against revision `rev` (`null`: whichever is
  there). They are applied to the film as it is: one that moved on meanwhile keeps what was written to it (`rebased: true`),
  and an edit whose clip is gone is refused (the promise rejects with why). The edit shows the result at once. An edit is
  one of `{ op: 'fields', clip, fields }`, `{ op: 'set', clip, field, value }`, `{ op: 'insert', clip: { src, … }, at }`,
  `{ op: 'move', clip, at }`, `{ op: 'remove', clip }` and the others in `plugins/film/server/ops.mjs`.
- `importFiles(files, { into, onProgress })`: bring files of this computer (`File`s) into the project, under `into`
  (`assets`); resolves with where each landed.
- `showFile(path)`: open the library on a file of the project, the file pointed out.

**The page.**

- `toast(message, { error })`: say something at the foot of the page.
- `openSettings(section)`: open OpenFilm's Settings, on `general`, `agents`, `models` (the services that make media) or
  `developer`. `openPluginSettings(id)`: open a plugin's own settings, the window its button at the top bar's right
  opens (only that plugin's: what it gives Settings and its keys, never in OpenFilm's Settings).
  `connectService(id)`: Settings › Services open on one service's card (its key pasted, or `openfilm`, the account
  signed in to), as a model menu's greyed line asks. `openCommunity(line, sub)`: the Community, on a place
  (`plugins` with `services` or `models`: the services that make media with the person's key, the models that run on
  this computer).
- `topBar.set(owner, { tools })`: buttons on the top bar, before the workbench switch, in place of the ones `owner` put there
  before; `topBar.set(owner, null)` takes them off. A tool is `{ id, label, onClick, icon?, text?, pressed?, disabled? }`:
  an icon (a name as a plugin's `icon` gives one: `film`, `folder`, `scissors`, `workflow`, `clapperboard`, `projector`, `spline`, `box`, `audio`,
  `palette`, `layers`) or a few words (`text`), with `label` as its tooltip. The bar draws them itself, so they look like
  its own and work whatever the element is drawn with. Buttons stay until taken off: take them off as the element goes, or
  while it is not the workbench shown (`shown`).

**The app's chat** (the desktop app; in a browser each is `undefined`). Each takes references (References, above).
`chat.refer(reference)` puts one in the message being written (`chat.refer(reference, instead)` in the place of one there, as
a box moved on the picture), `chat.unrefer(reference)` takes it out again;
`chat.select({ projectId, refs, range, moment })` says what is selected, the stretch marked and where the person is
(the chat's "@current selection", "@current range" and "@current time"); `chat.hover(reference)` says what the pointer
is over (`null`: nothing); `chat.ask({ text, refs })` puts words and references in the message, sent when the person
sends it.

**Between workbenches.**

- `addTo(name, paths, { show, openingTitle })`: put files of the project, by path, into the workbench `name` (`addTo('edit', [path])` puts
  them at the end of the film; `show: true` shows that workbench after). Kept until that workbench is there to take them.
  For a single video sent to Cut, optional `openingTitle: { text: 'First take', style: 'classic' }` adds a separate
  editable text clip over the first three seconds (or less for short clips) in the same undo step. Use
  `'classic'`, `'bold'` or `'label'` and a nonempty line of text. Omit it to send only the video.
- `links`: a link read, as `show` is given one: `links.parse(link)` its path and what after `#` (null: it names nothing
  in the project); `links.time(fragment)` the moment (`{ at }`) or stretch (`{ start, end }`) of its `t=`, and
  `links.box(fragment)` the part of the picture of its `xywh=`, each null when it has none.
- `open(link)`: send the person to what a link names (Links, above): `open('film.html#' + id)` after putting a clip in
  the film shows the edit with it selected.
- `provide(name, { add, command, opens, show, settle, restored, describe, hover, draft, reveal, frame, complete })`: what
  your own workbench takes while it is there (the last six are about its references: References, above);
  returns the way to take it back. `add(paths, { show, openingTitle })` is called for `addTo`; `command(command)` for a command meant
  for it alone. `opens`: the files it shows, as patterns of paths in the project (`film.html`, `.openfilm/canvas.json`,
  `looks/*.cube`, `**/*.cube`: `*` in a name, `**` across folders, matched against the whole path); a link to one of
  them shows your workbench and calls `show(link)` with it. The pattern that names a path most closely wins. Studio
  remembers what a workbench said it opens, so once it has been in the page a link shows it again while it is not.
  The project's version history is Studio's, whichever workbench is shown: `settle()` is called as it opens and before
  it saves a version or puts the project's files back (stop what plays, write what is still waiting; it waits for the
  promise), and `restored()` once a version's files were put back, here or in another window (forget your undo steps,
  read the files again). What was asked of it before it was there is given to it now. `name` is its `plugin` attribute.
- `onCommand(listener)`: the app's commands that are not the page's own and not a link (`{ type: 'highlight', ref }`,
  `{ type: 'show-box', time, box }`, `{ type: 'show-track', track }`…); returns the way to stop. A clip, a moment, a
  stretch, a node or a file the app asks to show is a link, given to the workbench that shows it.

**Blocks.** A workbench whose element runs in Studio's page (OpenFilm's own, or one someone made, once the person lets it
run) can be laid out among the page's panels, as the edit is, instead of taking the whole of the page's middle: its plugin.json says which blocks it draws, and Studio arranges
them with the page's own (the app's chat, the library) and with blocks another workbench draws. The person shows, hides,
sizes and moves them from the layout's menu, as the edit's; each workbench has an arrangement of its own.

```json
"blocks": [
  { "id": "scopes", "title": { "en": "Scopes" }, "edge": "left", "size": 320 },
  { "id": "wheels", "title": { "en": "Wheels" }, "edge": "right", "size": 320, "open": false },
  "edit:viewer", "edit:timeline"
]
```

A block: `id`; `title` by language; `edge`, where it is when the panels are docked: `center` (the main block, one), or
`left`, `right`, `top`, `bottom` of it; `size`, its width beside the main block or its height above or below it, as it
first opens; `open: false` to start hidden; `min`, the smallest it is drawn where panels float (`[width, height]`);
`range`, the sizes a person may give it. `"owner:id"` is a block another workbench draws, as that one declares it (the
edit's are `viewer`, `layers`, `inspector` and `timeline`): the example shows the edit's viewer and timeline beside its
own. `"blocks": "edit"` instead lays the workbench out in the edit's arrangement. The workbench of a plugin someone made
is named by its skill's uid (`local/grade`): its element's `plugin` attribute, the `owner` of its own blocks below.

The element draws each of its blocks into the place Studio gives it:

- `blocks.slot(owner, id)`: the place of block `id` of the workbench `owner` (its `plugin` attribute): an element that is
  the same one for the page's life. Studio puts it wherever the block is in the arrangement shown, and takes it out while
  the block is not there; what is drawn in it stays drawn.
- `blocks.draw(owner, id)`: say the block is drawn; returns the way to say it no longer is. Studio lays a block out only
  while it is drawn.
- `blocks.shown(owner, id)`: whether it is in the arrangement shown now and visible; `blocks.subscribe(listener)` is told
  when that changes, and returns the way to stop.
- `blocks.open(owner, id, open)`: show or hide it in the arrangement shown.

```js
const scopes = blocks.slot('grade', 'scopes');
const stop = blocks.draw('grade', 'scopes');
scopes.append(drawScopes());
```

**Where the page has it.** Studio's shell names no workbench: what it does with each is what its plugin.json says.
Without any of these, a workbench with blocks is laid out among the page's panels once it is first shown (its element
put in the page then, and kept there for the project), and one without takes the panes' place whole.

| Field | What it does | OpenFilm's own |
|---|---|---|
| `"start": true` | A project opens on it when none was chosen there (the first on that says so, in the person's order; else the first on), and its element is put in the page with the page, not when first shown | Cut |
| `"view": "<workbench>"` | It is a view of that workbench: drawn by that one's element (one element for both; a `browser` module that names the same `openfilm/workbench/<name>`), in an arrangement of its own (its `blocks`), and shown as that one to the rest of the page (`shown`, a link to a file both open) | Motion and Color, views of the edit |
| `"kept": true` | Its element is put in a box of its own over the panes once the project has opened and the page is idle, and kept there, hidden, while another workbench is shown: showing it never loads it again, and the panes stay laid out under it. Its `blocks` (one main block) place the box. While it is shown, the library's "+" puts files into it (its `provide`'s `add`) | the canvas |
| `"web": true` | Studio in a browser offers it too; without it, only the desktop app does | Cut, Canvas and Sound |
| `"chat": true` | It is what the app's Chat shows of a project, beside the conversation: the film, and a way to point at what to change. Studio offers it among its editors as any other, and its switch is Studio's alone: Chat shows it on or off, while the libraries it `requires` are on. While it is shown the top bar has how it is used (a question mark), full screen and its own buttons, nothing else. OpenFilm's own only: the first that says so | Screening |
| `"fixedLayout": true` | Its blocks stay where it declares them, never rearranged by hand: its layout menu offers them as declared, laid out for vertical films (the main block a full-height column), and the saved layouts; none for one block alone. Its panels still show, hide and resize | the canvas |
| `"history": true` | While it is shown, the top bar has the project's Version history: the editor whose work the versions keep | Cut |

A plugin that was renamed says the ids it had before in `"formerly"` (up to eight): wherever one was kept, it is read
as this plugin (the person's order of the workbenches, the parts a shared film says it was made with). Cut says
`["edit"]`. One of OpenFilm's own that was in the Community before says its uid there: a copy installed from there is
listed no more, and its tabs open this one. Screening says `["riverisbuilding/screening"]`.

**A plugin's own server code.** A plugin, OpenFilm's own or anyone's, may bring a `server.mjs`, whose routes answer
under `/api/plugins/<id or uid>/…` while the plugin is on, in the plugin host (`studio/server/plugin-servers.mjs`
says how to write one; OpenFilm's libraries, the film's, still run theirs in Studio's own process).
Its code imports what it needs of Studio's server by one name, `openfilm/plugin-server` (a project's own folder, its
files read and written as Studio's rules say, written whole, put in the trash or the recycle bin, a file's facts and a
clip's frame, how its files were made, the person's shared folder, the Library's items, the `openfilm` command's own
file, and answering a request; and the types its routes and hooks are written with, `PluginStudio`, `PluginHandler`
and `HistoryHooks`), and nothing of the package by its path: a test holds OpenFilm's own to it, a file it names by its
place (`new URL('../…', import.meta.url)`) and an import with a query (`?raw`) as well. What it reads or changes of the
film it asks the film library for: `await library('film')` (from
`openfilm/plugin-command` or `openfilm/plugin-server`; a library its manifest `requires`, never a path into its folder)
is what the film library's package exports (`plugins/film/index.mjs`): film.html read and written, a project's film
changed by ops (`readProjectFilm`, `editProjectFilm`, `applyOps`, with `FilmValue`, `Track` and `Op`, whose types a
plugin's code names as `import('@openfilm/film')`, a dev dependency of the workspace), how two films differ, what a
version keeps of one, a three-way merge, where an address the film asks for lives on disk (`fileOf`) and a media file's
facts (`mediaFacts`); it loads no browser. What draws a film, for a plugin that looks at or renders one, is its
`drawing()`, loaded when asked with the browser: `open` a film or page to draw its frames, `serve` a folder as the
film's host serves it, `render`, and a plugin's look run as the convention says (`lookProject`, `runLook`). The film
library is a plugin like any: its modules are its own (`plugins/film/lib`, `plugins/film/server`), and what it needs of
the kernel it imports by the kernel's names (`openfilm/kernel/…`, `openfilm/plugin-server`, `openfilm/browser`). OpenFilm's own
color transforms are files of the package by name, `openfilm/color/transforms/<name>.ctf` (`import.meta.resolve` in
Node, `?raw` in a page). Each is a package of the workspace that names `openfilm` as what it builds on, so the name
resolves in the repository as it does installed. The canvas's boards, what its nodes made, the
person's characters and templates, an example's board laid down and an agent's steps are its routes so
(`plugins/canvas/server.mjs`).
`pluginApi(id, { project })` calls them from the element (`id`: an own plugin's id, or the uid of one someone made;
`project`: the project they are for): `get(path)`, `post(path, body)`, `put(path, body)`, `patch(path, body)` and
`delete(path)` resolve with the route's JSON answer and reject with its error; `events(projectId, listener)` hears what the
server code tells the project's pages (its `studio.emit`), and returns the way to stop.

```js
const notes = pluginApi('notes');
const { text } = await notes.get(`projects/${encodeURIComponent(id)}/note`);
const stop = notes.events(id, (data) => console.log(data));
```

**What it tells the project's history.** The kernel keeps versions of the folder, takes an agent's turn back and
merges three ways, and knows no plugin's files: a plugin's `server.mjs` says what its files mean by exporting
`history` beside its routes (`studio/server/plugin-hooks.mjs` says each in full), read while the plugin is on:

| Field | What it says | OpenFilm's own |
|---|---|---|
| `kept(root)` | the files a version keeps for it beyond the kernel's own (the folder's files but media, and plugins' state in `.openfilm/`) | the film library: film.html and every file it uses, media too |
| `state` | its own state files in `.openfilm/`: put back with a version, to the trash when the version had none | the film library: settings, markers, subtitle style |
| `summary({ before, after, paths })` | what changed in its terms, and `changed`: whether that is worth a version on its own | the film library: scenes and sounds added, removed, edited |
| `lost(root, { held })` and `restorable` | a file it needs is gone though the version holds it, and what may be put back alone | the film library: film.html |
| `merge` | `{ [pattern]: (base, ours, theirs) => { text, clash } \| null }`: how a file it opens merges three ways (null: by its lines) | film.html by its clips; the canvas's boards by their nodes |

With no plugin on, the kernel still keeps the folder (its files but media), saves a version on any change and merges a
turn back by lines. Its state put back (an agent's turn undone, a version restored) is told to the workbench that shows
it, its `provide`'s `restored`, which reads it again.

Beside `history`, a `server.mjs` may export `made(root)`: what it noted of the files it had made (`[{ path, make, at,
prompt?, via?, model? }]`), so Studio can say how such a file came to be where it keeps no record of its own (the
canvas's nodes).

**Server code reaches as far.** What a plugin can do does not depend on who made it: every plugin's `server.mjs` runs
in the plugin host, answers the kernel's questions and has Studio's helpers, OpenFilm's own as anyone's that the person
lets run.

- *The kernel's names.* In its server code, in a Node it starts and in an action run apart, `openfilm`, `openfilm/…` and
  `@openfilm/<library>` are the OpenFilm running it: `import { library } from 'openfilm/plugin-server'` reads the film
  as Cut does. Bring none of it in `dependencies`.
- *Its hooks.* Its manifest says which questions it answers, under `extensions["dev.openfilm"].hooks`, and the kernel
  asks them of its server code's exports (`studio/server/program-hooks.mjs` says each in full):

  | Hook | Its export | It answers |
  |---|---|---|
  | `"merge": ["<pattern>", …]` | `history.merge: { [pattern]: (base, ours, theirs, path) => … }`, as an agent's turn is undone | `{ text, clash }`, or null to merge by lines; only for files of its `permissions.files.patterns` |
  | `"summary": ["<pattern>", …]` | `history.summary({ before, after, paths })`, for a version | what changed in its terms, `changed: true` if that is worth a version |
  | `"made": ["<pattern>", …]` | `made(root)`, only for a project holding a file the patterns name, where it keeps that record (the canvas's `.openfilm/canvas-made.json`) | `[{ path, make, at, prompt?, via?, model? }]`, the files it made |
  | `"notes": true` | `notes.for(root, agent)`, then `notes.said(id)` once told | `{ line, id }`: what the person did in it by hand, told to that agent with its next message |

  One not let run, not loaded or not answering in time is as if it said nothing: the kernel does as it does without.
- *Studio's helpers.* The `studio` its default export is given: `project(id)` and `projectOf(req)` (a project's folder),
  `inside` and `readable`, `emit(root, data)` to the project's pages, `translator(root)` and `transcriber()` (only for a
  plugin whose `permissions.spend` says it may), `open(file)` in the computer's own app, `projectCoverChanged(id)`,
  `prefs()`, `exampleFolder(id)`, `folderOf(project)`, `door(url)` (the address of a request to the service it brings
  through Studio's door, its key put in there; its `service` export is given `ctx.door` instead), `log`, `HttpError`,
  `json` and `readJson`. What Studio does for it is asked of Studio with the plugin's
  own token, so `folderOf` and `open` answer as promises; what Studio refuses throws with its `status`.
- *What it answers.* A request names its project: `pluginApi(name, { project })` does, a route under `projects/<id>/…`
  does by its address, or `?project=<id or folder>` (a command run in a folder names it so); one that names none is
  the person's (their characters, the same in every project). A plugin a project brings answers in that project
  alone. It is given the agent's conversation the request came from too (`x-openfilm-session`), never Studio's key or
  cookies.
- *What it writes.* A file of the project written with `writeAtomic` (`openfilm/plugin-server`) is told to Studio as it is
  put in place, as Studio's own writes are: the person's, or, for a request an agent's command made, that conversation's
  turn's. Taking that turn back then takes back the agent's change alone; a file written another way is taken for the
  agents running then.
- *One process for all.* Every plugin's code shares the plugin host (all but OpenFilm's libraries, its engine, which
  run in Studio's own): a plugin that holds it (a long loop, a big file read whole without letting go) holds every
  plugin's, never Studio's own work (the preview, an export, an agent's reads and writes). A watchdog names a plugin
  that holds it for more than five seconds, and the function it was in, in Studio's log and its problems. Heavy work
  goes in a process the plugin starts itself (`child_process`: `node` on its PATH is OpenFilm's, with its names), which
  stops with the host. An error it does not catch is said and kept, and the host goes on; the host stops with Studio,
  with every process a plugin started; a plugin updated starts the host anew, as an ES module cannot be unloaded.

### React

`openfilm/studio/react` is the same for an element drawn with React: `useProject(id)` (the project's `get()`, drawn again as it
changes), `useProvide(name, workbench)`, `useCommand(listener)`, `useTopBar(owner, tools)` and `useBlock(owner, id, projectId)`
(a block drawn while the component is there: its `slot`, to draw into with `createPortal`, and whether it is `shown`; name
the project, as each of a film's timelines is a page of its own kept in the window, whose blocks would else share one
place; `usePageInFront(projectId)` says whether that page is the one in front), and
`useT()`, the person's language: `t('plugin.<id>.<key>')` says a word of the plugin's own, brought with
`addPluginWords(id, files)` from `openfilm/studio` (its `i18n/<language>.json`, as a bundler's glob gives them; English
where a language lacks one), and outside React `lookup(path)`. OpenFilm's own plugins carry all their words so (Cut's,
the canvas's and the film library's `i18n/`): Studio's own words are its own, for its own controls. A file a plugin
follows (its server code's `watch`) is told to the project's pages as `{ type: 'followed', file, rev }` (`missing`
while it is not there): the film library's `filmOf(projectId)` reads, writes and follows film.html so.
Every place that makes media shows the same model tag and menu (`ModelTag`, `ModelMenu` in `openfilm/studio/ui`): the
model, and how it is paid (the person's OpenFilm credits, their own key, or free on this computer). The models are one
entry each whoever runs it (`modelsOf(state, verb)`, keyed `<maker>/<its id there>`), each with its ways, the person's
own key first; what a place makes with is `resolvePick(state, verb, pick)` (its own pick, else what the kind is made
with now, `madeWithOf`), and a pick is `{ via, model }` as `openfilm media get` names them (`pickOf(entry, way)`). What a run
would cost before it runs is `useMediaQuote(verb, args, pick)` (`openfilm/studio/react`), said in words by `quoteWords`.
The services the person has and their models are `useProviders()` (and `useLocalModels()`, the models on this computer),
the voices to speak with `useLibraryVoices()`, a keyboard action's keys as a hint says them `useKeyHint()`, a project's
video played as the page can `useVideoPlayback(file, sources)`, and the theme changed `useThemeChanges()`.

`openfilm/studio` also gives what a workbench that makes media needs: something made with the person's services
(`makeMedia(folder, verb, args, pick)`, as `openfilm media get` makes it), words written by their own agent (`agentWrite`,
`agentWriteStream`, with the desktop app's `writingModel` and what may be attached), a project's files (`ProjectFile`, its
kind `resourceKindOf`, a sound's waveform `loadWavePeaks`; `project(id).removeFile`, `fileFrom` another project,
`takeSaved`, and `clipTool`: a clip trimmed, its sound taken out, cropped, cut at its shots or joined), a file dragged
between Studio's panes or from the computer (`RESOURCE_DRAG_TYPE`, `readResourceDragData`, `setResourceDragData`,
`isComputerFileDrag`), the voices (`LibraryVoice`, `sampleUrl`, `languageOf`, `voiceLook`), whether Studio is in the
desktop app (`inApp`; `appHost`, the app's bridge as `lib/host` says it: its agents, its chat, its tabs, its folder
picker), and `ApiError`, what a refused request rejects with. The keys (`keyAction`, `currentKeymap`, `comboOf`,
`hintOf`, `shortcutHint`; a key press as the editor reads it, `KeyPress`, `letterOf`), a project's media read as the page can (`mediaFetch`, `mediaImage`, `retryImage`, a
waveform's columns, a meter's level), its files' facts said (`formatFileSize`, `formatClipDuration`, `proxyText`),
another project opened (`openProject`), a version put back (`historyMoved`), Saved (`savedSources`, `saveToEntry`) and a
folder picked (`pickFolder`) are there too; so are the frame the shell holds of the project and what a workbench tells
it (`Frame`, `Wiring`; `useFrame`, `usePublishWiring`, `useSteady` in `openfilm/studio/react`), its blocks
(`attachedBlocks`, `blockKey`, `BlockPlace`, `DockRect`, `BlockSizer`), and a dock pane's bar and a top bar button's look
(`PANE_*`, `TOP_BTN` in `openfilm/studio/ui`). The wiring still names the edit's library panes, which are to become the
film plugin's own. What making media with a model is asked is
`openfilm/make`: the kinds made (`MAKE_KINDS`), the shapes (`IMAGE_RATIOS`, `VIDEO_RATIOS`) and lengths (`MAKE_SECONDS`,
`lengthOf`, `lengthRange`), how a clip is made from what it is given (`VIDEO_MODES`, `modesFor`, `modeOf`), what a model
makes as its service says (`ModelSpec`), and a run's receipt (`receiptOf`); Node loads it by the same name (the
package's `./make`), so a workbench's code tested in Node imports it alike. `openfilm/color` is how a film's pictures
are graded (the adjustments, a clip's chain of transforms, CTF files, a chain compiled and baked into a LUT, a page's
grade), as Cut's adjustments use it, and a grading plugin's would; it loads by that name on the
page, in a worker and in Node alike.

What OpenFilm's library is (its items, their names, files and drags, what the person added: `LibraryItem`,
`itemByCid`, `nameOf`, `pageUrl`…; `useLibraryIndex`), what Studio tells a project's pages as it happens
(`projectEvents`) and whether the page is connected (`studioConnection`), and what a thing of Saved used here answers
(`SavedTaken`) are `openfilm/studio`'s too; the library drawer's parts a workbench fills or shows are there as well
(`LibraryActions`, a generation's slot; `useRecorder`, `useAssetPlaybackKey`; `MediaPreview`, `CategoryIcon`, `CcMark` in
`openfilm/studio/ui`). The film's own routes are `@openfilm/film/page`'s `filmApi` (the film read and changed by ops, a page
clip's file, a part of it kept as a film of its own, its markers, sound measured, its cover, a still from a clip, its
settings); its records (`Film`, `Clip`, `Op`, `ProjectSettings`…), the library's things on the timeline (`cutTrack`,
`isTextClip`, `withLibraryLook`…), its references (`filmReference`, `momentRef`, `regionRef`, `clipRef`…), its links and
its panes are there too.

The film's page side is the film library's own code (`plugins/film/src`), a library's page side as anyone's would be.
It takes of the editor only `openfilm/studio/base` (Studio's routes a plugin asks, `pluginApi`, and a project's,
`projectCalls`; `useT`, `Tooltip`, `chromiumBased`, `libraryUrl`) and what `openfilm/studio` gives any
plugin. The editor knows no film: what it shows of one is what the film library fills in its places.

### Places of the editor a plugin fills: `provideParts`

A plugin's page module (its package's `browser` module, `ui.js`) may export `activate({ plugin })`, which the page calls
as it opens while the plugin is on (a library's) or once its element is in the page (a workbench's). It fills the editor's places
with `provideParts(plugin, parts)` from `openfilm/studio` (each a component or what the place asks for); the editor draws
a place by its name alone (`usePart(name)`), so what fills it comes and goes with its plugin, and a place none fills is
left out. The film library fills them all:

| Place | What it takes |
|---|---|
| `history.preview` | a version of the project played in its history: a component of `{ projectId, commit }` (commit null: as it is now) |
| `settings` | the plugin's own settings, the window its button at the top bar's right opens: its groups (`SettingsGroup`, `SettingsItem`, `SettingsSwitch` from `openfilm/studio/ui`), above its keys; a library's, in the settings of each plugin that requires it (the film's playback and stats, in Cut's) |
| `drawer.captions`, `drawer.covers` | the library drawer's captions and covers panes |
| `library.textSample`, `library.lookFilter`, `library.onPicture` | a text look's sample, a look as a CSS filter, a transition or motion played on a picture |
| `project.create` | what a new project is made with beside its name (the subtitle look the last one had) |
| `community.film` | a project made a film of the Community: what of it would go (`read`), its render (`render`, stopped by its signal), a video made before as its render (`use`: an export of it, or a file picked), it shared (`share`); none, the Community offers no film |

A workbench says what it knows of its project on the project's card (its top bar's `about`: the picture's shape, a few
facts in the person's words), and the projects page offers to start a project on each workbench that shows one (its
manifest's `start` or `kept`), by its title and icon.

In Node (a plugin's tests), `openfilm/studio` gives the part of Studio's page interface that needs no page (a project's
media fetched one at a time, words, references, links), as `@openfilm/film/page`, `openfilm/make` and `openfilm/color` give
theirs; Studio's server is `openfilm/server`, its modules a test reaches are `openfilm/kernel/<module>` (WebVTT read and
written: `openfilm/kernel/webvtt`), and what tests share is `openfilm/testing/…` (`show-workbench`, `fake-community`) and
the film library's `@openfilm/film/testing` (a film served with Studio's stage in it, the browser it is drawn in). A
plugin's tests import other plugins by their packages, never their files: plugin-boundary.test.mjs holds every plugin
to it, its tests too. Those of them written in TypeScript (`openfilm/studio`, `@openfilm/film/page`, `openfilm/make`) are for a
workbench's tests in the repository: Node does not read TypeScript from an installed package, so code that ships and
Node runs (a plugin's `server.mjs`, its commands) imports `openfilm/plugin-server`, `openfilm/plugin-command` and
`openfilm/color`, and has the film from `library('film')`. What tests Studio with the plugins it comes with together
(the product, not one plugin) is the repository's `e2e/`, a package of the workspace that names them all; Studio's own
tests (packages/openfilm) know no plugin.

`openfilm/studio/ui` holds Studio's own controls for such an element (`Tooltip`, `Popover`, `Card`, `ContextMenu`,
`MenuSelect`, `ConfirmDialog`, `LargeDialog`, `ColorPicker`, the pane dividers, a service's `ProviderMark`, the
generation composer's look), so a workbench looks and behaves as the editor does; `@openfilm/film/page` the film's player
controls (`PlayerControlsBar`, `FullscreenButton`, `VolumeControl`, `Icon` with `PATH_PLAY` and `PATH_PAUSE`, `mediaButton`,
`SpeedFace`, `PLAYBACK_SPEEDS`), as Cut uses them.

OpenFilm's own workbenches are written the same way, each in its plugin's folder (`plugins/<id>/src/index.tsx`, built with
the editor's page: studio/ui/workbenches.ts) and importing Studio by these names only, as anyone's would: Cut and Canvas. Each is a package of the
workspace that names `openfilm` as what it builds on, so its code tested in Node imports Studio by the same names; their
TypeScript is checked by plugins/tsconfig.json, against Studio's sources (Studio's own check reads only its own). A test
holds them to it (scripts/plugin-boundary.test.mjs): what one needs of Studio that these do not give is added to them,
not reached for in the editor's insides, and Studio's code names no plugin, none of their files and none of their routes.

The import map also names `react`, `react/jsx-runtime`, `react-dom` and `react-dom/client`: Studio's own copy. An element that
imports them by those names draws with the same React as Studio. It may bundle its own React instead; it then uses
`openfilm/studio`, not the React layer.

Written in TypeScript and React with Tailwind's classes, a plugin's page is built into its one module by
`openfilm publish <folder> --build`, which then checks it: `src/index.tsx` into the `ui.js` its package.json's `browser`
names, what the page has already (React, Studio's modules, `@openfilm/film/page`, a workbench it adds to) named, its
icons (lucide-react) and words built in, the classes its sources use compiled as Studio compiles its own (its `dark:`
the app's theme) and put in the page as the module loads (`src/page-module.mjs`). Its tools are its own dev
dependencies: `vite`, `tailwindcss`, `@tailwindcss/vite` and `lucide-react`.

## Adding to Cut

Cut opens three plug-in points, so a plugin can add to the editor people cut in without being part of it (a grading
plugin's Color tab, a motion plugin's keyframes, a look's controls). Its manifest says so:

```json
{ "extends": ["cut"] }
```

While the plugin is on (one someone made: once the person lets it run) and Cut is in the page, Studio loads its module
(its package.json's `browser`) and calls the module's `activate({ plugin })` once, with the plugin's own id, or its uid
for one someone made (`alice/grade`: where it was got from says the owner, so the plugin does not name itself). There it
adds what it brings, named by that `plugin`; Cut draws it only while that plugin is on.

```js
import * as React from 'react';
import { cut } from 'openfilm/workbench/cut';

export function activate({ plugin }) {
  /* a tab of the inspector, while clips are in hand that it is for */
  cut.inspector.add({
    plugin, id: 'tint', title: { en: 'Tint', 'zh-CN': '色调' },
    when: (clips) => clips.every((c) => c.kind !== 'sound'),
    Section: ({ cut: now }) => React.createElement('button', {
      onClick: () => cut.edit(now.clips.map((c) => ({ clip: c.id, prop: 'style', value: 'filter: sepia(1)' }))),
    }, 'Sepia'),
  });
  /* rows under the track of the one clip in hand: their heads, and their bodies along the clip (x 0 its start) */
  cut.lanes.add({
    plugin, id: 'marks', height: 24,
    Head: () => React.createElement('span', null, 'Marks'),
    Body: ({ clip, pxPerMs }) => React.createElement('div', { style: { width: (clip.endMs - clip.startMs) * pxPerMs } }),
  });
}
```

What each is given (`cut`, a `CutState`) is the clips in hand (`id`, `kind` — `page`, `video`, `still` or `sound` —,
`src`, `startMs`, `endMs`), the film as it reads (`film`, read only) and the playhead (`timeMs`). `cut.edit(changes)`
changes clips' properties as Cut does (`{ clip, prop, value }`, the film's own properties: `style`, `motion`,
`volume`…): one step of Cut's undo and of the project's version history, refused on a locked track; it resolves to what
went wrong, said for the person, or null. `cut.seek(ms)` moves the playhead. Outside these components, `cut.state()`
and `cut.subscribe(listener)` read Cut, and `useCut()` follows it in React. A plugin changes the film only so, in the
film's own terms, so the film plays and renders the same once the plugin is off or gone.

An inspector section is a tab of its own, or, with `within: 'speech'`, rows at the end of what Cut's inspector does to a
clip's voice; Cut's own rows and controls (`ToggleRow`, `SliderField`, `Segmented`, `Fold`, `Note`, `Progress`) come from
`openfilm/workbench/cut`, so they look like the ones around them. `CutState.audio`
lists placed sounds, including a video's own audio, with source trims, playback direction, mute and lock state.
`cut.play(ms?)`, `cut.pause()` and `CutState.playing` control and follow the transport. To audition a mix, pass
an array of `volume`, `volumeKeys` and `voiceClean` changes to `cut.previewAudio(changes)`. Each call replaces the
previous preview. Clear it with `cut.previewAudio(null)` when the panel closes. Only `cut.edit` saves the changes.

The third is a view of Cut: a workbench whose manifest says `"view": "cut"` is drawn by Cut's element in an
arrangement of its own, its blocks Cut's (`cut:viewer`, `cut:timeline`, `cut:inspector`) and its own. It draws its own
blocks itself, where Studio lays them out (`useBlock(owner, id)` in `openfilm/studio/react`), reading Cut with
`useCut()`; its module's default export is Cut's element (`export { default } from 'openfilm/workbench/cut'`).

What one draws in Cut is kept apart: a component that throws draws a line saying so in its place, and Cut goes on.

### What is not public

Everything else in Studio's page is OpenFilm's own and may change with any version: its modules, its elements, its classes and
its styles. OpenFilm's Cut reaches a little more of the shell than this (how its blocks are sized where they are docked,
the library's actions on its timeline), through a module that is built into it and not named by the import map; of
Cut's own, only `cut` and `useCut` (`openfilm/workbench/cut`) are public.
