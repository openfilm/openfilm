/**
 * The editor's places a plugin's page module fills (`openfilm/studio`'s `parts`), as a code editor's contribution
 * points: each a named place the editor draws, filled with what the plugin on gives for it (a component, or what the
 * place asks for); none given, the place is left out. A library's page module fills them as it is activated (its
 * `activate({ plugin })`, called as the page opens while the library is on: the film library's fills a film's).
 *
 *   history.preview     a version of the project shown as it plays, in its history (`{ projectId, commit }`; commit
 *                       null: the project as it is now)
 *   settings            the plugin's own page of Settings (its groups: SettingsGroup, SettingsItem from
 *                       openfilm/studio/ui), drawn on the page of the plugin that gave it, or of each plugin that
 *                       requires the library that gave it (the film library's playback, on Cut's page)
 *   settings.developer  the same contribution in the plugin's Developer settings page
 *   drawer.captions     the library drawer's captions pane, filled with what the shown workbench gives it (the frame's
 *                       `captions`), and `drawer.covers`, its covers pane (the frame's `covers`)
 *   library.textSample  a text look's sample, as a Library item of the text kind shows it
 *   library.lookFilter  a look of the Library (its `grade`) as a CSS filter, for its picture
 *   library.onPicture   a transition or a motion of the Library played on a picture
 *   project.create      what a new project is made with beside its name (Studio's `created` hooks read it)
 *   film.takeOff        clips taken off a film that is not open here, by their ids (what was put on it a moment before)
 *   festival.screening  local projects with a film, and a private export uploaded by Studio for the signed-in
 *                       account. Only the resulting media reference goes back to the page.
 *   community.film      a project made a film of the Community (its kind `film`): what of it would go (`read`), the
 *                       project here a film was shared from (`bound`), its
 *                       render made (`render`, told how far, stopped by its signal), what is played of it cut ahead
 *                       (`prepare`), a moment of it drawn (`frame`: a frame picked for its cover), and it shared
 *                       (`share`), or a listed film's words changed with no project
 *                       (`edit`); the words of the parts it calls its own (`label`: its
 *                       edit, its other media; a plugin's part is called by the plugin's name);
 *                       none, the Community offers no film
 *
 * The editor draws a place by its name alone (`usePart`), so what fills it may come and go with its plugin.
 */
import React from 'react';

type SettingsPart = React.ComponentType & {
  /** Translation paths for the labels and descriptions this part adds to settings search. */
  searchPhrases?: readonly string[];
};

/** What each place takes. */
export interface Parts {
  'history.preview': React.ComponentType<{ projectId: string; commit: string | null }>;
  'settings': SettingsPart;
  'settings.developer': SettingsPart;
  'drawer.captions': React.ComponentType<{ actions: unknown; source: string }>;
  'drawer.covers': React.ComponentType<{ actions: unknown; category: 'cover' | 'coverPicture'; line: string }>;
  'library.textSample': React.ComponentType<{ vars?: Record<string, string>; lang: string; words?: string; /** a text motion's variables, played on the words while `playing` */ moving?: Record<string, string>; playing?: boolean; /** the picture they are read on, along its foot, as captions are */ on?: string }>;
  'library.lookFilter': (item: { id: string; grade?: unknown }) => string | undefined;
  'library.onPicture': React.ComponentType<{ item: unknown; picture?: string; playing: boolean; live?: boolean; blur?: number; onEnded?: () => void }>;
  'project.create': () => Record<string, unknown>;
  'film.takeOff': (projectId: string, clips: readonly string[]) => Promise<void>;
  'festival.screening': {
    list: (signal?: AbortSignal) => Promise<{ id: string; name: string; current: boolean }[]>;
    share: (projectId: string, owner: string, onProgress: (fraction: number) => void, signal: AbortSignal) => Promise<string>;
  };
  'community.film': {
    /** The film's own file, as `read` names it (`detail`) when a clip or caption of the film lacks its source: else a page of it does. */
    file?: string;
    read: (projectId: string) => Promise<import('../lib/community-share').FilmShareable>;
    /** Relink a missing clip or caption to the copy chosen inside this project. */
    repair?: (projectId: string, from: string, to: string) => Promise<void>;
    /** the project on this computer a film of the Community was shared from, of those the Projects list shows (`all`:
     *  one taken off it too); null: none here */
    bound?: (owner: string, name: string, all?: boolean) => Promise<{ id: string; name: string } | null>;
    /** Local export for this submission, 'listed' for a metadata edit, or null if unavailable. */
    preview?: (film: string, submission: string) => Promise<string | null>;
    /** its render made, told how far; `signal` aborted, the export stops and its end is waited for (rejecting with code
     *  `stopped`; the render it had is there again by then) */
    render: (projectId: string, onProgress: (progress: number) => void, signal?: AbortSignal) => Promise<void>;
    /** an export of it made before put in as its render (`export`, one `read` lists as `exported`); never a video picked */
    use?: (projectId: string, from: { export: string }) => Promise<void>;
    share: (projectId: string, request: import('../lib/community-share').FilmRequest) => Promise<{ job: string }>;
    /** a listed film changed in its words alone, with no project: its files, render and playback stay as listed */
    edit?: (request: import('../lib/community-share').FilmWordsRequest) => Promise<{ job: string }>;
    /** the film drawn at `ms`, `w` pixels wide, as an export draws it, with or without a render: a picture's address
     *  (a frame picked for its cover) */
    frame?: (projectId: string, ms: number, w: number) => string;
    /** whether the film it went out as is listed with these parts and every file of them as it is here: shared again,
     *  its words alone go, its video kept as listed */
    same?: (projectId: string, parts: string[]) => Promise<boolean>;
    label?: (part: string) => { title: string; note: string } | undefined;
  };
}
export type PartName = keyof Parts;

