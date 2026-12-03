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
