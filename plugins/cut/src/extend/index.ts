/**
 * Cut's plug-in points: what other plugins add to Cut, from their page module. A plugin whose manifest says
 * `"extends": ["cut"]` has its module (its package.json's `browser`) loaded by Studio while it is on and Cut is in the
 * page, and its `activate({ plugin })` called once, with its own id (or the uid of one someone made, `alice/grade`,
 * which depends on where it was got from); there it imports `cut` from `openfilm/workbench/cut` and adds what it
 * brings, named by that `plugin`:
 *
 * - `cut.inspector.add({ plugin, id, title, when, Section })`: a tab of the inspector while clips are in hand (a
 *   grading plugin's Color), or with `within: 'speech'`, rows of the section of Cut's own they belong to;
 * - `cut.lanes.add({ plugin, id, height, when, Head, Body })`: rows under the track of the one clip in hand, their
 *   heads under the track's head and their bodies along the clip (a motion plugin's keyframes);
 * - a view of Cut (its manifest's `view: "cut"`) lays out blocks of its own beside Cut's (`cut:viewer`,
 *   `cut:timeline`…), and draws them itself where Studio lays them out (`openfilm/studio/react` useBlock), reading
 *   Cut with `useCut()`.
 *
 * What each is given is the same (`CutState`): the clips in hand, the film as it reads (read only), the playhead; and
 * `cut.edit(…)` changes clips as Cut does, one step of its undo (named for the clips changed) and of the project's
 * version history, as the person's own changes are, with the files beside film.html the change writes (a grade's
 * `.ctf`) in the same step; `cut.preview(…)` shows a clip's colour as such a change would, before it is written. A
 * plugin changes the film only so, in the film's own terms (a clip's style, its keyframes, the files its style names),
 * so the film plays and renders the same once the plugin is off or gone.
 *
 * Each thing added names its plugin (its id, or the uid of one someone made), and Cut draws it only while that plugin
 * is on; adding one with the same plugin and id again replaces it. `add` returns the way to take it away.
 */
import * as React from 'react';
import { isName, isUid } from 'openfilm/studio';
import type { FilmValue } from '@openfilm/film/page';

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

/** A sound on the timeline, including a video's own. Muted clips stay in the list so the user can see why they are silent. */
export interface CutAudioClip extends CutClip {
  kind: 'video' | 'sound';
  title: string;
  role: 'voice' | 'music' | 'sfx' | 'footage';
  /** Lower edge of the source range in milliseconds, source seconds per film second and direction. */
  inMs: number;
  speed: number;
  reverse: boolean;
  /** From 1, as film.html counts sounds in a file. */
  stream: number;
  /** Linear gain before the clip's volume keys and fades. */
  volume: number;
  muted: boolean;
  locked: boolean;
}

/** What Cut has now, for a plugin to read. The same object until something in it changes. */
export interface CutState {
  projectId: string;
  /** The clips in hand, in the timeline's order. */
  clips: readonly CutClip[];
  /** All placed audio and video sounds in this timeline, independent of the selection. */
  audio: readonly CutAudioClip[];
  /** The film as it reads now (film.html's value), read only; null while it does not read. */
  film: FilmValue | null;
  /** The playhead, ms. */
  timeMs: number;
  playing: boolean;
  /** The film's frame rate: a keyframe moved or set lands on its frames. */
  fps: number;
}

/** A clip's property changed: the film's own (`style`, `motion`, `volume`…), or taken away (`null`). */
export interface CutChange { clip: string; prop: string; value: unknown }

/** A text file beside film.html a change writes whole (a grade's `looks/shot-a.ctf`): its path from there, its text. */
export interface CutFile { path: string; text: string }

/** What a change shows of a clip before it is written: its style, the files that style names read as `files` say. */
export interface CutDraft { style: string; files?: readonly CutFile[] }

/**
 * Why `files` cannot be written with a change, or null: each a text of a path inside the film's folder (no `..`, no
 * hidden file or folder, no address), each path once.
 */
export function filesWrong(files: readonly CutFile[] | undefined): string | null {
  if (files === undefined) return null;
  if (!Array.isArray(files)) return 'its files are not a list';
  const seen = new Set<string>();
  for (const f of files) {
    const path = f && typeof f === 'object' ? f.path : undefined;
    if (typeof path !== 'string' || !path || path.length > 300 || /^[\\/]|^[a-z][a-z0-9+.-]*:|\\/.test(path)
      || path.split('/').some((part) => !part || part === '..' || part.startsWith('.'))) return `"${String(path)}" is no path inside the film's folder`;
    if (typeof f.text !== 'string') return `${path} has no text`;
    if (seen.has(path)) return `${path} is written twice`;
    seen.add(path);
  }
  return null;
}

/** Words for people: one string, or by language (`en`, `zh-CN`…), as a plugin's manifest says them. */
export type CutWords = string | Readonly<Record<string, string>>;

interface Added { plugin: string; id: string }

/** What a plugin adds to the inspector, a tab unless it says where else: shown while clips are in hand that it is for (`when`). */
export interface InspectorSection extends Added {
  title: CutWords;
  /** Rows at the end of a section of Cut's own rather than a tab: `speech`, what is done to a voice (Sound). */
  within?: 'speech';
  /** Whether it is for the clips in hand (without: any). */
  when?: (clips: readonly CutClip[]) => boolean;
  Section: React.ComponentType<{ cut: CutState }>;
}

