import { factsOfProbe, mediaFetch, resourceKindOf, type ResourceDragItem } from 'openfilm/studio';

type Facts = ReturnType<typeof factsOfProbe>;
const timed = (f: { durationMs?: number }) => Number.isFinite(f.durationMs) && (f.durationMs ?? 0) > 0;
const missing = (f: ResourceDragItem) => (f.kind === 'video' || f.kind === 'audio') &&
  !f.range && !f.saved && !f.fromProject && !timed(f);

/** A drag captures the listing at dragstart. A one-second placeholder can
 * draw a preview, but cannot decide the next clip's start or the space to
 * open on a track. Resolve the entire selection before making one edit. */
export async function mediaRunFiles(
  files: ResourceDragItem[], projectApi: string, facts: (path: string) => Facts | undefined,
  owner: AbortSignal, timeoutMs = 15_000,
): Promise<ResourceDragItem[] | { unreadable: string } | null> {
  if (owner.aborted) return null;
  if (files.length < 2 || !files.some(missing)) return files;
  const result = files.slice();
  const stop = new AbortController();
  const signal = AbortSignal.any([owner, stop.signal]);
  const timer = setTimeout(() => stop.abort(), timeoutMs);
  // Even a request still waiting for its turn in Studio's media queue must
  // stop holding the drop open when the editor changes or the budget expires.
  const cancelled = new Promise<void>(resolve => signal.addEventListener('abort', () => resolve(), { once: true }));
  let next = 0, failed: string | undefined;
  const fill = async () => {
    while (!signal.aborted && next < files.length) {
      const index = next++;
      const file = files[index]!;
      if (!missing(file)) continue;
      let found = facts(file.path);
      if (!found || !timed(found)) {
        const url = `${projectApi}/media?what=probe&path=${encodeURIComponent(file.path)}&v=${file.mtimeMs ?? 0}`;
        found = await mediaFetch(url, { signal }, 'visible')
          .then(async response => response.ok ? factsOfProbe(await response.json()) : undefined)
          .catch(() => undefined);
        if (!found || !timed(found)) found = facts(file.path);
      }
      if (signal.aborted) return;
      if (!found || !timed(found)) { failed = file.path; stop.abort(); return; }
      result[index] = { ...file, ...found, kind: resourceKindOf(file.path, found) };
    }
  };
  try {
    // At most two outstanding requests, even for Select All in a large bin.
    await Promise.race([Promise.all([fill(), fill()]), cancelled]);
    if (owner.aborted) return null;
    const unknown = failed ?? result.find(missing)?.path;
    return unknown ? { unreadable: unknown } : result;
  } finally {
    clearTimeout(timer);
    stop.abort();
  }
}
