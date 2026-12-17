import type { Listing } from '../api.ts';
import { clipKind } from '../../../../src/media-kind.mjs';

/** Probe media the film uses even outside the media pane's assets/ tree. */
export function mediaProbeTargets(listing: Listing | null, sources: readonly string[], changed: number) {
  const wanted = new Map<string, { path: string; page: boolean; version: number }>();
  /* the project's other files too (outside assets/): a picture or a video there goes on the timeline with its length */
  for (const f of [...(listing?.files ?? []), ...(listing?.pages ?? []).map((p) => ({ ...p, kind: 'page' })), ...(listing?.others ?? [])]) {
    if (['video', 'image', 'audio', 'page'].includes(f.kind)) wanted.set(f.path, { path: f.path, page: f.kind === 'page', version: f.mtime });
  }
  for (const src of sources) {
    const path = src.split(/[?#]/)[0]!;
    if (!path || /^(?:[a-z][a-z\d+.-]*:|\/\/)/i.test(path) || wanted.has(path)) continue;
    const kind = clipKind(path);
    if (kind) wanted.set(path, { path, page: kind === 'page', version: changed });
  }
  return [...wanted.values()];
}

/**
 * A page that could not be probed: its `film.ready` failed (an image it loads is not there, its data did not come), so
 * its length is not known and the picture cannot draw it. What it said, and the project's files it asked for that are
 * not there (`missing`), for the editor to name on the page's clips.
 */
export type PageFailure = { error: string; missing: readonly string[] };

/** What a page's failed probe answered (`media?what=probe`, 422 `{ error, missing }`); null when it says nothing. */
export function pageFailureOf(body: unknown): PageFailure | null {
  if (!body || typeof body !== 'object') return null;
  const { error, missing } = body as { error?: unknown; missing?: unknown };
  if (typeof error !== 'string' || !error) return null;
  return { error, missing: Array.isArray(missing) ? missing.filter((f): f is string => typeof f === 'string' && f !== '') : [] };
}

/** `failures` with `path` failed as `failure` (null: no longer), the same map when that changes nothing. */
export function withPageFailure(failures: ReadonlyMap<string, PageFailure>, path: string, failure: PageFailure | null): ReadonlyMap<string, PageFailure> {
  const had = failures.get(path);
  if (!failure) {
    if (!had) return failures;
    const next = new Map(failures);
    next.delete(path);
    return next;
  }
  if (had && had.error === failure.error && had.missing.join('\n') === failure.missing.join('\n')) return failures;
  return new Map(failures).set(path, failure);
}
