/** The same project and exact moment at stage and strip sizes. */
export interface StageFrame { url: string; thumb: string }

/**
 * A dialog's frame requests. On Windows the server can open the stage and the smaller strip page
 * independently. Keep one strip request ahead of the current draw so I/O overlaps the next seek.
 * A drag replaces the list of work to do, leaving only the bounded requests already sent.
 */
export function filmFrames(redraw: () => void, windows: boolean, load = fetch) {
  const done = new Map<string, string>();
  const pending = new Set<string>();
  const failed = new Set<string>();
  let life: AbortController | null = null;
  let stage: StageFrame | null = null;
  let drawing: StageFrame | null = null;
  let strip: readonly string[] = [];

  const needed = (url: string) => !done.has(url) && !pending.has(url) && !failed.has(url);
  const draw = async (url: string, signal: AbortSignal, still?: StageFrame, retry = false) => {
    pending.add(url);
    if (still) drawing = still;
    try {
      // Give the server's 45-second draw time to finish, but release the queue after a lost connection.
      const response = await load(retry ? url + '&retry=1' : url, {
        signal: AbortSignal.any([signal, AbortSignal.timeout(50_000)]),
      });
      if (!response.ok) throw new Error(String(response.status));
      const blob = await response.blob();
      if (signal.aborted) return;
      const src = URL.createObjectURL(blob);
      done.set(url, src);
      // An exact stage frame also fills its strip cell. Never use a thumbnail as the sharp frame.
      if (windows && still && !pending.has(still.thumb) && !done.has(still.thumb)) done.set(still.thumb, src);
    } catch {
      if (!signal.aborted) failed.add(url);
    } finally {
      if (!signal.aborted) {
        pending.delete(url);
        if (still) drawing = null;
        pump();
        redraw();
      }
    }
  };
  function pump() {
    if (!life) return;
    if (stage && !drawing && (windows || !pending.size) && needed(stage.url)) {
      void draw(stage.url, life.signal, stage);
    }
    const limit = windows ? 2 + Number(!!drawing) : 1;
    for (const url of strip) {
      if (pending.size >= limit) break;
      if (needed(url) && !(windows && drawing?.thumb === url)) void draw(url, life.signal);
    }
  }
  return {
    get: (url: string) => done.get(url),
    failed: (url: string) => failed.has(url),
    request(still: StageFrame | null, thumbs: readonly string[]) {
      life ??= new AbortController();
      stage = still;
      strip = thumbs;
      pump();
    },
    retry() {
      if (!life || !stage || !failed.has(stage.url)) return;
      // The server drops failed strip frames on a retry of the stage. Ignore outstanding requests
      // from before that reset and keep the successfully rendered frames.
      life.abort();
      life = new AbortController();
      pending.clear();
      failed.clear();
      void draw(stage.url, life.signal, stage, true);
      redraw();
    },
    clear() {
      life?.abort();
      life = stage = drawing = null;
      strip = [];
      for (const url of new Set(done.values())) URL.revokeObjectURL(url);
      done.clear();
      failed.clear();
      pending.clear();
    },
  };
}
