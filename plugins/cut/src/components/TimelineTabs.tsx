/**
 * The project's timelines: `+` at the left of the timeline's toolbar makes a new one, blank or a copy of the one shown;
 * with more than one, they are tabs over the timeline. A project of one timeline shows no tabs (River, 2026-12-02: one
 * timeline needs no tabs, only the `+` at the left). Each tab's menu renames it, copies it or deletes it, with what is
 * in it (not to the recycle bin, where it would be one of the person's projects: River, 2026-12-02), asked first
 * unless "Don't ask again" was ticked.
 *
 * None of them is "the main one" to the person (River, 2026-12-04): what is exported or published is the one in front
 * unless another is picked. What a conversation's agent changes is set, not looked at (River, 2026-12-08: clicking a
 * tab switches the preview, it does not take the agent's mark along): the project's own until a tab's menu says
 * "Edit this one", and only that (River, 2026-12-08: not a timeline its turn makes or writes, nor one the person
 * makes; one referenced in a message is only referenced). The first
 * tab is the project's own film, so it is the project's cover: another one dragged to the first place swaps films
 * with it (never while an agent's turn runs in the project, which may be writing either film).
 *
 * The tabs are told to Studio (openfilm/studio setPartTabs), which the app's chat reads too: a turn's footer says which
 * ones it changed. The tabs say what the chat's turns do, from Studio's journal of who wrote what (River, 2026-12-04:
 * marks and actions right on the timeline tabs, then "build all of it"):
 *   · every tab keeps one place for a mark, so none changes its width as the person switches (its name as wide as in
 *     bold too); hovered, a card with every agent there (River, 2026-12-04: tabs changing width as one
 *     switches feel bad: keep each one's place, so switching changes no width);
 *   · only the chat's conversation's own shows (River, 2026-12-08: "other conversations must not affect the current one"): where its turn
 *     writes, its name glinting; what its turn wrote that was not shown since, a dot; hovered, when, and its Undo;
 *   · the one the chat's conversation works on shows its agent's mark, all the time, wherever the person looks
 *     (River, 2026-12-04: mark the timeline the agent is on in its tab, not in the chat,
 *     as the person may browse other timelines while it changes one). Hovered, what a message does there. While its
 *     turn writes, its name's glint says where it is.
 *     Scrolled out of the row, its mark waits at that edge.
 *
 * A timeline is a film of its own in the project (plugins/film/server/timelines.mjs), opened as a project that is a
 * part of this one, as a compound clip's film is. Picking a tab shows it in this page in place of the one shown
 * (showProjectHere): the app's tab, its chat and the media library stay the project's.
 *
 * A timeline goes into another as a clip, as a compound clip does (the design's step three): its tab dragged onto the
 * timeline, landing as a file of the media pane does. It plays
 * that film, so what changes there changes here; double-clicked it is shown. One that holds the timeline shown, at any
 * depth, does not go in (a film in itself never ends).
 */
import * as React from 'react';
import { createPortal } from 'react-dom';
import { Menu as MenuIcon, Plus } from 'lucide-react';
import { filmApi, srcInto, srcOutOf, type FilmTimeline } from '@openfilm/film/page';
import { askChat, holdPart, partsSwapped, clearResourceDrag, dragPicture, factsOfProbe, keepPages, projectEvents, setPartTabs, setResourceDragData, showProjectHere, toast, type PartAgentMark, type PartTabShown, type PartTurn, type ResourceDragItem } from 'openfilm/studio';
import { usePageInFront, usePartTabs, useT } from 'openfilm/studio/react';
import { BrandLogo, CardButton, ConfirmDialog, ContextMenu, POPOVER_CHROME, type ContextMenuEntry } from 'openfilm/studio/ui';
import { ToolButton } from './Timeline';
import { TimelineCopyDialog, type TimelineCopy } from './TimelineCopyDialog';
import { filmOf, holdsTimeline } from '../lib/timeline-nesting';

/** The words of where the chat's conversation is, by its kind (aimHeld, aimHeldHint, …). */
const AIM_WORD = { held: 'Held' } as const;

/** Timelines are numbered with two digits: Timeline 01, Timeline 02 (River, 2026-12-02). */
const numbered = (pattern: string, n: number) => pattern.replace('{n}', String(n).padStart(2, '0'));

/** A timeline's name as its tab says it: the main one never named is the first, "Timeline 01". */
export const timelineLabel = (t: (key: string) => string, timeline: Pick<FilmTimeline, 'main' | 'name'>) =>
  (timeline.main && !timeline.name ? numbered(t('plugin.cut.timelines.defaultName'), 1) : timeline.name);

/**
 * A timeline about to be shown (its tab under the pointer): Studio reads it now, so what it works out of it as it opens
 * (its film settled, its files listed) is done before the tab is pressed. Once a minute at most.
 */
const warmed = new Map<string, number>();
function warm(projectId: string) {
  if (Date.now() - (warmed.get(projectId) ?? 0) < 60_000) return;
  warmed.set(projectId, Date.now());
  const at = `/api/projects/${encodeURIComponent(projectId)}`;
  for (const path of [at, `${at}/files`]) void fetch(path).catch(() => {});
}

/** An agent's mark as the chat draws it, in the text's color; none: the app's own agent, OpenFilm's mark. */
function AgentMark({ mark, size }: { mark?: PartAgentMark; size: number }) {
  if (!mark) return <BrandLogo size={size} />;
  return (
    <svg width={size} height={size} viewBox={mark.viewBox} fill="currentColor" fillRule={mark.evenOdd ? 'evenodd' : undefined} aria-hidden className="block shrink-0">
      {mark.paths.map((p, i) => <path key={i} d={p.d} {...(p.opacity !== undefined ? { fillOpacity: p.opacity } : {})} />)}
    </svg>
  );
}

