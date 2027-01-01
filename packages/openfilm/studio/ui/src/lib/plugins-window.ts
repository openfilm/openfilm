import * as React from 'react';

import { keepsakeScope, watchKeepsakeScope } from './keepsakes.ts';
import { studioHost } from './host';
import { requireAccount } from './sign-in-gate.ts';
import { COMMUNITY, communityPlace, packPlace, spotNamed } from './library-kinds';
import { sideHistory, type HomeSelection } from './side-history';

/** Community content and the personal lists that share its detail views. */
export type PluginsLine =
  /* the Library page's own, drawn by the Community's pane: its Tools (plugins, skills, connectors) and its saved packs */
  'tools' | 'packs' | 'examples' | 'publish' | 'sources' | `author:${string}`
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
export type CommunityToolKind = 'skills' | 'connectors';
export interface PluginsWindowState { open: boolean; fromHome?: HomeSelection | undefined; line: PluginsLine; page: string | null; query?: string; /** the place's sub-level (a kind of plugin, a category of skill) */ sub?: string | null }

export const FIRST_LINE: PluginsLine = 'examples';
const OLD: Record<string, PluginsLine> = {
  featured: FIRST_LINE, mine: 'me', added: 'me', favorites: 'me',
  'added:plugins': 'me', 'added:skills': 'me', 'added:assets': 'me',
};
let state: PluginsWindowState = { open: false, line: FIRST_LINE, page: null };
const listeners = new Set<() => void>();
// Public Home links can open lists and details. Account pages stay closed, including on history navigation.
export function publicPage({ line, page }: { line: string; page: string | null }): boolean {
  if (page && !page.startsWith(EXAMPLE_PAGE) && !page.startsWith(COLLECTION_PAGE)) return false;
  return line === 'examples' || line === 'tutorials' || line === 'creators' || line === 'benchmark'
    || line === 'activities' || line.startsWith('activity:') || line.startsWith('author:');
}
const set = (next: PluginsWindowState) => {
  if (next.open && !keepsakeScope() && !publicPage(next)) return;
  state = next;
  for (const l of listeners) l();
};
// Invalidate any open page on account switch as well as sign-out, including deep links restored from history.
watchKeepsakeScope(() => { if (state.open) set({ open: false, line: FIRST_LINE, page: null }); });

/**
 * Studio in a browser has no Community (it is the edit and the canvas alone): every way into it says what the desktop
 * app adds instead (shell/top-bar sets how, opening components/DesktopDialog).
 */
let desktopOffer: (() => void) | null = null;
export function setDesktopOffer(fn: (() => void) | null): void { desktopOffer = fn; }

/** External links to tools open the same community section as the library column. Without an account, each of these ways
 * into the Community asks for a sign-in first, and carries on once it is done. */
export function browseTools(page: CommunityToolKind, item?: string): void {
  if (!studioHost) { desktopOffer?.(); return; }
  if (!requireAccount('community', () => browseTools(page, item))) return;
  closePlugins();
  sideHistory.open({ page: 'library', place: page === 'skills' ? 'skill' : 'connector', at: communityPlace(item ?? '') });
}

export function browsePlugins(query = ''): void {
  if (!requireAccount('community', () => browsePlugins(query))) return;
  closePlugins();
  sideHistory.open({ page: 'library', place: 'plugin', at: COMMUNITY, ...(query ? { item: query } : {}) });
}

export function browseMaterials(category = 'media', item?: string | null): void {
  if (!requireAccount('community', () => browseMaterials(category, item))) return;
  const { kind } = spotNamed(`cat:${category}`);
  closePlugins();
  const at = kind === 'files' ? packPlace(item?.startsWith('pack:') ? item.slice(5) : '') : COMMUNITY;
  sideHistory.open({ page: 'library', place: kind, at, item: item ?? null });
}

/** Older links and history entries still use store names. Resolve them at the boundary.
 * A shared work can still be opened from an author or notification. */
export function openPlugins({ line, sub, page, query, fromHome }: {
  fromHome?: HomeSelection | undefined; line?: string; page?: string | null; query?: string; sub?: string | null;
} = {}): void {
  if (!studioHost) { desktopOffer?.(); return; }
  if (line === 'skills' || line === 'kind:skills' || line === 'favorites:skills' || line === 'discover') {
    return browseTools('skills', page ?? undefined);
  }
  if (line === 'kind:connectors' || (line === 'plugins' && sub === 'connectors')) {
    return browseTools('connectors', page?.replace(/^plugin:/, ''));
  }
  if (line === 'plugins' || line === 'kind:plugins' || line === 'favorites:plugins' || line === 'kind:workbenches') {
    if (!page) return browsePlugins(query);
    line = FIRST_LINE;
  }
  if (line === 'assets' || line === 'favorites:assets' || line?.startsWith('kind:')) {
    if (!page || line === 'kind:media' || page.startsWith('asset:')) {
      return browseMaterials(line.startsWith('kind:') ? line.slice(5) : 'media', page);
    }
    line = FIRST_LINE;
  }
  const target = line ? OLD[line] ?? line as PluginsLine : page ? state.line : FIRST_LINE;
  const next: PluginsWindowState = { open: true, fromHome, line: target, page: page ?? null, ...(query ? { query } : {}), sub: sub ?? null };
  if (!publicPage(next) && !requireAccount('community', () => set(next))) return;
  set(next);
}
export function closePlugins(): void { set({ open: false, line: FIRST_LINE, page: null }); }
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
export function showPluginsLine(line: PluginsLine | string, sub: string | null = null): void {
  openPlugins({ line, sub });
}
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
