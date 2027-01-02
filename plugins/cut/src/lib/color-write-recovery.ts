import { type OutsideStep, declarations, filmApi } from '@openfilm/film/page';
import { ApiError } from 'openfilm/studio';
import { recoveredColorStyle, type ColorBase, type ColorFile, type ColorWrite } from './clip-color.ts';
import { writeColorFiles } from './color-files.ts';

export type PendingColorEdit = { clip: string; before: string | null; value: string | null };
export type PendingColorWrite = {
  version: 1;
  id: string;
  projectId: string;
  rev: string;
  label: string | undefined;
  edits: PendingColorEdit[];
  files: ColorFile[];
  base: ColorBase[];
};
type CurrentFilm = { rev: string; tracks: readonly { clips: readonly { id: string; style?: string | null }[] }[] };
type Binding = { clip: string; prop: 'style'; value: string | null };
/** Return null only after confirming the binding in the saved film. */
type Bind = (edits: Binding[], step: OutsideStep | null) => Promise<string | null>;
export type ColorWriteRecovery =
  | { state: 'done' | 'recovered' }
  | { state: 'blocked' | 'failed'; why: string };

const PREFIX = 'openfilm.color-write-recovery.';
let serial = 0;
let saving = 0;
let warned = false;
let left = false;
let cancel: ReturnType<typeof setTimeout> | null = null;
const settled = new Set<PendingColorWrite>();
const activeProjects = new Map<string, number>();
const keyOf = (projectId: string) => PREFIX + projectId;
const warn = (event: BeforeUnloadEvent) => {
  warned = true;
  if (cancel) clearTimeout(cancel);
  cancel = null;
  event.preventDefault(); event.returnValue = '';
};
const hide = () => {
  left = true;
  warned = false;
  if (cancel) clearTimeout(cancel);
  cancel = null;
  if (typeof window !== 'undefined') window.removeEventListener('pagehide', hide);
};
const storage = (): Storage | null => {
  try { return typeof sessionStorage === 'undefined' ? null : sessionStorage; } catch { return null; }
};

/** Keep the page's reload warning and the one binding that must be checked when it opens again. */
export function beginColorWrite(
  projectId: string,
  rev: string | null,
  label: string | undefined,
  write: ColorWrite,
  edits: PendingColorEdit[],
): PendingColorWrite | null {
  const active = activeProjects.get(projectId) ?? 0;
  saving++;
  activeProjects.set(projectId, active + 1);
  if (typeof window !== 'undefined') {
    window.addEventListener('beforeunload', warn);
    window.addEventListener('pagehide', hide);
  }
  if (!rev || !edits.length) return null;
  const pending: PendingColorWrite = {
    version: 1, id: `${Date.now().toString(36)}-${(++serial).toString(36)}`, projectId, rev, label,
    edits: edits.map((edit) => ({ ...edit })), files: write.files.map((file) => ({ ...file })), base: write.base ?? [],
  };
  const store = storage();
  if (!store) return pending;
  try {
    const previous = readColorWriteRecovery(projectId);
    if (previous && active > 0) return null;
    if (previous) {
      store.setItem(`${keyOf(projectId)}.archive.${previous.id}`, JSON.stringify({ ...previous, archivedAt: new Date().toISOString() }));
    }
    store.setItem(keyOf(projectId), JSON.stringify(pending));
    return pending;
  } catch { return null; }
}

function clear(pending: PendingColorWrite): void {
  settled.delete(pending);
  try {
    const store = storage();
    if (store?.getItem(keyOf(pending.projectId)) && readColorWriteRecovery(pending.projectId)?.id === pending.id) store.removeItem(keyOf(pending.projectId));
  } catch { /* storage is optional; the next commit may replace this record */ }
}

export function colorWriteIsActive(projectId: string): boolean {
  return (activeProjects.get(projectId) ?? 0) > 0;
}

export function endColorWrite(pending: PendingColorWrite | null, projectId = pending?.projectId): void {
  saving = Math.max(0, saving - 1);
  if (projectId) {
    const left = (activeProjects.get(projectId) ?? 1) - 1;
    if (left > 0) activeProjects.set(projectId, left); else activeProjects.delete(projectId);
  }
  if (!saving && typeof window !== 'undefined') {
    window.removeEventListener('beforeunload', warn);
    if (!warned && !left) window.removeEventListener('pagehide', hide);
  }
  if (pending && !warned && !left) clear(pending);
  else if (pending) {
    settled.add(pending);
    if (!left) {
      if (cancel) clearTimeout(cancel);
      cancel = setTimeout(() => {
        cancel = null;
        warned = false;
        if (!left) {
          for (const one of settled) clear(one);
          settled.clear();
        }
        if (!saving && typeof window !== 'undefined') window.removeEventListener('pagehide', hide);
      }, 50);
    }
  }
}

