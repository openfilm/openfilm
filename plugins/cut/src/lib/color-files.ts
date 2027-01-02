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
import type { ColorBase, ColorFile, ColorText } from './clip-color.ts';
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
/** A file's old bytes can still be displayed while undo/redo is awaiting its write receipt. */
const replaying = new Set<string>();
const heard = new Set<() => void>();
let version = 0;
const tell = () => { version++; for (const fn of heard) fn(); };
/** What this page last wrote to each file (null: took it away), so a change it sees is known as its own or someone else's. */
const written = new Map<string, Read>();
/**
 * Whether `text` is what this page last wrote to `path` (an undo or a redo included): a change to it read from disk
 * that is not is someone else's (an agent's, another window's).
 */
export function writtenHere(projectId: string, path: string, text: string | null): boolean {
  const k = key(projectId, path);
  return written.has(k) && (written.get(k)?.text ?? null) === text;
}

function read(projectId: string, path: string): Read | Promise<Read> {
  if (!path) return null;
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

/** The displayed bytes and their revision must come from the same read, even after a refresh. */
function snapshot(projectId: string, got: Map<string, Read>): ColorText {
  const revisions = new Map([...got].filter(([p]) => Boolean(p)).map(([p, r]) => [p, r?.rev ?? null] as const));
  return Object.assign((path: string) => got.has(path) ? got.get(path)?.text ?? null : now(projectId, path), { revisions });
}

/** The project's color files `paths` read (each, or as kept), as a reader of them. */
export async function readColorTexts(projectId: string, paths: readonly string[]): Promise<ColorText> {
  const clean = [...new Set(paths.filter((p) => Boolean(p)))];
  const text = snapshot(projectId, new Map(await Promise.all(clean.map(async p => [p, await read(projectId, p)] as const))));
  if (filmApi.colorFileGroups) text.groups = paths => filmApi.colorFileGroups(projectId, (paths || []).filter((p) => Boolean(p)));
  return text;
}

/**
 * The project's color files, as a reader for `paths` (each read when first asked for), and whether all of them are
 * read: the component is drawn again as they come in and whenever one changes.
 */
export function useColorFiles(projectId: string, paths: readonly string[]): { text: ColorText; ready: boolean } {
  const v = React.useSyncExternalStore((fn) => { heard.add(fn); return () => { heard.delete(fn); }; }, () => version);
  return React.useMemo(() => {
    const got = new Map<string, Read>();
    for (const path of paths) {
      if (!path) continue;
      const r = read(projectId, path);
      const shown = r instanceof Promise ? before.get(key(projectId, path)) : r;
      if (shown !== undefined) got.set(path, shown);
    }
    return { text: snapshot(projectId, got), ready: paths.filter(p => Boolean(p)).every(p => got.has(p) && !replaying.has(key(projectId, p))) };
  // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [projectId, paths.join('\n'), v]);
}

/**
 * Files written whole, each when it is still as read: the step that takes them back (and puts them again), or why
 * they were not written (one changed since it was read: it is read again, for the next try). A file there was none of
 * is taken away by the undo.
 */
export async function writeColorFiles(projectId: string, writes: readonly ColorFile[], base: readonly ColorBase[] = []) {
  type Change = { path: string; was: string | null; text: string; rev: string | null; applied: boolean };
  const done: Change[] = [];
  const message = (e: unknown) => e instanceof Error ? e.message : String(e);
  const put = async (d: Change, direction: 'undo' | 'redo', initial = false) => {
    const applied = direction === 'redo';
    if (d.applied === applied) return;
    const text = applied ? d.text : d.was;
    const k = key(projectId, d.path);
    // A later undo may have restored these exact bytes with a new revision. Only
    // use a receipt from this page, never a fresh read of another writer's changes.
    const local = !initial && done.includes(d) && written.get(k);
    const expected = local && local.text === (applied ? d.was : d.text) ? local.rev : d.rev;
    const rev = await filmApi.writePage(projectId, d.path, text, expected, !applied);
    // The receipt makes this change reversible even when its confirmation read fails.
    d.rev = rev;
    d.applied = applied;
    const current = await filmApi.readPage(projectId, d.path).catch((e: unknown) => {
      if (e instanceof ApiError && e.status === 404) return null;
      throw new Error(`Color file confirmation failed (${d.path}): ${message(e)}`);
    });
    if ((current?.rev ?? null) !== rev || (current?.text ?? null) !== text) {
      colorFilesChanged(projectId, [d.path]);
      throw new Error(`Color file changed after write: ${d.path}`);
    }
    const result = rev && text != null ? { text, rev } : null;
    files.set(k, result);
    before.delete(k);
    written.set(k, result);
  };
  const order = (direction: 'undo' | 'redo') => direction === 'undo' ? [...done].reverse() : done;
  /* Restore every file that moved, even if another restoration is refused. Never overwrite a newer revision. */
  const rollback = async (why: string, direction: 'undo' | 'redo' = 'undo') => {
    for (const d of order(direction)) {
      try { await put(d, direction); }
      catch (e) {
        colorFilesChanged(projectId, [d.path]);
        why += `\nRollback failed (${d.path}): ${message(e)}`;
      }
    }
    tell();
    return why;
  };
  try {
    // Pin the entire batch before the first PUT. A later refresh must not lend B's new revision to A's draft.
    const revisions = new Map<string, string | null>();
    for (const b of base) for (const [path, rev] of b.revisions) {
      if (!path) continue;
      if (revisions.has(path) && revisions.get(path) !== rev) throw new Error(`Color file changed: ${path}`);
      revisions.set(path, rev);
    }
    const prior = await Promise.all(writes.map(w => {
      const shown = before.get(key(projectId, w.path));
      return shown !== undefined ? shown : read(projectId, w.path);
    }));
    for (const [i, w] of writes.entries()) {
      const was = prior[i];
      if (revisions.has(w.path) && revisions.get(w.path) !== (was?.rev ?? null)) throw new Error(`Color file changed: ${w.path}`);
      // A proposed private path is create-only, even when it was not in the inspector cache.
      // A stale negative read is also safe: the server must still accept a null revision.
      if (w.createOnly && was && /\.cube$/i.test(w.path) && was.text === w.text) {
        revisions.set(w.path, was.rev);
        continue;
      }
      if (w.createOnly && was) throw new Error(`Color file already exists: ${w.path}`);
      if (was?.text === w.text) continue;
      const change = { path: w.path, was: was?.text ?? null, text: w.text, rev: was?.rev ?? null, applied: false };
      done.push(change);
      await put(change, 'redo', true);
    }
    // Check sources with no PUT and earlier receipts that could change while later files were written.
    // A single edited file is protected by its own conditional PUT without an extra round trip.
    for (const d of done) revisions.delete(d.path);
    if (base.length) for (const d of done.slice(0, -1)) revisions.set(d.path, d.rev);
    for (const [path, rev] of revisions) {
      if (!path) continue;
      const current = await filmApi.readPage(projectId, path).catch((e: unknown) => {
        if (e instanceof ApiError && e.status === 404) return null;
        throw e;
      });
      if ((current?.rev ?? null) !== rev) {
        colorFilesChanged(projectId, [path]);
        throw new Error(`Color file changed: ${path}`);
      }
    }
  } catch (e) {
    const why = await rollback(message(e));
    colorFilesChanged(projectId, writes.map((w) => w.path));
    return why;
  }
  tell();
  const replay = async (direction: 'undo' | 'redo') => {
    for (const d of done) replaying.add(key(projectId, d.path));
    tell();
    try {
      for (const d of order(direction)) {
        try { await put(d, direction); }
        catch (e) {
          colorFilesChanged(projectId, [d.path]);
          return await rollback(message(e), direction === 'undo' ? 'redo' : 'undo');
        }
      }
      return null;
    } finally {
      for (const d of done) replaying.delete(key(projectId, d.path));
      tell();
    }
  };
  return { undo: () => replay('undo'), redo: () => replay('redo'), rollback, retryOnFailure: true } satisfies OutsideStep;
}

/** As the film's page says it (stage.js colorPeople); `none`: there are no people in the picture shown. */
export interface PeopleState { phase: 'idle' | 'loading' | 'processing' | 'ready' | 'error'; download?: { received: number; bytes: number }; none?: boolean }

/** What the inspector's color controls are given by the project view: a change shown on the picture, and written. */
export interface ColorHost {
  shotFilters?: import('./color-filter-pills').ColorFilterTrackView;
  lutEntries?: Record<string, import('./color-filter-pills').ColorFilterEntry>;
  projectId: string;
  compare: ReturnType<typeof import('./color-compare.ts').createColorCompare>;
  /** Shared Batch 2 assist tools (exposure zebra warning & white-balance stage picker). */
  assist?: ReturnType<typeof import('./color-assist.ts').createColorAssist>;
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
  /** A snapshot of the selected picture at the playhead, null when off the clip or still decoding. */
  captureFrame?(clipId: string, purpose?: 'reference' | 'picker'): Promise<{ canvas: HTMLCanvasElement; frame: import('./match-frame').FrameInfo } | null>;
  playhead?: import('../components/VolumeKeysField').PlayheadHost;
  /** Held by the timeline, so a change of inspector selection cannot drop the reference. */
  match?: {
    reference: import('./match-frame').MatchReference | null;
    setReference(reference: import('./match-frame').MatchReference): void;
    paired: boolean;
    setPaired(paired: boolean): void;
  };
  /** Read-only RGBA from the selected clip, with timeline and source times in seconds. */
  sampleFrame?(clipId: string, maxSide?: number, purpose?: import('./match-frame').FrameInfo['purpose']): Promise<import('./match-frame').FrameSample | null>;
}

export const COLOR_PROVENANCE_PATH = '.openfilm/color-provenance.json';

/** Append a panel-originated provenance receipt; audit side-channel so failures never block or roll back grading. */
export async function recordPanelColorProvenance(
  projectId: string,
  write: { styles: readonly { id: string; style?: string | null }[]; files: readonly { path: string; text: string }[] },
  label?: string,
): Promise<void> {
  if (!write.styles.length && !write.files.length) return;
  try {
    const entry = {
      source: 'panel',
      tool: 'inspector',
      clipIds: write.styles.map((s) => s.id),
      files: write.files.map((f) => f.path).slice(0, 8),
      summaryLabel: label || 'color',
      changes: {
        stylesChanged: write.styles.length,
        filesChanged: write.files.length,
      },
      lutSha256: null,
    };
    const res = await fetch(`/api/projects/${encodeURIComponent(projectId)}/color-provenance`, {
      method: 'POST',
      headers: { 'content-type': 'application/json' },
      body: JSON.stringify({ entry }),
    });
    if (res.ok && typeof window !== 'undefined') {
      window.dispatchEvent(new CustomEvent('openfilm:colorProvenance'));
    }
  } catch {
    /* audit side-channel: never block grading */
  }
}