/** How long, in the plugin's words: under a minute, minutes, hours. */
function span(t: (key: string) => string, ms: number) {
  const minutes = Math.floor(ms / 60_000);
  if (minutes < 1) return t('plugin.cut.timelines.spanSeconds');
  if (minutes < 60) return t('plugin.cut.timelines.spanMinutes').replace('{n}', String(minutes));
  return t('plugin.cut.timelines.spanHours').replace('{n}', String(Math.floor(minutes / 60)));
}
/** How long ago: just now, minutes, hours. */
function ago(t: (key: string) => string, ms: number) {
  const minutes = Math.floor(ms / 60_000);
  if (minutes < 1) return t('plugin.cut.timelines.agoNow');
  if (minutes < 60) return t('plugin.cut.timelines.agoMinutes').replace('{n}', String(minutes));
  return t('plugin.cut.timelines.agoHours').replace('{n}', String(Math.floor(minutes / 60)));
}
/** A conversation's title as the cards quote it. */
const titleOf = (t: (key: string) => string, turn: PartTurn) => t('plugin.cut.timelines.quoted').replace('{name}', turn.title.trim() || t('plugin.cut.timelines.untitled'));

/** The time now, again each `ms` while `on` (a card saying how long ago). */
function useNow(on: boolean, ms = 15_000) {
  const [now, setNow] = React.useState(() => Date.now());
  React.useEffect(() => {
    if (!on) return;
    setNow(Date.now());
    const id = window.setInterval(() => setNow(Date.now()), ms);
    return () => window.clearInterval(id);
  }, [on, ms]);
  return now;
}

/**
 * A card under a tab's mark while the pointer is on the mark or the card (a beat before it shows, a beat before it
 * goes, so the pointer can reach the card's buttons), drawn over the page: the row of tabs scrolls, and would cut it.
 */
function MarkCard({ label, children, card }: { label: string; children: React.ReactNode; card: (close: () => void) => React.ReactNode }) {
  const anchor = React.useRef<HTMLSpanElement>(null);
  const [at, setAt] = React.useState<{ left: number; top: number } | null>(null);
  const timer = React.useRef<number | null>(null);
  const clear = () => { if (timer.current !== null) { window.clearTimeout(timer.current); timer.current = null; } };
  const open = () => {
    clear();
    timer.current = window.setTimeout(() => {
      const box = anchor.current?.getBoundingClientRect();
      if (box) setAt({ left: Math.max(8, Math.min(box.left - 10, window.innerWidth - 328)), top: box.bottom + 8 });
    }, at ? 0 : 280);
  };
  const close = () => { clear(); timer.current = window.setTimeout(() => setAt(null), 160); };
  React.useEffect(() => clear, []);
  return (
    <>
      <span ref={anchor} role="img" aria-label={label} onPointerEnter={open} onPointerLeave={close} className="flex shrink-0 items-center">{children}</span>
      {at ? createPortal(
        <div role="dialog" aria-label={label} onPointerEnter={open} onPointerLeave={close}
          style={{ ...POPOVER_CHROME, position: 'fixed', left: at.left, top: at.top, zIndex: 10000 }}
          className="flex w-max min-w-[240px] max-w-[320px] flex-col gap-2 px-3 py-2.5 text-[12.5px] font-normal text-[var(--text)]">
          {card(() => { clear(); setAt(null); })}
        </div>,
        document.body,
      ) : null}
    </>
  );
}
/*
 * A project's timelines as every page of it has them: the pages of its timelines kept in the window (openfilm/studio
 * keepPages) each draw the tabs, and a page brought to the front shows them as the last change left them, in the same
 * order (River, 2026-12-02: "他们的位置怎么乱跑啊"). By the id of the project's own (main) timeline, which stays its own.
 */
const groups = new Map<string, FilmTimeline[]>();
/* A tab's menu can copy a different timeline than the one in front. Finish those editors' pending writes too. */
const settleEditors = new Map<string, () => Promise<void>>();
const groupsTold = new Set<() => void>();
/** Closed tabs, shared by the project's views for this editor session. */
const closedByGroup = new Map<string, ReadonlySet<string>>();
function setClosedTabs(group: string, closed: ReadonlySet<string>) {
  if (closed.size) closedByGroup.set(group, closed);
  else closedByGroup.delete(group);
  for (const listener of [...groupsTold]) listener();
}
/** The list of the group a page is in (`groupOf`: any timeline id of it → its main one's), kept and told. */
const groupOf = new Map<string, string>();
function keepGroup(list: FilmTimeline[]) {
  const main = list.find((x) => x.main);
  if (!main) return;
  for (const x of list) groupOf.set(x.id, main.id);
  groups.set(main.id, list);
  for (const listener of [...groupsTold]) listener();
}
const subscribeGroups = (listener: () => void) => { groupsTold.add(listener); return () => { groupsTold.delete(listener); }; };

/** Where "Don't ask again" for deleting a timeline is kept: this computer's, as the timeline's other switches are. */
const DELETE_ASK = 'openfilm.cut.timelines.deleteAsk';
const deleteAsks = () => { try { return localStorage.getItem(DELETE_ASK) !== 'no'; } catch { return true; } };

/** A name for a new one none of `taken` has: `pattern` with {n} the first number free from `from` up. */
export function freeTimelineName(pattern: string, taken: readonly string[], from: number): string {
  for (let n = from; ; n++) {
    const name = numbered(pattern, n);
    if (!taken.includes(name)) return name;
  }
}


/** A timeline as a file of the media pane, for the timeline to take (a drag, Insert). */
export type TimelineItem = ResourceDragItem & { dir: string; size: number; mtimeMs: number };

