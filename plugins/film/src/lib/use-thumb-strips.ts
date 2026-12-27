/** The strips of a film's videos (thumb-strips), as they load. */
import * as React from 'react';
import { mediaFetch, mediaImage } from 'openfilm/studio';
import type { ThumbStrip } from './thumb-strips.ts';

/** How long after a strip could not be had it is asked for again, each try (ms); then no more until its file changes. */
const RETRY_MS = [3000, 15_000];
/** How long after a first strip came a closer one is asked for, each time while it is still being made (ms). */
const CLOSER_MS = [1500, 3000, 6000, 12_000, 25_000, 50_000];

/**
 * The strips of `wanted` (each video's path, and its file's version), as they load: asked for ahead of every other
 * picture (a strip fills every clip of its file). A file made again keeps its last strip until the new one is in.
 */
export function useThumbStrips(projectId: string, wanted: ReadonlyMap<string, number>): ReadonlyMap<string, ThumbStrip> {
  /* `whole`: all it will ever be (not a first one of key frames with a closer one coming) */
  const [strips, setStrips] = React.useState<ReadonlyMap<string, ThumbStrip & { version: number; whole: boolean }>>(() => new Map());
  /* what is had of each file, as soon as it is (the state above is a render behind: asked again in between, a strip
     just loaded was asked for a second time) */
  const have = React.useRef(new Map<string, { version: number; url: string; whole: boolean }>());
  const wantedRef = React.useRef(wanted);
  wantedRef.current = wanted;
  /* the ones asked for now, and how many times each has failed, by path and version */
  const asking = React.useRef(new Set<string>());
  const tries = React.useRef(new Map<string, number>());
  const timers = React.useRef(new Set<ReturnType<typeof setTimeout>>());
  /* false once the timeline is gone: nothing is asked for again after it */
  const alive = React.useRef(true);
  const project = React.useRef(projectId);

  const ask = React.useCallback((path: string, version: number, again = 0) => {
    const id = `${path}\0${version}`;
    const had = have.current.get(path);
    if (asking.current.has(id) || (had?.version === version && (had.whole || !again)) || (tries.current.get(id) ?? 0) > RETRY_MS.length) return;
    asking.current.add(id);
    const of = project.current;
    const address = (what: string, more = '') => `/api/projects/${encodeURIComponent(of)}/media?what=${what}&path=${encodeURIComponent(path)}&v=${version}${more}`;
    const later = (ms: number, next: number) => {
      if (!alive.current) return;
      const timer = setTimeout(() => {
        timers.current.delete(timer);
        if (wantedRef.current.get(path) === version) ask(path, version, next);
      }, ms);
      timers.current.add(timer);
    };
    void (async () => {
      let closer = false;
      try {
        /* a closer one asked for again goes behind what a person is waiting to see; its address is another each time
           (an answer that says "being made" is not kept, but nothing in between may keep it either) */
        const res = await mediaFetch(address('strip', again ? `&again=${again}` : ''), undefined, again ? 'background' : 'thumbnail');
        if (!res.ok) throw new Error(String(res.status));
        const index = await res.json() as { cols: number; rows: number; w: number; h: number; times: number[]; part?: string; closer?: boolean };
        if (!(index.cols > 0 && index.rows > 0 && index.w > 0 && index.h > 0) || !Array.isArray(index.times) || !index.times.length) throw new Error('no strip');
        closer = Boolean(index.closer);
        const whole = index.part !== 'keys';
        const url = address('strip-picture', `&part=${whole ? 'all' : 'keys'}`);
        /* the same one as before (the closer one is not made yet): nothing to load */
        const same = have.current.get(path);
        if (!(same?.version === version && same.url === url)) {
          /* drawn only once its image is in: a row pointing at a picture not loaded yet would stand empty */
          if (!(await mediaImage(url, undefined, again ? 'normal' : 'visible'))) throw new Error('no picture');
          if (project.current !== of) return;
          have.current.set(path, { version, url, whole: whole || !closer });
          if (alive.current && wantedRef.current.get(path) === version) setStrips((cur) => new Map(cur).set(path, { url, cols: index.cols, rows: index.rows, w: index.w, h: index.h, times: index.times, version, whole: whole || !closer }));
        } else if (!closer && !same.whole) have.current.set(path, { ...same, whole: true });
        tries.current.delete(id);
      } catch {
        if (project.current !== of) return;
        const n = (tries.current.get(id) ?? 0) + 1;
        tries.current.set(id, n);
        const wait = RETRY_MS[n - 1];
        if (wait != null) later(wait, again);
        return;
      } finally {
        asking.current.delete(id);
      }
      /* a closer one is being made: asked for again in a while, as long as it is */
      const wait = closer ? CLOSER_MS[again] : undefined;
      if (wait != null && project.current === of) later(wait, again + 1);
    })();
  }, []);

  React.useEffect(() => {
    /* another project: nothing of the last one is its */
    if (project.current !== projectId) {
      project.current = projectId;
      asking.current.clear();
      tries.current.clear();
      have.current.clear();
      setStrips(new Map());
    }
    for (const [path, version] of wanted) ask(path, version);
  }, [projectId, wanted, ask]);
  React.useEffect(() => {
    alive.current = true;
    return () => {
      alive.current = false;
      for (const timer of timers.current) clearTimeout(timer);
      timers.current.clear();
    };
  }, []);
  return strips;
}
