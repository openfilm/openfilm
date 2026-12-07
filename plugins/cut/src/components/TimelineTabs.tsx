/**
 * The project's timelines, as video editors keep them: `+` at the left of the timeline's toolbar makes a new one,
 * blank or a copy of the one shown; with more than one, they are tabs over the timeline, the main one first (its
 * star: what is exported, shared and published unless another is picked). A project of one timeline shows no tabs
 * (River, 2026-12-02: one timeline needs no tabs, only the `+` at the left). Each tab's menu renames it, copies it,
 * makes it the main one or deletes it, with what is in it (not to the recycle bin, where it would be one of the
 * person's projects: River, 2026-12-02), asked first unless "Don't ask again" was ticked.
 *
 * A timeline is a film of its own in the project (plugins/film/server/timelines.mjs), opened as a project that is a
 * part of this one, as a compound clip's film is. Picking a tab shows it in this page in place of the one shown
 * (showProjectHere): the app's tab, its chat and the media library stay the project's.
 *
 * A timeline goes into another as a clip, as a compound clip does (the design's step three): its tab dragged onto the
 * timeline, landing as a file of the media pane does, or its menu's "Insert into this timeline" at the playhead. It plays
 * that film, so what changes there changes here; double-clicked it is shown. One that holds the timeline shown, at any
 * depth, does not go in (a film in itself never ends).
 */
import * as React from 'react';
import { Menu as MenuIcon, Pin, Plus } from 'lucide-react';
import { filmApi, srcInto, srcOutOf, type FilmTimeline } from '@openfilm/film/page';
import { clearResourceDrag, dragPicture, factsOfProbe, keepPages, projectEvents, setResourceDragData, showProjectHere, type ResourceDragItem } from 'openfilm/studio';
import { usePageInFront, useT } from 'openfilm/studio/react';
import { ConfirmDialog, ContextMenu, Tooltip, type ContextMenuEntry } from 'openfilm/studio/ui';
import { ToolButton } from './Timeline';
import { filmOf, holdsTimeline } from '../lib/timeline-nesting';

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

/*
 * A project's timelines as every page of it has them: the pages of its timelines kept in the window (openfilm/studio
 * keepPages) each draw the tabs, and a page brought to the front shows them as the last change left them, in the same
 * order (River, 2026-12-02: "他们的位置怎么乱跑啊"). By the id of the project's own (main) timeline, which stays its own.
 */
const groups = new Map<string, FilmTimeline[]>();
const groupsTold = new Set<() => void>();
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
}

/**
 * The project's timelines for the editor. `place`: a timeline put into the one shown at the playhead (as the media
 * pane's Insert puts a file in).
 */
