/**
 * Cut's plug-in points: what other plugins add to Cut, from their page module. A plugin whose manifest says
 * `"extends": ["cut"]` has its module (its package.json's `browser`) loaded by Studio while it is on and Cut is in the
 * page, and its `activate({ plugin })` called once, with its own id (or the uid of one someone made, `alice/grade`,
 * which depends on where it was got from); there it imports `cut` from `openfilm/workbench/cut` and adds what it
 * brings, named by that `plugin`:
 *
 * - `cut.inspector.add({ plugin, id, title, when, Section })`: a tab of the inspector while clips are in hand (a
 *   grading plugin's Color);
 * - `cut.lanes.add({ plugin, id, height, when, Head, Body })`: rows under the track of the one clip in hand, their
 *   heads under the track's head and their bodies along the clip (a motion plugin's keyframes);
 * - a view of Cut (its manifest's `view: "cut"`) lays out blocks of its own beside Cut's (`cut:viewer`,
 *   `cut:timeline`…), and draws them itself where Studio lays them out (`openfilm/studio/react` useBlock), reading
 *   Cut with `useCut()`.
 *
 * What each is given is the same (`CutState`): the clips in hand, the film as it reads (read only), the playhead; and
 * `cut.edit(…)` changes clips as Cut does, one step of its undo (named for the clips changed) and of the project's
 * version history, as the person's own changes are. A plugin changes the film only so, in the film's own terms (a clip's style, its keyframes), so the
 * film plays and renders the same once the plugin is off or gone.
 *
 * Each thing added names its plugin (its id, or the uid of one someone made), and Cut draws it only while that plugin
 * is on; adding one with the same plugin and id again replaces it. `add` returns the way to take it away.
 */
import * as React from 'react';
import type { FilmValue } from 'openfilm/studio';

/** A clip in hand, as a plugin sees it. */
export interface CutClip {
  id: string;
  /** What it is, in the film's own words: `page` (a web page, words made with the library's text among them), `video`, `still` or `sound`. */
  kind: 'page' | 'video' | 'still' | 'sound';
  /** Its file, by its path in the project (or its address). */
  src: string;
  /** Where it is on the timeline, ms. */
  startMs: number;
  endMs: number;
}

/** What Cut has now, for a plugin to read. The same object until something in it changes. */
export interface CutState {
  projectId: string;
  /** The clips in hand, in the timeline's order. */
  clips: readonly CutClip[];
  /** The film as it reads now (film.html's value), read only; null while it does not read. */
  film: FilmValue | null;
  /** The playhead, ms. */
  timeMs: number;
}

/** A clip's property changed: the film's own (`style`, `motion`, `volume`…), or taken away (`null`). */
export interface CutChange { clip: string; prop: string; value: unknown }

/** Words for people: one string, or by language (`en`, `zh-CN`…), as a plugin's manifest says them. */
export type CutWords = string | Readonly<Record<string, string>>;

interface Added { plugin: string; id: string }

/** A tab of the inspector a plugin adds: shown while clips are in hand that it is for (`when`). */
export interface InspectorSection extends Added {
  title: CutWords;
  /** Whether it is for the clips in hand (without: any). */
  when?: (clips: readonly CutClip[]) => boolean;
  Section: React.ComponentType<{ cut: CutState }>;
}

/** Rows a plugin adds under the track of the one clip in hand. */
export interface ClipLane extends Added {
  /** Its rows' height in all, px (8–400). */
  height: number;
  /** Whether it is for this clip (without: any). */
  when?: (clip: CutClip) => boolean;
  /** Under the track's head: the rows' names. */
  Head: React.ComponentType<{ cut: CutState; clip: CutClip }>;
  /** Along the clip: x 0 is the clip's start, `pxPerMs` the timeline's scale now. */
  Body: React.ComponentType<{ cut: CutState; clip: CutClip; pxPerMs: number }>;
}

/** Several told of a change, each until it stops listening. */
function listeners() {
  const set = new Set<() => void>();
  return {
    add: (listener: () => void) => { set.add(listener); return () => { set.delete(listener); }; },
    tell: () => { for (const listener of [...set]) listener(); },
  };
}

const NAME = /^(?:[a-z0-9][a-z0-9-]{0,63}\/)?[a-z0-9][a-z0-9-]{0,63}$/;

