/**
 * A project's color files (`looks/*.ctf`, SPEC.md `--of-lut`) as the inspector reads and writes them: read once and
 * kept, read again when the folder says one changed (the agent wrote it), and written as one step of the editor's
 * undo with the film's own change (lib/clip-color says what a change writes). A write names the file as it was read,
 * and is refused when it changed since, so nothing someone else wrote is written over.
 */
import * as React from 'react';
import type { OutsideStep } from '@openfilm/film/page';
import inRec709 from 'openfilm/color/transforms/in-rec709.ctf?raw';
import outRec709 from 'openfilm/color/transforms/out-rec709.ctf?raw';
import type { ColorText } from './clip-color.ts';
import { filmApi } from '@openfilm/film/page';
import { ApiError } from 'openfilm/studio';

/** OpenFilm's own files for ordinary video, written into a project when a clip's chain first names them. */
export const STANDARD: Readonly<Record<string, string>> = { 'looks/in-rec709.ctf': inRec709, 'looks/out-rec709.ctf': outRec709 };

type Read = { text: string; rev: string } | null;
const COLOR = /\.(ctf|clf|cube)$/i;
const key = (projectId: string, path: string) => `${projectId}\0${path}`;
/** each file as read (null: not there), or being read */
const files = new Map<string, Read | Promise<Read>>();
/**
 * What a file being read again said until now: it is shown until it is read, so that a control does not go blank after
 * every change it writes, with what was being typed in it.
 */
const before = new Map<string, Read>();
const heard = new Set<() => void>();
let version = 0;
const tell = () => { version++; for (const fn of heard) fn(); };
/** What this page last wrote to each file (null: took it away), so a change it sees is known as its own or someone else's. */
const written = new Map<string, string | null>();
/**
 * Whether `text` is what this page last wrote to `path` (an undo or a redo included): a change to it read from disk
 * that is not is someone else's (an agent's, another window's).
 */
export function writtenHere(projectId: string, path: string, text: string | null): boolean {
  const k = key(projectId, path);
  return written.has(k) && written.get(k) === text;
}

function read(projectId: string, path: string): Read | Promise<Read> {
  const k = key(projectId, path);
  const had = files.get(k);
  if (had !== undefined) return had;
  const p = filmApi.readPage(projectId, path).then(
    (r): Read => r,
    (e: unknown): Read => { if (e instanceof ApiError && e.status === 404) return null; throw e; },
  ).then((r) => { if (files.get(k) === p) { files.set(k, r); before.delete(k); tell(); } return r; }, () => { if (files.get(k) === p) { files.delete(k); before.delete(k); } return null; });
  files.set(k, p);
  return p;
}

/** Files of the project changed on disk (the folder's event): those of them that are color files are read again. */
export function colorFilesChanged(projectId: string, paths: readonly string[] | undefined): void {
  let any = false;
  for (const k of [...files.keys()]) {
    const [id, path] = k.split('\0') as [string, string];
    if (id !== projectId || (paths && !(COLOR.test(path) && paths.includes(path)))) continue;
    const had = files.get(k);
    if (had !== undefined && !(had instanceof Promise)) before.set(k, had);
    files.delete(k);
    any = true;
  }
  if (any) tell();
}

/** A file as read now (as it was, while it is read again): its text, null when it is not there, undefined while it is read for the first time. */
function now(projectId: string, path: string): string | null | undefined {
  const r = read(projectId, path);
  const known = r instanceof Promise ? before.get(key(projectId, path)) : r;
  return known === undefined ? undefined : (known?.text ?? null);
}

/** The project's color files `paths` read (each, or as kept), as a reader of them. */
export async function readColorTexts(projectId: string, paths: readonly string[]): Promise<ColorText> {
  const got = new Map(await Promise.all(paths.map(async (p) => [p, (await read(projectId, p))?.text ?? null] as const)));
  return (path) => (got.has(path) ? got.get(path)! : now(projectId, path));
}

/**
 * The project's color files, as a reader for `paths` (each read when first asked for), and whether all of them are
 * read: the component is drawn again as they come in and whenever one changes.
 */