/** Whether it is for what is in hand: nothing is, for none. */
export function showSection(section: InspectorSection, clips: readonly CutClip[]): boolean {
  if (!clips.length) return false;
  try { return section.when ? section.when(clips) : true; } catch { return false; }
}

/** Rows a plugin adds under the track of the one clip in hand. */
export interface ClipLane extends Added {
  /** Its rows' height in all, px (8–400): one number, or worked out for the clip in hand (as many rows as it has). */
  height: number | ((clip: CutClip, cut: CutState) => number);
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
        : !isName(item.plugin) && !isUid(item.plugin) ? `plugin "${String(item.plugin)}" is no plugin's id or uid`
        : !isName(item.id) ? `id "${String(item.id)}" is no name (lowercase letters and digits, words joined by single hyphens)` : check(item);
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
let editing: ((changes: readonly CutChange[], files?: readonly CutFile[]) => Promise<string | null>) | null = null;
let previewingAudio: ((changes: readonly CutChange[] | null) => void) | null = null;
let playing: ((ms?: number) => void) | null = null;
let pausing: (() => void) | null = null;
let seeking: ((ms: number) => void) | null = null;
let previewing: ((clip: string, draft: CutDraft | null) => void) | null = null;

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
   * track, or one not in the film, is refused. `files`: text files beside film.html written in the same step (the undo
   * puts back what each was, and takes away one there was none of); one someone changed since Cut read it is refused,
   * and nothing is written. Resolves to what went wrong, said for the person, or null.
   */
  edit: (changes: readonly CutChange[], files?: readonly CutFile[]): Promise<string | null> => {
    const wrong = filesWrong(files);
    if (wrong) return Promise.resolve(`Cut: ${wrong}.`);
    return editing ? editing(changes, files?.length ? files : undefined) : Promise.resolve('Cut is not open.');
  },
  /**
   * Show clip `clip`'s colour on the picture as `draft` would grade it (its style's `--of-lut`, the files it names read
   * as `draft.files` say, the rest as they are), nothing written: a slider being dragged. Null: as written again. A
   * change written by `edit` is shown once it is drawn, the draft kept until then.
   */
  preview: (clip: string, draft: CutDraft | null): void => {
    if (typeof clip !== 'string' || (draft !== null && (typeof draft?.style !== 'string' || filesWrong(draft.files)))) return;
    previewing?.(clip, draft);
  },
  /** Audition a set of clip volume, volumeKeys and voiceClean changes. Replaces the previous draft. Null restores the film. */
  previewAudio: (changes: readonly CutChange[] | null): void => {
    if (changes === null || Array.isArray(changes)) previewingAudio?.(changes);
  },
  /** Play the current timeline from the playhead or a specified film millisecond. */
  play: (ms?: number): void => { if (ms === undefined || Number.isFinite(ms)) playing?.(ms); },
  pause: (): void => { pausing?.(); },
  /** Move the playhead, ms. */
  seek: (ms: number): void => { seeking?.(ms); },
  inspector: registry<InspectorSection>((s) => (!component(s.Section) ? 'its Section is no component' : !s.title ? 'it has no title'
    : s.within && s.within !== 'speech' ? `Cut has no section "${String(s.within)}" to put it in` : null)),
  lanes: registry<ClipLane>((l) => (!component(l.Head) || !component(l.Body) ? 'its Head or Body is no component'
    : !(typeof l.height === 'function' || (Number.isFinite(l.height) && l.height >= 8 && l.height <= 400)) ? 'its height is not 8–400 px' : null)),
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
export function publishCut(state: CutState | null, does: {
  edit: (changes: readonly CutChange[], files?: readonly CutFile[]) => Promise<string | null>;
  seek: (ms: number) => void;
  preview?: (clip: string, draft: CutDraft | null) => void;
  previewAudio?: (changes: readonly CutChange[] | null) => void;
  play?: (ms?: number) => void;
  pause?: () => void;
} | null): void {
  editing = does?.edit ?? null;
  seeking = does?.seek ?? null;
  previewing = does?.preview ?? null;
  previewingAudio = does?.previewAudio ?? null;
  playing = does?.play ?? null;
  pausing = does?.pause ?? null;
  const same = state && current && state.projectId === current.projectId && state.film === current.film && state.timeMs === current.timeMs && state.fps === current.fps
    && state.playing === current.playing && state.audio === current.audio
    && state.clips.length === current.clips.length && state.clips.every((c, i) => {
      const was = current!.clips[i]!;
      return c.id === was.id && c.kind === was.kind && c.src === was.src && c.startMs === was.startMs && c.endMs === was.endMs;
    });
  if (same || state === current) return;
  current = state;
  changed.tell();
}

/** A lane's height for the clip in hand, px: its own number, or what it works out (8–400; 8 if it throws). */
export function laneHeight(lane: ClipLane, clip: CutClip, state: CutState): number {
  let h = 8;
  try { h = typeof lane.height === 'function' ? lane.height(clip, state) : lane.height; } catch { /* its least */ }
  return Number.isFinite(h) ? Math.min(400, Math.max(8, Math.round(h))) : 8;
}

/** Words for people in the language shown: its own, else English, else the first said. */
export const wordsIn = (words: CutWords, lang: string): string => (typeof words === 'string' ? words
  : words[lang] ?? words[lang.split('-')[0]!] ?? words.en ?? Object.values(words)[0] ?? '');