/** What the editor has of the project's timelines (useTimelines). */
export interface Timelines {
  /** the toolbar's `+`, with its menu and the delete's confirmation */
  plus: React.ReactNode;
  /** the row of tabs over the timeline; null while there is one timeline only */
  tabs: React.ReactNode;
  /** the timeline a clip's source plays (another of the project's, held as a clip), else null */
  nestedOf: (src: string | undefined) => FilmTimeline | null;
  /** every timeline, in the tabs' order, while there are two or more (what Export may make of each); else [] */
  all: ReadonlyArray<{ id: string; label: string }>;
}

/** The project's timelines for the editor. */
export function useTimelines(projectId: string, onError: (message: string) => void, settle: () => Promise<void>): Timelines {
  const t = useT();
  /* the group's list, shared by its pages (keepGroup); null until this page's first read */
  const kept = React.useSyncExternalStore(subscribeGroups, () => {
    const group = groupOf.get(projectId);
    return group ? groups.get(group) ?? null : null;
  });
  /* the project's own film first, whatever order an older Studio kept: it is the project's cover */
  const list = React.useMemo(() => (kept && kept[0] && !kept[0].main ? [...kept.filter((x) => x.main), ...kept.filter((x) => !x.main)] : kept), [kept]);
  const setList = React.useCallback((next: FilmTimeline[] | null) => { if (next) keepGroup(next); }, []);
  const [menu, setMenu] = React.useState<{ x: number; y: number; items: ContextMenuEntry[] } | null>(null);
  const [renaming, setRenaming] = React.useState<string | null>(null);
  const [deleting, setDeleting] = React.useState<FilmTimeline | null>(null);
  const [copy, setCopy] = React.useState<TimelineCopy | null>(null);
  React.useEffect(() => {
    settleEditors.set(projectId, settle);
    return () => { settleEditors.delete(projectId); };
  }, [projectId, settle]);
  const [askAgain, setAskAgain] = React.useState(true);
  /* a tab dragged along the row (its folder), and where it would go (its place among the tabs) */
  const [dragging, setDragging] = React.useState<string | null>(null);
  const [dropAt, setDropAt] = React.useState<number | null>(null);
  /* each timeline's length and frame as the one shown would play it (its film probed), by its src from there, for a drag
     to draw it */
  const [facts, setFacts] = React.useState<ReadonlyMap<string, TimelineItem>>(new Map());
  const failed = React.useCallback((e: unknown) => onError(e instanceof Error ? e.message : String(e)), [onError]);
  const load = React.useCallback(() => { void filmApi.timelines(projectId).then(setList, () => {}); }, [projectId, setList]);
  React.useEffect(load, [load]);
  const main = list?.find((x) => x.main) ?? null;
  const shown = list ? list.find((x) => x.id === projectId) ?? main : null;
  const closed = React.useSyncExternalStore(subscribeGroups, () => main ? closedByGroup.get(main.id) : undefined);
  const visible = React.useMemo(() => list?.filter((x) => x.id === shown?.id || !closed?.has(x.id)) ?? [], [list, closed, shown]);
  /* one made or deleted outside the editor (an agent's), or one put in another: the project's own folder says so */
  React.useEffect(() => (main ? projectEvents(main.id, (e) => {
    if (e.type === 'files' && (!e.paths || e.paths.some((path) => path.startsWith('timelines/') || path === 'film.html'))) load();
  }) : undefined), [main?.id, load]); // eslint-disable-line react-hooks/exhaustive-deps
  /** A timeline's film as the shown one names it, for a clip of it. */
  const srcFor = React.useCallback((timeline: FilmTimeline) => (shown?.folder ? srcInto(filmOf(timeline.folder), shown.folder) : filmOf(timeline.folder)), [shown?.folder]);
  const nestedOf = React.useCallback((src: string | undefined) => {
    if (!list || !shown || !src) return null;
    let path = src.replace(/[#?].*$/, '');
    try { path = decodeURI(path); } catch { /* as written */ }
    if (!/(^|\/)film\.html$/.test(path) || !path.includes('/') && shown.folder === '') return null;
    const at = srcOutOf(path, shown.folder);
    return list.find((x) => filmOf(x.folder) === at && x.folder !== shown.folder) ?? null;
  }, [list, shown]);
  /* the project's timelines kept in the window, each behind the one shown once laid out (openfilm/studio keepPages):
     going from one to another is instant, each as it was left (River, 2026-12-02: "不能保留状态吗实现秒切吗") */
  const ids = list ? list.map((x) => x.id).join('\n') : null;
  /* said by the page in front only, once its list is read (a page kept behind, or one still reading, says nothing) */
  const inFront = usePageInFront(projectId);
  React.useEffect(() => {
    if (!inFront || !main) return;
    const dropped = (event: Event) => {
      const detail = (event as CustomEvent).detail;
      if (detail?.projectId !== projectId || !detail.targetId || detail.targetId === main.id) return;
      const timeline = list?.find(item => item.folder === detail.folder);
      if (timeline) setCopy({ timeline, targetId: detail.targetId });
    };
    window.addEventListener('openfilm:copy-timeline-to', dropped);
    return () => window.removeEventListener('openfilm:copy-timeline-to', dropped);
  }, [inFront, projectId, main, list]);
  React.useEffect(() => {
    if (!inFront || !main) return;
    const hidden = closedByGroup.get(main.id);
    if (hidden?.has(projectId)) setClosedTabs(main.id, new Set([...hidden].filter((id) => id !== projectId)));
  }, [inFront, main?.id, projectId]); // eslint-disable-line react-hooks/exhaustive-deps
  /* the tab row: the edge mark below reads it; a wheel turned over it scrolls it along, and brought to the front it
     shows its selected tab (#595) */
  const rowRef = React.useRef<HTMLDivElement>(null);
  const attachTabRow = React.useCallback((row: HTMLDivElement | null) => {
    rowRef.current = row;
    if (!row) return;
    // Each timeline has its own tab row, so the one coming to the front may still be scrolled away from its selection.
    if (inFront) row.querySelector('[data-on]')?.scrollIntoView({ block: 'nearest', inline: 'nearest' });
    const wheel = (event: WheelEvent) => {
      const { ctrlKey, metaKey, shiftKey, deltaMode, deltaX, deltaY } = event;
      if (ctrlKey || metaKey || shiftKey || Math.abs(deltaX) >= Math.abs(deltaY) || row.scrollWidth <= row.clientWidth) return;
      const scale = deltaMode === WheelEvent.DOM_DELTA_LINE ? 16 : deltaMode === WheelEvent.DOM_DELTA_PAGE ? row.clientWidth : 1;
      event.preventDefault();
      row.scrollLeft += deltaY * scale;
    };
    row.addEventListener('wheel', wheel, { passive: false });
    return () => { row.removeEventListener('wheel', wheel); rowRef.current = null; };
  }, [inFront]);
  /* brought to the front: read again, for what changed while it was behind (an agent's timeline) */
  React.useEffect(() => { if (inFront) load(); }, [inFront, load]);
  /* the tabs told to Studio by the page in front (the chat reads them: which one a message changes), and what an
     agent's turns do to each, as Studio sees the files change */
  const [partToken] = React.useState(() => ({}));
  React.useEffect(() => {
    if (!inFront || !list || !main) return;
    setPartTabs({
      owner: main.id, shown: projectId,
      tabs: list.map((x) => ({ id: x.id, label: timelineLabel(t, x), file: filmOf(x.folder) })),
      words: { group: t('plugin.cut.timelines.tabs'), all: t('plugin.cut.timelines.all'), madeNew: t('plugin.cut.timelines.madeNew'), back: t('plugin.cut.timelines.back') },
    }, partToken);
  }, [inFront, list, main, projectId, partToken, t]);
  React.useEffect(() => () => setPartTabs(null, partToken), [partToken]);
  const parts = usePartTabs();
  const ours = Boolean(parts && main && parts.owner === main.id);
  const partOf = (timeline: FilmTimeline): PartTabShown | undefined => (ours ? parts!.tabs.find((x) => x.id === timeline.id) : undefined);
  const working = Boolean(ours && parts!.working);
  /* the chat takes a tab's asks (in the app; Studio in a browser has none) */
  const chat = Boolean(ours && parts!.chat);
  /* the agent of the conversation in the chat, at the tabs marked `aim` */
  const aimBy = ours ? parts!.aimBy : undefined;
  /* the chat's conversation's turn runs (it writes a tab, or the one it is for) */
  const ownRunning = Boolean(aimBy && parts!.tabs.some((x) => x.writers?.some((turn) => turn.conversation === aimBy.conversation)));
  /* which edge of the row the conversation's tab is past, scrolled out of it */
  const [away, setAway] = React.useState<'left' | 'right' | null>(null);
  const aimKey = ours ? parts!.tabs.filter((x) => x.aim === 'held').map((x) => x.id).join('\n') : '';
  React.useEffect(() => {
    const row = rowRef.current;
    if (!row || !aimKey) { setAway(null); return; }
    const check = () => {
      const box = row.getBoundingClientRect();
      const marked = [...row.querySelectorAll<HTMLElement>('[data-aim=held]')].map((el) => el.getBoundingClientRect());
      if (!marked.length || marked.some((r) => r.right > box.left + 12 && r.left < box.right - 12)) { setAway(null); return; }
      setAway(marked[0]!.right <= box.left + 12 ? 'left' : 'right');
    };
    check();
    row.addEventListener('scroll', check, { passive: true });
    const sizes = new ResizeObserver(check);
    sizes.observe(row);
    return () => { row.removeEventListener('scroll', check); sizes.disconnect(); };
  }, [aimKey, visible]);
  const marked = ours && parts!.tabs.some((x) => x.writers?.length || x.changed);
  const now = useNow(marked);
  React.useEffect(() => {
    if (!inFront || ids === null) return;
    keepPages(ids.includes('\n') ? ids.split('\n') : []);
  }, [ids, inFront]);
  /** Whether a timeline can go into the one shown: not it, nor one that holds it. */
  const nestable = React.useCallback((timeline: FilmTimeline) => Boolean(list && shown) && !holdsTimeline(list!, timeline.folder, shown!.folder), [list, shown]);
  /* the lengths of those that can go in, asked once each list (Studio keeps a page's facts) */
  React.useEffect(() => {
    if (!list || !shown || list.length < 2) return;
    let live = true;
    for (const timeline of list) {
      if (!nestable(timeline)) continue;
      const src = srcFor(timeline);
      void fetch(`/api/projects/${encodeURIComponent(projectId)}/media?what=probe&path=${encodeURIComponent(src)}`).then((r) => (r.ok ? r.json() : null), () => null).then((probe) => {
        if (!live || !probe) return;
        const item: TimelineItem = { path: src, name: timelineLabel(t, timeline), kind: 'mg', dir: '', size: 0, mtimeMs: 0, ...factsOfProbe(probe) };
        setFacts((was) => new Map(was).set(src, item));
      });
    }
    return () => { live = false; };
  }, [list, shown, projectId, nestable, srcFor]); // eslint-disable-line react-hooks/exhaustive-deps
  /* every timeline by id and name, the same array while they stay the same (Export ticks them; its tray follows them) */
  const allKey = list && list.length > 1 ? JSON.stringify(list.map((x) => [x.id, timelineLabel(t, x)])) : '';
  const all = React.useMemo(() => (allKey ? (JSON.parse(allKey) as Array<[string, string]>).map(([id, label]) => ({ id, label })) : []), [allKey]);
  if (!list || !main || !shown) return { plus: null, tabs: null, nestedOf, all };
  const names = list.map((x) => timelineLabel(t, x));
  const show = (timeline: FilmTimeline) => { if (timeline.id !== projectId) showProjectHere(timeline.id); };
  const reopen = (timeline: FilmTimeline) => {
    setClosedTabs(main.id, new Set([...(closedByGroup.get(main.id) ?? [])].filter((id) => id !== timeline.id)));
    show(timeline);
  };
  const closeTabs = (targets: readonly FilmTimeline[], keep: FilmTimeline) => {
    if (!targets.length) return;
    const closedIds = new Set(closedByGroup.get(main.id));
    for (const timeline of targets) closedIds.add(timeline.id);
    setClosedTabs(main.id, closedIds);
    if (targets.some((timeline) => timeline.id === projectId)) void showProjectHere(keep.id).catch(failed);
  };

  /* a new one: blank, "Timeline 3" (the first number free); a copy, "<its name> copy" (then numbered) */
  const make = async (from: FilmTimeline | null) => {
    const copy = from ? t('plugin.cut.timelines.copyName').replace('{name}', timelineLabel(t, from)) : '';
    const name = !from ? freeTimelineName(t('plugin.cut.timelines.defaultName'), names, list.length + 1)
      : names.includes(copy) ? freeTimelineName(`${copy} {n}`, names, 2) : copy;
    try {
      const done = await filmApi.newTimeline(projectId, name, from ? from.folder : null);
      setList(done.timelines);
      if (done.made) showProjectHere(done.made.id);
    } catch (e) { failed(e); }
  };
  const rename = async (timeline: FilmTimeline, name: string) => {
    setRenaming(null);
    const clean = name.trim();
    if (!clean || clean === timelineLabel(t, timeline)) return;
    try { setList(await filmApi.renameTimeline(projectId, timeline.folder, clean)); } catch (e) { failed(e); }
  };
  /* `timeline`'s film made the project's own (the first tab, its cover): the two films swap folders, each tab staying
     under its name (filmApi.mainTimeline), then the project's own put first. Not while an agent's turn runs: it may be
     writing either film by its path. The film shown is shown on in the folder it went to. Returns the list after. */
  const makeFirst = async (timeline: FilmTimeline): Promise<FilmTimeline[] | null> => {
    if (working) { toast(t('plugin.cut.timelines.busySwap')); return null; }
    const swapped = await filmApi.mainTimeline(projectId, timeline.folder, main.name ? undefined : timelineLabel(t, main));
    /* each conversation's timeline, and its marks, go with the film */
    partsSwapped(main.id, timeline.id, main.id);
    const order = ['', ...swapped.filter((x) => !x.main).map((x) => x.folder)];
    const after = await filmApi.orderTimelines(projectId, order);
    setList(after);
    if (timeline.id === projectId) void showProjectHere(main.id);
    else if (main.id === projectId) void showProjectHere(timeline.id);
    return after;
  };
  const remove = async (timeline: FilmTimeline) => {
    setDeleting(null);
    try {
      /* the first one is the project's own film: the next one's film takes its place first, and the folder the first
         one's film went to is deleted */
      let gone = timeline;
      if (timeline.main) {
        const next = list.find((x) => !x.main);
        if (!next) return;
        if (working) { toast(t('plugin.cut.timelines.busySwap')); return; }
        const after = await makeFirst(next);
        gone = after?.find((x) => x.folder === next.folder) ?? next;
        if (!after) return;
      }
      /* the one shown first leaves the page, so its project going is not the page's */
      const first = list.find((x) => x.main) ?? main;
      if (gone.id === projectId || (timeline.main && timeline.id === projectId)) await showProjectHere(first.id);
      setList(await filmApi.deleteTimeline(main.id, gone.folder));
    } catch (e) { failed(e); }
  };

  /** A timeline as a file the timeline takes (its length probed), for a drag; null until probed. */
  const asItem = (timeline: FilmTimeline) => (nestable(timeline) ? facts.get(srcFor(timeline)) ?? null : null);
  /* a tab's menu: the chat's conversation to work on it; then a reference to it in the message, new, rename, copy,
     delete (River, 2026-12-08: putting it into the timeline shown is a tab dragged there, no line of the menu) */
  const tabMenu = (timeline: FilmTimeline, at: { x: number; y: number }) => {
    const index = visible.findIndex((tab) => tab.id === timeline.id);
    const left = visible.slice(0, index);
    const right = visible.slice(index + 1);
    const others = [...left, ...right];
    setMenu({ x: at.x, y: at.y, items: [
      /* where the chat's conversation works from now on (only this and what its turns write move it: a tab clicked is
         only looked at, one referenced in a message only referenced: River, 2026-12-08) */
      ...(chat && aimBy && main && partOf(timeline)?.aim !== 'held' ? [
        /* the agent of the chat's conversation before it (River, 2026-12-08); grey while its turn runs: what it changes
           stays where it is until it ends */
        { id: 'hold', label: t('plugin.cut.timelines.hold'), icon: <AgentMark mark={aimBy.mark} size={16} />,
          ...(ownRunning ? { disabled: true, hint: t('plugin.cut.timelines.holdBusy').replaceAll('{agent}', aimBy.agent) } : {}),
          onSelect: () => holdPart(main.id, aimBy.conversation, timeline.id) },
        { id: 'sep-hold', separator: true as const },
      ] : []),
      ...(chat ? [{ id: 'mention', label: t('plugin.cut.timelines.mention'), onSelect: () => askChat({ kind: 'mention', part: timeline.id }) }] : []),
      { id: 'new', label: t('plugin.cut.timelines.newItem'), onSelect: () => void make(null) },
      { id: 'rename', label: t('plugin.cut.timelines.rename'), onSelect: () => setRenaming(timeline.folder) },
      { id: 'duplicate', label: t('plugin.cut.timelines.duplicate'), onSelect: () => void make(timeline) },
      { id: 'copy-to', label: t('plugin.cut.timelines.copyTo'), onSelect: () => setCopy({ timeline }) },
      { id: 'sep-close', separator: true },
      { id: 'close-right', label: t('plugin.cut.timelines.closeRight'), disabled: !right.length, onSelect: () => closeTabs(right, timeline) },
      { id: 'close-others', label: t('plugin.cut.timelines.closeOthers'), disabled: !others.length, onSelect: () => closeTabs(others, timeline) },
      { id: 'close-left', label: t('plugin.cut.timelines.closeLeft'), disabled: !left.length, onSelect: () => closeTabs(left, timeline) },
      { id: 'sep-delete', separator: true },
      { id: 'delete', label: t('plugin.cut.timelines.delete'),
        onSelect: () => { if (deleteAsks()) { setAskAgain(true); setDeleting(timeline); } else void remove(timeline); } },
    ] });
  };
  /** The tabs in a new order: `folder` put at place `at`, kept for the project. The first place is the project's own
      film's: one put there takes its place (makeFirst); the first one itself stays first (another is put there). */
  const reorder = async (folder: string, at: number) => {
    const from = list.findIndex((x) => x.folder === folder);
    if (from < 0) return;
    const to = Math.max(0, Math.min(list.length - 1, at - (from < at ? 1 : 0)));
    if (to === from) return;
    if (from === 0) return;
    if (to === 0) { try { await makeFirst(list[from]!); } catch (e) { failed(e); load(); } return; }
    const next = [...list];
    const [moved] = next.splice(from, 1);
    next.splice(to, 0, moved!);
    setList(next);
    try { setList(await filmApi.orderTimelines(projectId, next.map((x) => x.folder))); } catch (e) { failed(e); load(); }
  };
  /** Where a tab dragged at `x` would go: before the first tab whose middle is right of it, else last. */
  const placeAt = (row: HTMLElement, x: number) => {
    const boxes = [...row.querySelectorAll<HTMLElement>('[data-timeline-tab]')].map((el) => el.getBoundingClientRect());
    const at = boxes.findIndex((b) => x < b.left + b.width / 2);
    return at < 0 ? boxes.length : at;
  };
  const newMenu = (at: HTMLElement) => {
    const box = at.getBoundingClientRect();
    const hidden = list.filter((timeline) => timeline.id !== shown.id && closed?.has(timeline.id));
    setMenu({ x: box.left, y: box.bottom + 4, items: [
      { id: 'blank', label: t('plugin.cut.timelines.newBlank'), onSelect: () => void make(null) },
      { id: 'copy', label: t('plugin.cut.timelines.newCopy'), onSelect: () => void make(shown) },
      { id: 'copy-to', label: t('plugin.cut.timelines.copyTo'), onSelect: () => setCopy({ timeline: shown }) },
      { id: 'import', label: t('plugin.cut.timelines.importFrom'), onSelect: () => setCopy({}) },
      ...(hidden.length ? [{
        id: 'reopen', label: t('plugin.cut.timelines.reopen'),
        submenu: hidden.map((timeline) => ({ id: timeline.id, label: timelineLabel(t, timeline), onSelect: () => reopen(timeline) })),
      }] : []),
    ] });
  };

  const plus = (
    <>
      {/* one of the toolbar's buttons, drawn as the others are (bright: it can be pressed) */}
      <span data-timeline-new="" className="contents">
        <ToolButton label={t('plugin.cut.timelines.new')} onClick={(e) => newMenu(e.currentTarget)}>
          <Plus size={16} />
        </ToolButton>
      </span>
      {menu ? <ContextMenu x={menu.x} y={menu.y} items={menu.items} onClose={() => setMenu(null)} /> : null}
      {copy && <TimelineCopyDialog request={copy} mainId={main.id} labelOf={timeline => timelineLabel(t, timeline)}
        onCancel={() => setCopy(null)} onCopy={async (other, source, name) => {
          await Promise.all(list.map(item => settleEditors.get(item.id)?.()));
          const result = await filmApi.copyTimeline(copy.timeline ? other.id : main.id, copy.timeline ? main.id : other.id, source.folder, name);
          setCopy(null);
          if (copy.timeline) toast(t('plugin.cut.timelines.copiedTo').replace('{project}', other.name));
          else {
            setList(result.timelines);
            if (result.made) void showProjectHere(result.made.id).catch(failed);
          }
        }} />}
      <ConfirmDialog open={deleting !== null} danger
        title={deleting ? t('plugin.cut.timelines.deleteTitle').replace('{name}', timelineLabel(t, deleting)) : ''}
        description={deleting ? [t('plugin.cut.timelines.deleteBody'), ...(() => {
          /* held as a clip in others: said, since they show it missing then */
          const holders = list.filter((x) => x.nests.includes(deleting.folder)).map((x) => t('plugin.cut.timelines.quoted').replace('{name}', timelineLabel(t, x)));
          return holders.length ? [t('plugin.cut.timelines.deleteHeld').replace('{names}', holders.join(' '))] : [];
        })()].join(' ') : ''} confirmLabel={t('plugin.cut.timelines.deleteConfirm')}
        aside={(
          <label className="flex cursor-pointer select-none items-center gap-2 text-[12.5px] text-[var(--text-muted)]">
            <input type="checkbox" checked={!askAgain} onChange={(e) => setAskAgain(!e.currentTarget.checked)} className="h-3.5 w-3.5 accent-[var(--accent)]" />
            {t('plugin.cut.timelines.dontAskAgain')}
          </label>
        )}
        onConfirm={() => {
          if (!deleting) return;
          if (!askAgain) { try { localStorage.setItem(DELETE_ASK, 'no'); } catch { /* asked again next time */ } }
          void remove(deleting);
        }} onCancel={() => setDeleting(null)} />
    </>
  );
  /* the tabs: no ground of their own, square lines between them and under the row (River, 2026-12-02), the one
     shown in white with its menu, the project's own first; dragged along the row they take another place (the first
     one's: makeFirst), dragged onto the timeline one goes in as a clip */
  /* the conversation's tab scrolled out of the row: its agent's mark at that edge, which brings it back */
  const awayMark = aimBy ? (
    <button type="button" data-timeline-away={away ?? undefined} title={t('plugin.cut.timelines.away').replace('{agent}', aimBy.agent)}
      aria-label={t('plugin.cut.timelines.away').replace('{agent}', aimBy.agent)}
      onClick={() => rowRef.current?.querySelector('[data-aim=held]')?.scrollIntoView({ inline: 'nearest', block: 'nearest', behavior: 'smooth' })}
      className={`sticky z-[1] flex shrink-0 items-center gap-0.5 bg-[var(--bg-panel)] px-2 text-[var(--text)] hover:text-[var(--accent)] ${away === 'left' ? 'left-0 border-r' : 'right-0 ml-auto border-l'} border-[var(--border)]`}>
      {away === 'left' ? <span aria-hidden className="text-[var(--text-muted)]">‹</span> : null}
      <AgentMark mark={aimBy.mark} size={12} />
      {away === 'right' ? <span aria-hidden className="text-[var(--text-muted)]">›</span> : null}
    </button>
  ) : null;
  const tabs = list.length < 2 ? null : (
    <div role="tablist" aria-label={t('plugin.cut.timelines.tabs')} data-timeline-tabs="" ref={attachTabRow}
      className="relative flex h-[34px] shrink-0 items-stretch overflow-x-auto border-b border-[var(--border)] [scrollbar-width:none]"
      onDragOver={(e) => {
        if (dragging === null) return;
        e.preventDefault();
        e.dataTransfer.dropEffect = 'move';
        const at = placeAt(e.currentTarget, e.clientX);
        if (at !== dropAt) setDropAt(at);
      }}
      onDragLeave={(e) => { if (!e.currentTarget.contains(e.relatedTarget as Node | null)) setDropAt(null); }}
      onDrop={(e) => {
        if (dragging === null || dropAt === null) return;
        e.preventDefault();
        const before = visible[dropAt];
        void reorder(dragging, before ? list.indexOf(before) : list.length);
        setDragging(null); setDropAt(null);
      }}>
      {away === 'left' ? awayMark : null}
      {visible.map((timeline, index) => {
        const on = timeline.id === shown.id;
        const label = timelineLabel(t, timeline);
        const part = partOf(timeline);
        /* the chat's conversation's turn writes it: its name glints (another's, a grey dot alone) */
        const ownWriting = Boolean(aimBy && part?.writers?.some((turn) => turn.conversation === aimBy.conversation));
        return (
          <div key={timeline.folder || 'main'} data-timeline-tab={timeline.folder} data-on={on || undefined} data-main={timeline.main || undefined}
            /* any moves along the row (to the first place, it becomes the project's own), and one that can go into the
               timeline shown goes in as a clip when let go there, landing as a file of the media pane does */
            draggable={renaming !== timeline.folder}
            onDragStart={(e) => {
              setDragging(timeline.folder);
              e.dataTransfer.effectAllowed = 'copyMove';
              e.dataTransfer.setData('application/x-openfilm-timeline', timeline.folder);
              e.dataTransfer.setData('application/x-openfilm-timeline-copy', JSON.stringify({ projectId, folder: timeline.folder }));
              const item = asItem(timeline);
              if (item) { setResourceDragData(e.dataTransfer, item); dragPicture(e); }
            }}
            onDragEnd={() => { clearResourceDrag(); setDragging(null); setDropAt(null); }}
            onPointerEnter={() => { if (!on) warm(timeline.id); }}
            onContextMenu={(e) => { e.preventDefault(); tabMenu(timeline, { x: e.clientX, y: e.clientY }); }}
            /* the whole tab shows its timeline (the pin, the room around the name), not its name alone; its menu and a
               name being typed keep their own clicks */
            onClick={(e) => {
              if (renaming === timeline.folder || (e.target as Element).closest('[data-timeline-menu]')) return;
              show(timeline);
            }}
            data-aim={part?.aim}
            className={`group relative flex shrink-0 cursor-default items-center gap-1.5 border-r border-[var(--border)] pl-3 pr-1.5 text-[13px] transition-colors ${
              on ? 'font-semibold text-[var(--text)]' : 'text-[var(--text-faint)] hover:text-[var(--text-muted)]'} ${dragging === timeline.folder ? 'opacity-50' : ''}`}>
            {/* where the chat's conversation is, its agent's mark alone (no line under it: River, 2026-12-04, a highlight
                and an underline both, the underline not needed at all) */}
            {dropAt === index ? <span aria-hidden className="absolute -left-[1px] top-1.5 bottom-1.5 w-[2px] bg-[var(--accent)]" /> : null}
            {/* one place for the mark, kept on every tab whether it has one or not, so no tab changes its width as the
               person switches (River, 2026-12-04: keep each tab's place, so switching changes no width). What is
               there is the chat's conversation's alone (River, 2026-12-08: "other conversations must not affect the current
               one… the icons are things only the current conversation has"): its agent's mark where it works (its name glinting while its turn writes there),
               a dot for what its turn changed there, not seen since; hovered, what that means, and its Undo */}
            {chat ? (() => {
              const own = aimBy ? part?.writers?.find((turn) => turn.conversation === aimBy.conversation) : undefined;
              const changed = aimBy && part?.changed?.turn.conversation === aimBy.conversation ? part.changed : undefined;
              const aimWord = part?.aim && aimBy ? AIM_WORD[part.aim] : null;
              if (!own && !aimWord && !changed) return <span aria-hidden data-timeline-slot="" className="h-4 w-4 shrink-0" />;
              const aimSays = aimWord ? t(`plugin.cut.timelines.aim${aimWord}`) : '';
              const label = own ? t('plugin.cut.timelines.writingBy').replace('{agent}', own.agent)
                : aimWord ? `${aimBy!.agent} · ${aimSays}` : t('plugin.cut.timelines.unseen');
              return (
                <MarkCard label={label} card={(close) => (
                  <div className="flex flex-col gap-2.5 [&>*+*]:border-t [&>*+*]:border-[var(--border)] [&>*+*]:pt-2.5">
                    {own ? (
                      <div className="flex flex-col gap-1.5">
                        <div className="flex items-center gap-2 font-medium"><AgentMark mark={own.mark} size={14} /><span>{t('plugin.cut.timelines.writingBy').replace('{agent}', own.agent)}</span></div>
                        <div className="text-[var(--text-muted)]">{t('plugin.cut.timelines.writingFor').replace('{title}', titleOf(t, own)).replace('{time}', span(t, now - own.at))}</div>
                      </div>
                    ) : aimWord ? (
                      <div className="flex flex-col gap-1.5">
                        <div className="flex items-center gap-2 font-medium"><AgentMark mark={aimBy!.mark} size={14} /><span>{aimBy!.agent}</span></div>
                        <div>{aimSays}</div>
                        <div className="text-[var(--text-muted)]">{t(`plugin.cut.timelines.aim${aimWord}Hint`).replaceAll('{agent}', aimBy!.agent)}</div>
                      </div>
                    ) : null}
                    {changed ? (
                      <div className="flex flex-col gap-1.5">
                        <div>{t('plugin.cut.timelines.changedBy').replace('{title}', titleOf(t, changed.turn))}</div>
                        <div className="-mt-1 text-[var(--text-muted)]">{ago(t, now - changed.at)}</div>
                        {/* only a conversation's last turn is undone (River, 2026-12-04: only the latest message has an Undo button) */}
                        {changed.latest ? (
                          <div className="flex items-center gap-2">
                            <CardButton onClick={() => { close(); askChat({ kind: 'undo', turn: changed.turn.turn, conversation: changed.turn.conversation }); }}>{t('plugin.cut.timelines.undoChange')}</CardButton>
                          </div>
                        ) : null}
                      </div>
                    ) : null}
                  </div>
                )}>
                  <span data-timeline-slot="" className="relative flex h-4 w-4 shrink-0 items-center justify-center">
                    {/* on the one timeline the conversation is at alone (River, 2026-12-08: one icon for a conversation) */}
                    {aimWord ? (
                      <span data-timeline-state={own ? 'writing' : 'aim'} className="flex h-4 w-4 items-center justify-center text-[var(--text)]">
                        <AgentMark mark={aimBy!.mark} size={12} />
                      </span>
                    ) : null}
                    {changed ? (
                      <span data-timeline-state="unseen" aria-hidden className={aimWord
                        ? 'absolute -right-[3px] -top-[2px] h-[7px] w-[7px] rounded-full border-[1.5px] border-[var(--bg-panel)] bg-[var(--accent)]'
                        : 'h-[6px] w-[6px] rounded-full bg-[var(--accent)]'} />
                    ) : null}
                  </span>
                </MarkCard>
              );
            })() : null}
            {renaming === timeline.folder ? (
              <input autoFocus defaultValue={label} aria-label={t('plugin.cut.timelines.nameLabel')} maxLength={40}
                className="h-[22px] w-[128px] rounded-[4px] border border-[var(--accent)] bg-[var(--bg-field)] px-1.5 text-[12.5px] font-normal text-[var(--text)] outline-none"
                onFocus={(e) => e.currentTarget.select()}
                onBlur={(e) => void rename(timeline, e.currentTarget.value)}
                onKeyDown={(e) => {
                  if (e.key === 'Enter' && !e.nativeEvent.isComposing) { e.preventDefault(); e.currentTarget.blur(); }
                  else if (e.key === 'Escape') { e.preventDefault(); e.stopPropagation(); setRenaming(null); }
                  e.stopPropagation();
                }} />
            ) : (
              /* its name as wide as it is in bold, the one shown's, whichever is shown; a glint sweeps across it while the
                 chat's conversation's agent writes it, as across the chat's line of what it does now (globals.css .text-sweep) */
              <button type="button" role="tab" aria-selected={on} title={timeline.main ? `${label} · ${t('plugin.cut.timelines.firstHelp')}` : label} onDoubleClick={() => setRenaming(timeline.folder)}
                className="inline-grid max-w-[180px] grid-cols-1 py-1 text-left outline-none focus-visible:underline">
                <span data-timeline-label={ownWriting ? 'writing' : undefined} className={`col-start-1 row-start-1 min-w-0 truncate ${ownWriting ? 'text-sweep' : ''}`}>{label}</span>
                <span aria-hidden className="invisible col-start-1 row-start-1 min-w-0 truncate font-semibold">{label}</span>
              </button>
            )}
            <button type="button" aria-label={`${t('plugin.cut.timelines.menu')} · ${label}`} aria-haspopup="menu" data-timeline-menu={timeline.folder}
              onClick={(e) => { const box = e.currentTarget.getBoundingClientRect(); tabMenu(timeline, { x: box.left, y: box.bottom + 4 }); }}
              className={`flex h-[22px] w-[22px] shrink-0 items-center justify-center rounded-[5px] text-[var(--text-muted)] hover:bg-[var(--bg-hover)] hover:text-[var(--text)] ${on ? '' : 'opacity-0 group-hover:opacity-100 focus-visible:opacity-100'}`}>
              <MenuIcon size={15} strokeWidth={1.8} />
            </button>
          </div>
        );
      })}
      {dropAt === visible.length ? <span aria-hidden className="relative -ml-[1px] my-1.5 w-[2px] shrink-0 bg-[var(--accent)]" /> : null}
      {away === 'right' ? awayMark : null}
    </div>
  );
  return { plus, tabs, nestedOf, all };
}
