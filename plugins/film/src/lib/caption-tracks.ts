/**
 * The caption tracks of the open project (SPEC §1 Captions): each one's WebVTT file read once and held here, so the
 * timeline's caption row and the inspector show the same cues; written back whole by every edit, in one undo step
 * that puts the file back as the edit found it. Which cues are selected is held here too (one track at a time).
 *
 * The editor tells it how to keep an undo step (`configureCaptionTracks`) and is told when a file was written, so
 * the picture reads it again. A file the agent wrote is read again when the folder says it changed (refreshCaptionTracks).
 */
import * as React from 'react';
import { receipt } from './keepsake-live.ts';
import { readVtt, writeVtt } from '../../lib/captions.mjs';
import { withIds, type Vtt } from './caption-edits.ts';
import type { OutsideStep } from './undo.ts';

type Entry = { vtt: Vtt | null; text: string | null; error: string | null; loading: AbortController | null; refresh?: boolean };

const entries = new Map<string, Entry>();
const listeners = new Set<() => void>();
let version = 0;
const tell = () => { version += 1; for (const fn of listeners) fn(); };
const keyOf = (projectId: string, src: string) => `${projectId}\0${src}`;

type CaptionEditor = { commit: (label: string, step: OutsideStep) => Promise<string | null>; written: () => void; changedMeanwhile?: string };
const editors = new Map<string, CaptionEditor>();
/** A response for one project must never enter the history or preview of a different editor. */
export function configureCaptionTracks(projectId: string, editor: CaptionEditor): () => void {
  editors.set(projectId, editor);
  return () => { if (editors.get(projectId) === editor) editors.delete(projectId); };
}

/** Told each time a caption track's file was written here (a player beside the editor reads them again); returns the way to stop. */
const writes = new Set<(projectId: string) => void>();
export function onCaptionTracksWritten(listener: (projectId: string) => void): () => void {
  writes.add(listener);
  return () => { writes.delete(listener); };
}

const base = (projectId: string) => `/api/plugins/film/projects/${encodeURIComponent(projectId)}/caption-tracks`;

async function load(projectId: string, src: string): Promise<void> {
  const key = keyOf(projectId, src);
  const entry: Entry = entries.get(key) ?? { vtt: null, text: null, error: null, loading: null };
  entries.set(key, entry);
  entry.loading?.abort();
  const request = new AbortController();
  entry.loading = request;
  entry.refresh = false;
  const read = async () => {
    const res = await fetch(`${base(projectId)}/file?src=${encodeURIComponent(src)}`, { signal: request.signal }).catch(() => null);
    const body = res ? await res.json().catch(() => ({})) as { text?: string; error?: string } : {};
    return { res, body };
  };
  let { res, body } = await read();
  if (entry.loading !== request) return;
  // A file replacement can briefly leave a gap. Do not cache a transient failure as an empty row.
  if (!res || res.status === 404 || res.status >= 500 || (res.ok && typeof body.text !== 'string')) {
    await new Promise(resolve => setTimeout(resolve, 200));
    if (entry.loading !== request) return;
    ({ res, body } = await read());
    if (entry.loading !== request) return;
  }
  if (res?.ok && typeof body.text === 'string') {
    entry.text = body.text;
    entry.vtt = withIds(readVtt(body.text));
    entry.error = null;
  } else {
    /* not there yet (a new track's file on its way), or not readable: an empty track */
    entry.vtt = withIds(readVtt(''));
    entry.text = null;
    entry.error = res?.status === 404 ? null : body.error ?? 'could not read the captions';
  }
  entry.loading = null;
  tell();
  if (entry.refresh) void load(projectId, src);
}

/** The caption tracks' files read again (the folder changed: the agent may have written one). */
export function refreshCaptionTracks(projectId: string): void {
  for (const [key, entry] of entries) {
    const [id, src] = key.split('\0') as [string, string];
    if (id !== projectId) continue;
    // A busy folder can change faster than a track loads. Finish this read, then take the newest version once.
    if (entry.loading) entry.refresh = true;
    else void load(id, src);
  }
}

const conflict = (projectId: string) => editors.get(projectId)?.changedMeanwhile ?? 'The captions changed. Check the latest version and try again.';

async function put(projectId: string, src: string, text: string, expected?: string): Promise<string | null> {
  const res = await fetch(`${base(projectId)}/file`, { method: 'PUT', headers: { 'content-type': 'application/json' }, body: JSON.stringify({ src, text, expected }) }).catch(() => null);
  if (res?.status === 409) {
    await load(projectId, src);
    return conflict(projectId);
  }
  if (!res?.ok) return ((await res?.json().catch(() => ({})))?.error as string | undefined) ?? 'could not write the captions';
  const entry = entries.get(keyOf(projectId, src));
  if (entry) {
    entry.loading?.abort();
    entry.loading = null;
    entry.text = text; entry.vtt = withIds(readVtt(text)); entry.error = null;
  }
  tell();
  editors.get(projectId)?.written();
  for (const listener of [...writes]) listener(projectId);
  return null;
}

/** A change applied when it reaches the front of the queue. Null means the cue being edited changed elsewhere. */
type CaptionEdit = Vtt | ((current: Vtt) => Vtt | null);