export function useColorFiles(projectId: string, paths: readonly string[]): { text: ColorText; ready: boolean } {
  const v = React.useSyncExternalStore((fn) => { heard.add(fn); return () => { heard.delete(fn); }; }, () => version);
  return React.useMemo(() => {
    const text: ColorText = (path) => now(projectId, path);
    return { text, ready: paths.every((p) => text(p) !== undefined) };
  // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [projectId, paths.join('\n'), v]);
}

/**
 * Files written whole, each when it is still as read: the step that takes them back (and puts them again), or why
 * they were not written (one changed since it was read: it is read again, for the next try). A file there was none of
 * is taken away by the undo.
 */
export async function writeColorFiles(projectId: string, writes: readonly { path: string; text: string }[]): Promise<OutsideStep | string> {
  const done: { path: string; was: Read; text: string; rev: string | null }[] = [];
  const back = async () => {
    for (const d of [...done].reverse()) await filmApi.writePage(projectId, d.path, d.was?.text ?? null, d.rev, true).catch(() => null);
  };
  try {
    for (const w of writes) {
      /* as it was shown when the change was made, which is refused if the file is another by now */
      const k = key(projectId, w.path), shown = before.get(k);
      const was = shown !== undefined ? shown : await read(projectId, w.path);
      if (was?.text === w.text) continue;
      const rev = await filmApi.writePage(projectId, w.path, w.text, was?.rev ?? null);
      files.set(k, rev ? { text: w.text, rev } : null);
      before.delete(k);
      written.set(k, w.text);
      done.push({ path: w.path, was, text: w.text, rev });
    }
  } catch (e) {
    await back();
    colorFilesChanged(projectId, writes.map((w) => w.path));
    return e instanceof Error ? e.message : String(e);
  }
  tell();
  /* each undo and redo writes over what the last wrote, refused when someone changed the file meanwhile */
  const put = async (to: 'was' | 'text') => {
    const order = to === 'was' ? [...done].reverse() : done;
    for (const d of order) {
      const from = to === 'was' ? d.rev : d.was?.rev ?? null;
      const text = to === 'was' ? d.was?.text ?? null : d.text;
      try {
        const rev = await filmApi.writePage(projectId, d.path, text, from, to === 'was');
        files.set(key(projectId, d.path), rev && text != null ? { text, rev } : null);
        before.delete(key(projectId, d.path));
        written.set(key(projectId, d.path), text);
      } catch (e) {
        colorFilesChanged(projectId, [d.path]);
        return e instanceof Error ? e.message : String(e);
      }
    }
    tell();
    return null;
  };
  return { undo: () => put('was'), redo: () => put('text') };
}

/** As the film's page says it (stage.js colorPeople); `none`: there are no people in the picture shown. */
export interface PeopleState { phase: 'idle' | 'loading' | 'processing' | 'ready' | 'error'; download?: { received: number; bytes: number }; none?: boolean }

/** What the inspector's color controls are given by the project view: a change shown on the picture, and written. */
export interface ColorHost {
  projectId: string;
  /** The clips `ids` shown as `write` grades them, nothing written (null: as written again). */
  preview(write: import('./clip-color.ts').ColorWrite | null, ids: readonly string[]): void;
  /**
   * `write` written as one step of the undo (`label` its name in the history); why not, or null. `along`: the edits of
   * the same step, given the styles to write, and the keyframes.
   */
  commit(write: import('./clip-color.ts').ColorWrite, label?: string, along?: (edits: { clip: string; prop: 'style' | 'motion'; value: unknown }[]) => import('@openfilm/film/page').Op[]): Promise<string | null>;
  /** Every video and still of the film, in its order: what the inspector's "Apply to all" copies a grade to. */
  clips?(): import('./clip-color.ts').ColorClip[];
  /** A clip's keyframes: with a color that moves, "Apply to all" copies them too. */
  motion?(id: string): import('@openfilm/film/page').Motion;
  /** Where the playhead is on a clip, s of it; null: not on it. */
  at?(id: string): number | null;
  /** A clip's own picture, small, for the filters to be shown on (null: none). */
  picture?(ids: readonly string[]): string | null;
  /** A clip's own pictures at a few moments of it, small and as its file has them, for its color to be measured on (a still: itself). */
  moments?(id: string): string[];
  /** How much of the picture layer `layer` of the clips `ids` works on, shown white on black in its place; null: the picture again. */
  view?(ids: readonly string[], layer: number | null): void;
  /** How far finding the people in the clips' pictures is, for a layer that works on them; `retry`: again, after it failed. */
  people?(ids: readonly string[], retry?: boolean): Promise<PeopleState | null>;
  /**
   * A clip's picture as it is on screen now, small, for its scopes, named `seen`; `same`: still the one named `since`;
   * `unread`: it cannot be read (a page's); null: none just now.
   */
  scope?(id: string, since: string | null): Promise<(import('./scopes.ts').ScopePicture & { seen: string }) | { same: true } | { unread: true } | null>;
  /** Whether a clip is a still: its color is worked on as the screen shows it, a video's as light. */
  still?(id: string): boolean;
  /** The film's other videos and stills, in their order, that a clip's color can be matched to. */
  others?(ids: readonly string[]): { clip: import('./clip-color.ts').ColorClip; name: string }[];
}
