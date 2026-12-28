/**
 * The Community window (components/PluginsWindow): whether it is open, on which place, and the page shown in it (a
 * skill's, by its uid or the name agents know it by, `plugin:<id>` one of OpenFilm's own, `asset:<id>` one of the
 * library's things, `pack:<id>` a pack), for whoever opens it: the workbench switch's menu, the app's chat (its
 * button, a skill named in a message), the library drawer, a link.
 */
import * as React from 'react';

import type { FeatureKind } from '../components/feature-kinds';
import { studioHost } from './host';
import { isKind, type LibraryKind } from './library-kinds';
import { sideHistory, type HomeSelection } from './side-history';

/**
 * A place in the window: films (`examples`: whole projects, made to start from); the stores, of plugins, of skills,
 * of things for the library (`assets`, or one kind of them, `kind:<kind>`); Publish; the stores' sources; an author.
 */
export type PluginsLine =
  /* the Library page's own, drawn by the Community's pane: its Tools (plugins, skills, connectors) and its saved packs */
  'tools' | 'packs' | 'plugins' | 'skills' | 'assets' | 'examples' | `kind:${FeatureKind}` | 'publish' | 'sources' | `author:${string}`
  /* the person's own profile (made there when they have none); their creator studio (its dashboard, comments and
     followers by `sub`; its works are 'publish') */
  | 'me' | 'studio'
  /* an article being written (library/ArticleWritePage: Publish ▾ Article; `write:<owner>/<name>`, a listed one's next
     version); a film being published, by its project (library/FilmPublishPage) */
  | 'write' | `write:${string}` | `film-publish:${string}` | `code-publish:${string}`
  /* the desktop page's own places: OpenFilm's guides, the model leaderboard, the makers (library/CommunityHome) */
  | 'tutorials' | 'benchmark' | 'creators'
  /* what one takes part in (lib/activities): all of it (library/ActivitiesPage), each on its page (library/ActivityPage) */
  | 'activities' | `activity:${string}`;
export interface PluginsWindowState { open: boolean; fromHome?: HomeSelection | undefined; line: PluginsLine; page: string | null; query?: string; /** the place's sub-level (a kind of plugin, a category of skill) */ sub?: string | null }

/** The Community's kinds of plugins. The services and the models on this computer are Settings' (Settings › Services). */
export const PLUGIN_CATEGORIES = [
  { key: 'editors', title: 'assetDrawer.shelfEditors' },
  { key: 'connectors', title: 'assetDrawer.shelfConnectors' },
] as const;

/**
 * A store: what is got there is worked with, and is used in the Library's own places (its skills, its plugins and
 * services, its things). So it is come to from there, and its pages stand under it, not under the Community.
 */
export const isStore = (line: PluginsLine): boolean => line === 'skills' || line === 'plugins' || line === 'assets' || line.startsWith('kind:');
/** Where in the Library what a store has is used (lib/library-kinds). */
export function placeOfStore(line: PluginsLine, sub: string | null | undefined): LibraryKind {
  if (line === 'skills') return 'skill';
  if (line === 'plugins') return sub === 'connectors' ? 'connector' : 'plugin';
  const kind = line.slice('kind:'.length);
  return isKind(kind) ? kind : 'template';
}

/** Unqualified community links and older bookmarks open the film catalog. */
export const FIRST_LINE: PluginsLine = 'examples';
/**
 * A place by a name it had before (a link kept from then): workbenches and connectors are plugins; the starred and the
 * bookmarked are gone, what one liked being on one's own page.
 */
const OLD: Record<string, PluginsLine> = {
  featured: FIRST_LINE, discover: 'plugins', 'kind:plugins': 'plugins', 'kind:skills': 'skills', 'kind:workbenches': 'plugins', 'kind:connectors': 'plugins', mine: 'me', added: 'me', favorites: 'me',
  'added:plugins': 'plugins', 'added:skills': 'skills', 'added:assets': 'assets', 'favorites:plugins': 'plugins', 'favorites:skills': 'skills', 'favorites:assets': 'assets',
};
const named = (line: string): PluginsLine => OLD[line] ?? line as PluginsLine;

let state: PluginsWindowState = { open: false, line: FIRST_LINE, page: null };
const listeners = new Set<() => void>();
const set = (next: PluginsWindowState) => { state = next; for (const l of listeners) l(); };

/**
 * Studio in a browser has no Community (it is the edit and the canvas alone): every way into it says what the desktop
 * app adds instead (shell/top-bar sets how, opening components/DesktopDialog).
 */
let desktopOffer: (() => void) | null = null;
export function setDesktopOffer(fn: (() => void) | null): void { desktopOffer = fn; }

/** Open the window: on a list, and on a page in it (none: the list); `query`: what its search starts with. */
export function openPlugins(how: { fromHome?: HomeSelection | undefined; line?: PluginsLine | string; page?: string | null; query?: string; sub?: string | null } = {}): void {
  if (!studioHost) { desktopOffer?.(); return; }
  set({ open: true, fromHome: how.fromHome, line: how.line ? named(how.line) : how.page ? state.line : FIRST_LINE, page: how.page ?? null, ...(how.query ? { query: how.query } : {}), sub: how.sub ?? null });
}
export function closePlugins(): void { set({ ...state, open: false, page: null }); }
/**
 * The person's own skills (theirs, the projects', those waiting to be allowed), for the chat's Manage skills and the
 * notice of a project's skills waiting: the Library's 插件和技能 › 技能 in the desktop app's window (studioHost
 * .conversations: shell/top-bar draws it); else this window on the same list (in a browser, what the desktop app adds
 * instead). Not the Community's skills, what there is to add.
 */
export function openYourSkills(): void {
  if (studioHost?.conversations) sideHistory.open({ page: 'library', place: 'tools:skills', at: '' });
  else openPlugins({ line: 'tools', sub: 'skills' });
}
export function showPluginsLine(line: PluginsLine | string, sub: string | null = null): void { set({ ...state, fromHome: undefined, line: named(line), page: null, sub }); }
export function showPluginsPage(page: string | null): void { set({ ...state, page }); }

/** The page of an example film in the Community: `example:` and its id. */
export const EXAMPLE_PAGE = 'example:';
/**
 * An example opened (a film on a shelf, a notification, the agent's chat): its page is the Community's, among its
 * example films (library/ExamplePage), where it is watched, copied into a new project, or pointed at.
 */
export function openExample(id: string): void { openPlugins({ line: 'examples', page: `${EXAMPLE_PAGE}${id}` }); }

/** The page of a maker's collection of films: `collection:` and its id (library/FilmCollections CollectionPage). */
export const COLLECTION_PAGE = 'collection:';
/** A collection opened (its card, its name beside a film it holds): its page, among the films. */
export function openCollection(id: string): void { openPlugins({ line: 'examples', page: `${COLLECTION_PAGE}${id}` }); }

/**
 * A film's notes (作品说明, the Community's document naming it) opened on their own: read in the Tutorials place
 * (library/CommunityHome TutorialsPage), by their maker and name as the place's sub-level; the place lists none.
 */
export function openTutorial(owner: string, name: string): void { openPlugins({ line: 'tutorials', sub: `${owner}/${name}` }); }

export function usePluginsWindow(): PluginsWindowState {
  return React.useSyncExternalStore((l) => { listeners.add(l); return () => { listeners.delete(l); }; }, () => state);
}