/** A new version of a caption track's cues sent (one undo step, `label` naming it): null, or why it was not written. */
export async function writeCaptionTrack(projectId: string, src: string, next: CaptionEdit, label: string): Promise<string | null> {
  const entry = entries.get(keyOf(projectId, src));
  const editor = editors.get(projectId);
  let apply = typeof next === 'function' ? next : null;
  const conditional = !!apply;
  let text = typeof next === 'function' ? '' : writeVtt(next);
  if (!apply && text === entry?.text) return null;

  // A press on a look can also commit the words being typed on the picture. Resolve both
  // against the preceding save, then keep that exact pair of snapshots for undo and redo.
  let before: string | undefined;
  const redo = async () => {
    before ??= entry?.text ?? 'WEBVTT\n';
    if (apply) {
      const edited = entry?.vtt && entry.text != null ? apply(entry.vtt) : null;
      if (!edited) return conflict(projectId);
      text = writeVtt(edited);
      apply = null; // history only needs the result, not the component's closure
    }
    return put(projectId, src, text, conditional ? before : undefined);
  };
  if (!editor) return redo();
  const record = receipt(projectId);
  const why = await editor.commit(label, {
    undo: () => put(projectId, src, before ?? 'WEBVTT\n', conditional ? text : undefined),
    redo,
  });
  if (!why) record?.((session) => session.caption(src, before ? withIds(readVtt(before)) : null, withIds(readVtt(text))));
  return why;
}

/**
 * Caption tracks an edit of the film's clips changed too (their cues carried with linkage), written now; the step that
 * puts them back and on again, for that edit's own undo step (use-film `edit`'s `outside`). Null when nothing changed;
 * a string: why a file was not written (those written are put back).
 */
export async function writeCaptionTracksWith(projectId: string, files: readonly { src: string; next: Vtt }[]): Promise<OutsideStep | string | null> {
  const changes = files.map(({ src, next }) => ({ src, before: entries.get(keyOf(projectId, src))?.text ?? null, after: writeVtt(next) }))
    .filter((f) => f.after !== f.before);
  if (!changes.length) return null;
  const all = async (side: 'before' | 'after') => {
    for (const f of changes) {
      const why = await put(projectId, f.src, f[side] ?? 'WEBVTT\n');
      if (why) return why;
    }
    return null;
  };
  const why = await all('after');
  if (why) { await all('before'); return why; }
  return { undo: () => all('before'), redo: () => all('after') };
}

/**
 * A caption track's cues, read once; `write` sends a new version of them (one undo step, `label` naming it). Null
 * while the file is first read.
 */
export function useCaptionTrack(projectId: string, src: string): { vtt: Vtt | null; write: (next: CaptionEdit, label: string) => Promise<string | null> } {
  React.useSyncExternalStore((fn) => { listeners.add(fn); return () => { listeners.delete(fn); }; }, () => version, () => version);
  const key = keyOf(projectId, src);
  const entry = entries.get(key);
  React.useEffect(() => {
    const e = entries.get(key);
    if (!e) void load(projectId, src);
  }, [key, projectId, src]);
  const write = React.useCallback((next: CaptionEdit, label: string) => writeCaptionTrack(projectId, src, next, label), [projectId, src]);
  return { vtt: entry?.vtt ?? null, write };
}

/** A number that changes whenever a caption track's file is read or written. */
export function useCaptionTracksVersion(): number {
  return React.useSyncExternalStore((fn) => { listeners.add(fn); return () => { listeners.delete(fn); }; }, () => version, () => version);
}

/** The caption tracks `srcs` of a project read (each once) and held: their cues as held now, by file (null: not read yet). */
export function useCaptionTracksOf(projectId: string, srcs: readonly string[]): (src: string) => Vtt | null {
  const v = useCaptionTracksVersion();
  const key = srcs.join('\0');
  React.useEffect(() => {
    for (const src of key ? key.split('\0') : []) {
      const k = keyOf(projectId, src);
      if (entries.has(k)) continue;
      void load(projectId, src);
    }
  }, [projectId, key]);
  return React.useCallback((src: string) => entries.get(keyOf(projectId, src))?.vtt ?? null, [projectId, v]); // eslint-disable-line react-hooks/exhaustive-deps
}

/** The cues of a caption track as held now (null when not read yet): what the inspector edits. */
export const captionTrackNow = (projectId: string, src: string): Vtt | null => entries.get(keyOf(projectId, src))?.vtt ?? null;

/* ── the selection: cues of one caption track ── */

export type CaptionSelection = { src: string; ids: ReadonlySet<string> } | null;
let selection: CaptionSelection = null;
const selectionListeners = new Set<() => void>();

export function setCaptionSelection(next: CaptionSelection): void {
  const empty = !next || !next.ids.size;
  if (empty && !selection) return;
  selection = empty ? null : next;
  for (const fn of selectionListeners) fn();
}
export const captionSelectionNow = (): CaptionSelection => selection;
export function useCaptionSelection(): CaptionSelection {
  return React.useSyncExternalStore((fn) => { selectionListeners.add(fn); return () => { selectionListeners.delete(fn); }; }, () => selection, () => null);
}

/* ── whether a change of look or place is the whole track's ("Apply to all captions", on as captions are one look) ── */

let applyAll = true;
const applyAllListeners = new Set<() => void>();
export function setCaptionApplyAll(on: boolean): void {
  applyAll = on;
  for (const fn of applyAllListeners) fn();
}
export const captionApplyAllNow = (): boolean => applyAll;
export function useCaptionApplyAll(): boolean {
  return React.useSyncExternalStore((fn) => { applyAllListeners.add(fn); return () => { applyAllListeners.delete(fn); }; }, () => applyAll, () => true);
}
