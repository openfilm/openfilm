// The film library's page module: Studio loads it as the page opens while the library is on (a plugin on requires
// it) and calls its `activate`, which fills the editor's places of a film (studio/parts: a version played in the
// history, the player's settings, the drawer's captions and covers, the links the film's commands stand for). The
// module is the page's `@openfilm/film/page` (studio/ui/workbenches.ts), the film library's page side (src/).
export { activate } from '@openfilm/film/page';
