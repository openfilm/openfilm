# @openfilm/shared

## 1.0.0

## 0.6.4

## 0.6.3

## 0.6.2

## 0.6.1

### Patch Changes

- Open project file links from chat in a new Browser tab, including absolute paths in older replies. Time ranges, picture regions and named objects still open in Studio. Right-click to reveal a file or copy its path.

## 0.6.0

### Patch Changes

- [#810](https://github.com/openfilm/openfilm/pull/810) [`efd83db`](https://github.com/openfilm/openfilm/commit/efd83dbb9e1dce774759484364a9f5b7d97d514b) Thanks [@Dsk-Milk](https://github.com/Dsk-Milk)! - Desktop question cards show option titles and keep “Other” on the same card. Close a card and choose Resume question to finish the same form with your answers intact.

- [#817](https://github.com/openfilm/openfilm/pull/817) [`d02f7e2`](https://github.com/openfilm/openfilm/commit/d02f7e22da44f03503f0cec69474ef576a0acd94) Thanks [@xfurqan0](https://github.com/xfurqan0)! - A table in a chat reply keeps an escaped pipe (`\|`) inside its cell, instead of splitting the row there and shifting the columns after it.

- [#834](https://github.com/openfilm/openfilm/pull/834) [`1ac70c4`](https://github.com/openfilm/openfilm/commit/1ac70c4d87a82e30c6fd13c58a2002d0aeb60492) Thanks [@tanmaythanvi](https://github.com/tanmaythanvi)! - Bold and italic text in a chat reply shows the code and links inside it as code and links you can open, instead of as raw Markdown. A link's name no longer shows the backticks or asterisks around it.

- [#823](https://github.com/openfilm/openfilm/pull/823) [`93a5ca9`](https://github.com/openfilm/openfilm/commit/93a5ca91f18fbc57a1c6ea9d5d6cd396352b8dad) Thanks [@xfurqan0](https://github.com/xfurqan0)! - A code block in a chat reply that opens with four or more backticks keeps the ``` lines inside it, instead of ending at the first one.

- [#795](https://github.com/openfilm/openfilm/pull/795) [`6e44f63`](https://github.com/openfilm/openfilm/commit/6e44f634f4bd64bd54e557d0f7dfeb00e9e2d3b0) Thanks [@lvhaojie456](https://github.com/lvhaojie456)! - Chat Markdown tables keep empty top-left headers and rows starting with empty, `-`, or `:` cells instead of dropping them as table separators.

## 0.5.8

## 0.5.7

## 0.5.6

## 0.5.5

## 0.5.4

## 0.5.3

## 0.5.2

## 0.5.1

## 0.5.0

### Minor Changes

- [#547](https://github.com/openfilm/openfilm/pull/547) [`a1e7c0c`](https://github.com/openfilm/openfilm/commit/a1e7c0ca01e63516625971a135ad985dc9487076) Thanks [@riverisbuilding](https://github.com/riverisbuilding)! - What a plugin's workbench points at goes into the chat as fully as a clip of the film does. A reference is one shape for every plugin's things: its link, its pill's words, mark, colour and picture, its card, and the line the agent is told of it; `chat.refer`, `chat.select`, `chat.hover` and `chat.ask` take them, and a workbench describes links to its files for the agent's replies, lights the thing whose pill is under the pointer, marks those in the message being written, says where a picture is taken from, and finishes a reference as its message is sent (`provide`: `describe`, `hover`, `draft`, `reveal`, `frame`, `complete`). The chat itself knows no kind of thing any more: OpenFilm's own (a clip, a layer, a region of the picture, a moment, a range, a track, a subtitle line, a canvas node, a file, a voice, an example film) are references made by the edit, the canvas and the library the same way, with the same pills, cards and words for the agent, and a box now says the stage it is measured in on its own line. A link the agent writes to a canvas node or to any plugin's file is a pill too, described by the workbench that shows it. The plugin guide's References section says how.

## 0.4.1

## 0.4.0

## 0.3.2

### Patch Changes

- 6f3aafe: Desktop: an MCP server named with underscores still names its tools in the chat

## 0.3.1

### Patch Changes

- [#390](https://github.com/openfilm/openfilm/pull/390) Thanks [@yunloong-Y](https://github.com/yunloong-Y)! - Desktop: a link written with backslashes does not leave the site

- [#391](https://github.com/openfilm/openfilm/pull/391) Thanks [@yunloong-Y](https://github.com/yunloong-Y)! - Desktop: a clipped transcript line does not lose half a character

## 0.3.0

## 0.2.7

## 0.2.6

## 0.2.5

## 0.2.4

## 0.2.3

## 0.2.2

## 0.2.1

## 0.2.0

## 0.1.7

## 0.1.6

## 0.1.5

## 0.1.4
