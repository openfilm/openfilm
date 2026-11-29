---
"openfilm": minor
---

Studio knows no plugin of its own any more: what it showed of the film is what the film library fills in the editor's places (a version played in the history, the player's settings, the drawer's captions and covers panes, a text look's sample, a look's picture, a transition played on a picture, the subtitle look a new project starts with, publishing a project as a film to the Community), and the edit's and the canvas's things in the chat are references their plugins make, as anyone's are. A plugin's page module fills them with `provideParts` from `openfilm/studio` as it is activated; one none fills is left out.

The folder Studio keeps in a project is `.openfilm/` (it was `.film/`): a project's id, history, conversations, caches and what plugins keep there. A film shared to the Community before keeps its files in `.film/`, and is put where Studio reads them as it is fetched.

For a plugin's author: the film library's page side is `@openfilm/film/page` (its package's `./page`, as npm names a part of a package; it was `openfilm/film`), what a library's page side is named by for any library. OpenFilm's own plugins carry their words (`i18n/`, `addPluginWords`), as anyone's do. A plugin says in its manifest which of its files in `.openfilm/` go with a shared project (`shares`). The project's pages hear of a file a plugin follows as `{ type: 'followed', file, rev }` (`missing` while it is gone); the version history says what a plugin needs that is gone as `lost`. A workbench's chat handlers are told of the things of the files it shows too, `draft` with each one's number in the message, and `reveal` may show a thing that has a link. The film's protocol (SPEC.md) is the film library's: plugins/film/SPEC.md.