/** What each plugin filled, by place, in the order they were given. */
const given = new Map<PartName, { plugin: string; part: unknown }[]>();
const listeners = new Set<() => void>();
let version = 0;
const told = () => { version += 1; for (const fn of [...listeners]) fn(); };

/**
 * Fill the editor's places as the plugin `plugin`: what was given for a place before by the same plugin is replaced.
 * Returns the way to take them back.
 */
export function provideParts(plugin: string, parts: Partial<Parts>): () => void {
  for (const [name, part] of Object.entries(parts) as [PartName, unknown][]) {
    if (part == null) continue;
    given.set(name, [...(given.get(name) ?? []).filter((g) => g.plugin !== plugin), { plugin, part }]);
  }
  told();
  return () => {
    for (const name of Object.keys(parts) as PartName[]) given.set(name, (given.get(name) ?? []).filter((g) => g.plugin !== plugin));
    told();
  };
}

/** What fills a place now: the last plugin's that gave one; undefined, none. */
export function partNow<K extends PartName>(name: K): Parts[K] | undefined {
  return given.get(name)?.at(-1)?.part as Parts[K] | undefined;
}

/** What every plugin gave for a place, in the order they gave it (a place several fill at once: what a new project is made with). */
export function partsAll<K extends PartName>(name: K): Parts[K][] {
  return (given.get(name) ?? []).map((g) => g.part as Parts[K]);
}

/** Be told each time what fills the places changes; returns the way to stop. */
export function onParts(listener: () => void): () => void {
  listeners.add(listener);
  return () => { listeners.delete(listener); };
}

/** What one plugin gave for a place, or undefined. */
export function partOf<K extends PartName>(name: K, plugin: string): Parts[K] | undefined {
  return given.get(name)?.find((g) => g.plugin === plugin)?.part as Parts[K] | undefined;
}

/** What each plugin gave for a place, by plugin, drawn again when that changes. */
export function usePartsBy<K extends PartName>(name: K): ReadonlyMap<string, Parts[K]> {
  const at = React.useSyncExternalStore((fn) => { listeners.add(fn); return () => { listeners.delete(fn); }; }, () => version, () => version);
  return React.useMemo(() => new Map((given.get(name) ?? []).map((g) => [g.plugin, g.part as Parts[K]])), [name, at]);
}

/** What fills a place, drawn again when that changes. */
export function usePart<K extends PartName>(name: K): Parts[K] | undefined {
  React.useSyncExternalStore((fn) => { listeners.add(fn); return () => { listeners.delete(fn); }; }, () => version, () => version);
  return partNow(name);
}