/** What plugins added to one plug-in point, in the order they were added. */
export interface Registry<T extends Added> {
  add(item: T): () => void;
  list(): readonly T[];
  subscribe(listener: () => void): () => void;
}

function registry<T extends Added>(check: (item: T) => string | null): Registry<T> {
  let items: readonly T[] = [];
  const heard = listeners();
  return {
    add(item) {
      const wrong = !item || typeof item !== 'object' ? 'not an object'
        : !NAME.test(String(item.plugin)) ? `plugin "${String(item.plugin)}" is no plugin's id or uid`
        : !NAME.test(String(item.id)) || String(item.id).includes('/') ? `id "${String(item.id)}" is no name (a-z, 0-9, -)` : check(item);
      if (wrong) throw new Error(`Cut: what was added is not taken: ${wrong}.`);
      items = [...items.filter((x) => !(x.plugin === item.plugin && x.id === item.id)), item];
      heard.tell();
      return () => {
        if (!items.includes(item)) return;
        items = items.filter((x) => x !== item);
        heard.tell();
      };
    },
    list: () => items,
    subscribe: heard.add,
  };
}

const component = (v: unknown) => typeof v === 'function' || (typeof v === 'object' && v !== null && '$$typeof' in v);

let current: CutState | null = null;
const changed = listeners();
let editing: ((changes: readonly CutChange[]) => Promise<string | null>) | null = null;
let seeking: ((ms: number) => void) | null = null;

/** Cut, as other plugins reach it (`import { cut } from 'openfilm/workbench/cut'`). */
export const cut = {
  /** This interface's version: a change that would break what a plugin does with it comes with another. */
  version: 1 as const,
  /** What Cut has now; null while no project is open in it. */
  state: (): CutState | null => current,
  /** Told when what Cut has changes (`state()`); returns the way to stop. */
  subscribe: (listener: () => void): (() => void) => changed.add(listener),
  /**
   * Change clips' properties, as Cut does: one step of its undo, in the project's version history; a clip on a locked
   * track, or one not in the film, is refused. Resolves to what went wrong, said for the person, or null.
   */
  edit: (changes: readonly CutChange[]): Promise<string | null> => (editing ? editing(changes) : Promise.resolve('Cut is not open.')),
  /** Move the playhead, ms. */
  seek: (ms: number): void => { seeking?.(ms); },
  inspector: registry<InspectorSection>((s) => (!component(s.Section) ? 'its Section is no component' : !s.title ? 'it has no title' : null)),
  lanes: registry<ClipLane>((l) => (!component(l.Head) || !component(l.Body) ? 'its Head or Body is no component'
    : !(Number.isFinite(l.height) && l.height >= 8 && l.height <= 400) ? 'its height is not 8–400 px' : null)),
};

/** What Cut has now, followed (React). */
export function useCut(): CutState | null {
  return React.useSyncExternalStore(cut.subscribe, cut.state, cut.state);
}

/** What plugins on added to a plug-in point, followed (React): `on`, the ids and uids of the plugins on. */
export function useAdded<T extends Added>(point: Registry<T>, on: readonly string[]): readonly T[] {
  const all = React.useSyncExternalStore(point.subscribe, point.list, point.list);
  return React.useMemo(() => all.filter((x) => on.includes(x.plugin)), [all, on]);
}

/** Cut's own: what it has now, told to the plugins that read it; and how it edits and seeks for them. */
export function publishCut(state: CutState | null, does: { edit: (changes: readonly CutChange[]) => Promise<string | null>; seek: (ms: number) => void } | null): void {
  editing = does?.edit ?? null;
  seeking = does?.seek ?? null;
  const same = state && current && state.projectId === current.projectId && state.film === current.film && state.timeMs === current.timeMs
    && state.clips.length === current.clips.length && state.clips.every((c, i) => {
      const was = current!.clips[i]!;
      return c.id === was.id && c.kind === was.kind && c.src === was.src && c.startMs === was.startMs && c.endMs === was.endMs;
    });
  if (same || state === current) return;
  current = state;
  changed.tell();
}

/** Words for people in the language shown: its own, else English, else the first said. */
export const wordsIn = (words: CutWords, lang: string): string => (typeof words === 'string' ? words
  : words[lang] ?? words[lang.split('-')[0]!] ?? words.en ?? Object.values(words)[0] ?? '');