export function useTimelines(projectId: string, onError: (message: string) => void, place?: (item: TimelineItem) => void): Timelines {
  const t = useT();
  /* the group's list, shared by its pages (keepGroup); null until this page's first read */
  const list = React.useSyncExternalStore(subscribeGroups, () => {
    const group = groupOf.get(projectId);
    return group ? groups.get(group) ?? null : null;
  });
  const setList = React.useCallback((next: FilmTimeline[] | null) => { if (next) keepGroup(next); }, []);
  const [menu, setMenu] = React.useState<{ x: number; y: number; items: ContextMenuEntry[] } | null>(null);
  const [renaming, setRenaming] = React.useState<string | null>(null);
  const [deleting, setDeleting] = React.useState<FilmTimeline | null>(null);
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
  const attachTabRow = React.useCallback((row: HTMLDivElement | null) => {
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
    return () => row.removeEventListener('wheel', wheel);
  }, [inFront]);
  /* brought to the front: read again, for what changed while it was behind (an agent's timeline) */
  React.useEffect(() => { if (inFront) load(); }, [inFront, load]);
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
  if (!list || !main || !shown) return { plus: null, tabs: null, nestedOf };
  const names = list.map((x) => timelineLabel(t, x));
  const show = (timeline: FilmTimeline) => { if (timeline.id !== projectId) showProjectHere(timeline.id); };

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
  /* the films swap folders, each tab staying where it was under its name: only the main one changes. The film shown is
     shown on in the folder it went to */
  const makeMain = async (timeline: FilmTimeline) => {
    try {
      setList(await filmApi.mainTimeline(projectId, timeline.folder, main.name ? undefined : timelineLabel(t, main)));
      if (timeline.id === projectId) void showProjectHere(main.id);
      else if (main.id === projectId) void showProjectHere(timeline.id);
    } catch (e) { failed(e); }
  };
  const remove = async (timeline: FilmTimeline) => {
    setDeleting(null);
    /* the one shown first leaves the page, so its project going is not the page's */
    if (timeline.id === projectId) await showProjectHere(main.id);
    try { setList(await filmApi.deleteTimeline(main.id, timeline.folder)); } catch (e) { failed(e); }
  };

  /** A timeline as a file the timeline takes (its length probed), for a drag or the menu's Insert; null until probed. */
  const asItem = (timeline: FilmTimeline) => (nestable(timeline) ? facts.get(srcFor(timeline)) ?? null : null);
  /* a tab's menu: new, rename, copy, delete, pin (the main one); then putting it into the timeline shown */
  const tabMenu = (timeline: FilmTimeline, at: { x: number; y: number }) => {
    const item = asItem(timeline);
    setMenu({ x: at.x, y: at.y, items: [
      { id: 'new', label: t('plugin.cut.timelines.newItem'), onSelect: () => void make(null) },
      { id: 'rename', label: t('plugin.cut.timelines.rename'), onSelect: () => setRenaming(timeline.folder) },
      { id: 'duplicate', label: t('plugin.cut.timelines.duplicate'), onSelect: () => void make(timeline) },
      { id: 'delete', label: t('plugin.cut.timelines.delete'), disabled: timeline.main, hint: t('plugin.cut.timelines.mainNoDelete'),
        onSelect: () => { if (deleteAsks()) { setAskAgain(true); setDeleting(timeline); } else void remove(timeline); } },
      { id: 'pin', label: t('plugin.cut.timelines.pin'), help: t('plugin.cut.timelines.pinHelp'), checked: timeline.main, disabled: timeline.main,
        hint: t('plugin.cut.timelines.pinned'), onSelect: () => void makeMain(timeline) },
      ...(place && timeline.id !== shown.id ? [
        { id: 'sep-insert', separator: true as const },
        { id: 'insert', label: t('plugin.cut.timelines.insert'), disabled: !item, hint: t(nestable(timeline) ? 'plugin.cut.timelines.measuring' : 'plugin.cut.timelines.holdsShown'), onSelect: () => { if (item) place(item); } },
      ] : []),
    ] });
  };
  /** The tabs in a new order: `folder` put at place `at` (0: first; the main one moves as any), kept for the project. */
  const reorder = async (folder: string, at: number) => {
    const from = list.findIndex((x) => x.folder === folder);
    if (from < 0) return;
    const to = Math.max(0, Math.min(list.length - 1, at - (from < at ? 1 : 0)));
    if (to === from) return;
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
    setMenu({ x: box.left, y: box.bottom + 4, items: [
      { id: 'blank', label: t('plugin.cut.timelines.newBlank'), onSelect: () => void make(null) },
      { id: 'copy', label: t('plugin.cut.timelines.newCopy'), onSelect: () => void make(shown) },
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
     shown in white, the pinned (main) one first with its pin, the one shown with its
     menu; dragged along the row they take another place, dragged onto the timeline one goes in as a clip */
  const tabs = list.length < 2 ? null : (
    <div ref={attachTabRow} role="tablist" aria-label={t('plugin.cut.timelines.tabs')} data-timeline-tabs=""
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
        void reorder(dragging, dropAt);
        setDragging(null); setDropAt(null);
      }}>
      {list.map((timeline, index) => {
        const on = timeline.id === shown.id;
        const label = timelineLabel(t, timeline);
        return (
          <div key={timeline.folder || 'main'} data-timeline-tab={timeline.folder} data-on={on || undefined} data-main={timeline.main || undefined}
            /* any moves along the row (the pinned one too: pinning puts it first again), and one that can go into the
               timeline shown goes in as a clip when let go there, landing as a file of the media pane does */
            draggable={renaming !== timeline.folder}
            onDragStart={(e) => {
              setDragging(timeline.folder);
              e.dataTransfer.effectAllowed = 'copyMove';
              e.dataTransfer.setData('application/x-openfilm-timeline', timeline.folder);
              const item = asItem(timeline);
              if (item) { setResourceDragData(e.dataTransfer, item); dragPicture(e); }
            }}
            onDragEnd={() => { clearResourceDrag(); setDragging(null); setDropAt(null); }}
            onPointerEnter={() => { if (!on) warm(timeline.id); }}
            onContextMenu={(e) => { e.preventDefault(); tabMenu(timeline, { x: e.clientX, y: e.clientY }); }}
            className={`group relative flex shrink-0 items-center gap-1.5 border-r border-[var(--border)] pl-3 pr-1.5 text-[13px] transition-colors ${
              on ? 'font-semibold text-[var(--text)]' : 'text-[var(--text-faint)] hover:text-[var(--text-muted)]'} ${dragging === timeline.folder ? 'opacity-50' : ''}`}>
            {dropAt === index ? <span aria-hidden className="absolute -left-[1px] top-1.5 bottom-1.5 w-[2px] bg-[var(--accent)]" /> : null}
            {timeline.main ? (
              <Tooltip label={t('plugin.cut.timelines.pinHelp')}>
                <Pin size={11} strokeWidth={2} aria-label={t('plugin.cut.timelines.main')} className="shrink-0" />
              </Tooltip>
            ) : null}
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
              <button type="button" role="tab" aria-selected={on} title={label} onClick={() => show(timeline)} onDoubleClick={() => setRenaming(timeline.folder)}
                className="max-w-[180px] truncate py-1 outline-none focus-visible:underline">{label}</button>
            )}
            <button type="button" aria-label={`${t('plugin.cut.timelines.menu')} · ${label}`} aria-haspopup="menu" data-timeline-menu={timeline.folder}
              onClick={(e) => { const box = e.currentTarget.getBoundingClientRect(); tabMenu(timeline, { x: box.left, y: box.bottom + 4 }); }}
              className={`flex h-[22px] w-[22px] shrink-0 items-center justify-center rounded-[5px] text-[var(--text-muted)] hover:bg-[var(--bg-hover)] hover:text-[var(--text)] ${on ? '' : 'opacity-0 group-hover:opacity-100 focus-visible:opacity-100'}`}>
              <MenuIcon size={15} strokeWidth={1.8} />
            </button>
          </div>
        );
      })}
      {dropAt === list.length ? <span aria-hidden className="relative -ml-[1px] my-1.5 w-[2px] shrink-0 bg-[var(--accent)]" /> : null}
    </div>
  );
  return { plus, tabs, nestedOf };
}