export function readColorWriteRecovery(projectId: string): PendingColorWrite | null {
  try {
    const raw = storage()?.getItem(keyOf(projectId));
    if (!raw) return null;
    const pending = JSON.parse(raw) as PendingColorWrite;
    if (pending?.version !== 1 || pending.projectId !== projectId || typeof pending.id !== 'string' || typeof pending.rev !== 'string'
      || !Array.isArray(pending.edits) || !pending.edits.length || !Array.isArray(pending.files) || !Array.isArray(pending.base)) return null;
    return pending;
  } catch { return null; }
}

const styleOf = (film: Pick<CurrentFilm, 'tracks'>, id: string): string | null | undefined => {
  const clip = film.tracks.flatMap((track) => track.clips).find((candidate) => candidate.id === id);
  return clip ? clip.style ?? null : undefined;
};

const styleKey = (style: string | null): string => JSON.stringify(declarations(style ?? '').sort(([a], [b]) => a.localeCompare(b)));

function hasBindings(film: Pick<CurrentFilm, 'tracks'>, edits: Binding[]): boolean {
  return edits.every(({ clip, value }) => {
    const style = styleOf(film, clip);
    return style !== undefined && styleKey(style) === styleKey(value);
  });
}

/** The editor can show an optimistic edit while the saved film has been rebased. */
export async function confirmColorBinding(projectId: string, edits: Binding[]): Promise<string | null> {
  const saved = await filmApi.film(projectId);
  return saved.rev && saved.doc && saved.value && !saved.filmMissing && hasBindings(saved.value, edits)
    ? null : 'The saved film does not contain the recovered color edit.';
}

/**
 * Finish only the interrupted file+style transaction. A different film revision, a changed target, or a file that is
 * neither its recorded base nor the requested bytes is left alone for the person to inspect.
 */
export async function resumeColorWrite(pending: PendingColorWrite, current: CurrentFilm, bind: Bind): Promise<ColorWriteRecovery> {
  const edits = pending.edits.map(({ clip, before, value }) => ({ clip, prop: 'style' as const, value: recoveredColorStyle(before, value) }));
  const stylesDone = hasBindings(current, edits);
  if (!stylesDone) {
    if (current.rev !== pending.rev) return { state: 'blocked', why: 'The timeline changed after the interrupted color save.' };
    if (pending.edits.some(({ clip, before }) => styleOf(current, clip) !== before)) return { state: 'blocked', why: 'A clip changed after the interrupted color save.' };
  }

  const paths = [...new Set([...pending.files.map((file) => file.path), ...pending.base.flatMap((base) => base.revisions.map(([path]) => path))])];
  const revisions = new Map(pending.base.flatMap((base) => base.revisions));
  let reads: Map<string, { text: string; rev: string } | null>;
  try {
    reads = new Map(await Promise.all(paths.map(async (path) => [path, await filmApi.readPage(pending.projectId, path).catch((error: unknown) => {
      if (error instanceof ApiError && error.status === 404) return null;
      throw error;
    })] as const)));
  } catch (error) {
    return { state: 'failed', why: error instanceof Error ? error.message : String(error) };
  }

  const desired = new Map(pending.files.map((file) => [file.path, file.text]));
  for (const [path, rev] of revisions) {
    if (desired.get(path) === reads.get(path)?.text) continue;
    if ((reads.get(path)?.rev ?? null) !== rev) return { state: 'blocked', why: `Color file changed: ${path}` };
  }
  for (const file of pending.files) {
    const got = reads.get(file.path);
    if (got?.text === file.text) continue;
    if (got && !revisions.has(file.path)) return { state: 'blocked', why: `Color file changed: ${file.path}` };
    if ((got?.rev ?? null) !== (revisions.get(file.path) ?? null)) return { state: 'blocked', why: `Color file changed: ${file.path}` };
  }

  const remaining = pending.files.filter((file) => reads.get(file.path)?.text !== file.text);
  if (stylesDone && !remaining.length) {
    clear(pending);
    return { state: 'done' };
  }
  const pathsLeft = new Set(remaining.map((file) => file.path));
  const base = pending.base.map((one) => ({ ...one, revisions: one.revisions.filter(([path]) => pathsLeft.has(path)) }));
  let step: OutsideStep | null = null;
  if (remaining.length) {
    const written = await writeColorFiles(pending.projectId, remaining, base);
    if (typeof written === 'string') return { state: 'failed', why: written };
    step = written;
  }
  if (stylesDone) {
    clear(pending);
    return { state: 'recovered' };
  }
  let failed: string | null;
  try { failed = await bind(edits, step); } catch (error) { failed = error instanceof Error ? error.message : String(error); }
  if (failed !== null) {
    // The edit receipt can be lost after the server bound it. Keep the bytes and the journal; reopening reconciles
    // that case instead of rolling back a file that the saved film may already name.
    return { state: 'failed', why: failed };
  }
  clear(pending);
  return { state: 'recovered' };
}
