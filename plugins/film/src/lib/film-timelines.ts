/**
 * A project's timelines as its page has them (plugins/film/server/timelines.mjs): the one list that Cut's tabs and
 * Screening's switch both show, in the same order, whichever of them is on. A timeline is a film of its own, opened as a
 * project in this page in place of the one shown (openfilm/studio showProjectHere); the pages of a project's timelines
 * are kept in the window (keepPages), so going from one to another is instant, and Studio and the app's chat are told
 * them (setPartTabs), so both know which is shown.
 */
import * as React from 'react';
import { keepPages, projectEvents, setPartTabs } from 'openfilm/studio';
import { usePageInFront, useT } from 'openfilm/studio/react';
import { filmApi, type FilmTimeline } from '../index.ts';

type Translate = (key: string) => string;

/** Timelines are numbered with two digits: Timeline 01, Timeline 02 (River, 2026-12-02). */
export const numberedTimeline = (pattern: string, n: number) => pattern.replace('{n}', String(n).padStart(2, '0'));

/** A timeline's name as it is shown: the main one never named is the first, "Timeline 01". */
export const timelineLabel = (t: Translate, timeline: Pick<FilmTimeline, 'main' | 'name'>) =>
  (timeline.main && !timeline.name ? numberedTimeline(t('plugin.film.timelines.defaultName'), 1) : timeline.name);

/*
 * Every page of a project's timelines has the same list: a page brought to the front shows them as the last change left
 * them, in the same order (River, 2026-12-02: "他们的位置怎么乱跑啊"). By the id of the project's own (main) timeline,
 * which stays its own.
 */
const groups = new Map<string, readonly FilmTimeline[]>();
/** any timeline's id → its group's */
const groupOf = new Map<string, string>();
const told = new Set<() => void>();
const subscribe = (listener: () => void) => { told.add(listener); return () => { told.delete(listener); }; };

/** The list as Studio answered it, kept for every page of the group. */
function keep(list: readonly FilmTimeline[]): void {
  const main = list.find((x) => x.main);
  if (!main) return;
  for (const x of list) groupOf.set(x.id, main.id);
  /* the project's own film first, whatever order an older Studio kept: it is the project's cover */
  groups.set(main.id, list[0] === main ? list : [main, ...list.filter((x) => x !== main)]);
  for (const listener of [...told]) listener();
}
const read = (projectId: string) => { void filmApi.timelines(projectId).then(keep, () => {}); };

/** What counts those who use one thing by its key: made for the first of them, ended with the last. */
function shared<T>(make: (key: string) => { value: T; end: () => void }) {
  const held = new Map<string, { value: T; end: () => void; n: number }>();
  return (key: string): [value: T, release: () => void] => {
    const it = held.get(key) ?? { ...make(key), n: 0 };
    it.n++;
    held.set(key, it);
    return [it.value, () => { if (--it.n === 0) { held.delete(key); it.end(); } }];
  };
}
/* one made or deleted by an agent, or one put in another: the project's own folder says so, read again once for all */
const watchGroup = shared((main) => ({ value: null, end: projectEvents(main, (e) => {
  if (e.type === 'files' && (!e.paths || e.paths.some((path) => path.startsWith('timelines/') || path === 'film.html'))) read(main);
}) }));
/* whose the list told to Studio is: a page's, whichever of its editors said it, taken back when the last of them goes */
const teller = shared(() => { const by = {}; return { value: by, end: () => setPartTabs(null, by) }; });

export interface FilmTimelines {
  /** the project's own first; null until they are read */
  list: readonly FilmTimeline[] | null;
  main: FilmTimeline | null;
  /** the one this page shows */
  shown: FilmTimeline | null;
  /** the list as an answer of Studio's has it now */
  keep: (list: readonly FilmTimeline[]) => void;
  read: () => void;
}

/** The timelines of the project that `projectId` is, or is one of. */
export function useFilmTimelines(projectId: string): FilmTimelines {
  const t = useT();
  const list = React.useSyncExternalStore(subscribe, () => groups.get(groupOf.get(projectId) ?? '') ?? null);
  const main = list?.[0] ?? null;
  const readHere = React.useCallback(() => read(projectId), [projectId]);
  /* read as the page opens, and again brought to the front, for what changed while it was behind (an agent's) */
  const inFront = usePageInFront(projectId);
  React.useEffect(() => { if (inFront || !groupOf.has(projectId)) readHere(); }, [readHere, inFront, projectId]);
  React.useEffect(() => (main ? watchGroup(main.id)[1] : undefined), [main?.id]); // eslint-disable-line react-hooks/exhaustive-deps
  /* said by the page in front only, once its list is read: a page kept behind, or one still reading, says nothing */
  const by = React.useRef<object | null>(null);
  React.useEffect(() => {
    const [mine, release] = teller(projectId);
    by.current = mine;
    return () => { by.current = null; release(); };
  }, [projectId]);
  React.useEffect(() => {
    if (!inFront || !list || !main || !by.current) return;
    setPartTabs({
      owner: main.id, shown: projectId,
      tabs: list.map((x) => ({ id: x.id, label: timelineLabel(t, x), file: x.folder ? `${x.folder}/film.html` : 'film.html' })),
      words: { group: t('plugin.film.timelines.tabs'), all: t('plugin.film.timelines.all'), madeNew: t('plugin.film.timelines.madeNew'), back: t('plugin.film.timelines.back') },
    }, by.current);
  }, [inFront, list, main, projectId, t]);
  /* each kept behind the one shown once laid out: going to it is instant, as it was left (River, 2026-12-02: "不能保留状态吗实现秒切吗") */
  const ids = list ? list.map((x) => x.id).join('\n') : null;
  React.useEffect(() => {
    if (inFront && ids !== null) keepPages(ids.includes('\n') ? ids.split('\n') : []);
  }, [ids, inFront]);
  const shown = list?.find((x) => x.id === projectId) ?? main;
  return { list, main, shown, keep, read: readHere };
}
