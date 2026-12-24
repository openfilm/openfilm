import * as React from 'react';
import { ChevronLeft, ChevronRight } from 'lucide-react';
import { api } from '@/api';
import { useT } from '@/i18n';
import { CATEGORIES } from './LibraryDrawer';
import { seenSkills, watchSkills, type SkillEntry } from '@/lib/project-sources';
import { isPlugin } from '@/lib/project-plugins';
import { useLibraryArrangement } from './arrangement';
import { arrangedCategories, FIRST_CATEGORY } from '@/lib/library-categories';
import { useCategoryName, usePluginTabs, withTabs } from './plugin-tabs';

/** How many of the person's plugins someone made (editors) and skills have a newer version in the Community. */
function useUpdatesBySort(): { editors: number; skills: number } {
  const [list, setList] = React.useState<SkillEntry[]>(() => seenSkills(null) ?? []);
  React.useEffect(() => {
    let live = true;
    const stop = watchSkills(null, (next) => { if (live) setList(next); });
    return () => { live = false; stop(); };
  }, []);
  const due = list.filter((k) => k.installed !== false && k.update && !k.revoked && !k.core);
  return { editors: due.filter((k) => isPlugin(k)).length, skills: due.filter((k) => !isPlugin(k)).length };
}

type Tab = { id: string; name: string; updates?: number };
type Drag = { id: string; from: number; to: number; dx: number; width: number };

/** Captions and covers belong to the open film. */
const PROJECT_ONLY = new Set(['captions', 'cover', 'coverPicture']);

export function LibraryTabs({ active, onChoose, projectId, project, recording }: {
  active: string; onChoose: (place: string) => void; projectId: string | null; project: boolean; recording: boolean;
}) {
  const t = useT();
  const updates = useUpdatesBySort();
  const arranged = useLibraryArrangement();
  const [dropped, setDropped] = React.useState<string[] | null>(null);
  React.useEffect(() => { setDropped(null); }, [arranged]);
  const plugins = usePluginTabs(projectId);
  const nameOfKind = useCategoryName(plugins);
  const available = withTabs(CATEGORIES, plugins);
  const all = arrangedCategories(available, arranged);
  const kinds = dropped ?? all.filter(({ id, on }) => id !== FIRST_CATEGORY && (!PROJECT_ONLY.has(id) || active === 'cat:' + id) && (on || active === `cat:${id}`)).map(({ id }) => id);
  const tabs: Tab[] = [
    ...(project ? [{ id: 'project', name: t('projectBrowser.project') }] : []),
    { id: 'files', name: t('desktopNavigation.libFiles') },
    { id: 'tools:skills', name: t('desktopNavigation.libSkills'), updates: updates.skills },
    ...kinds.map(id => ({ id: `cat:${id}`, name: nameOfKind(id) })),
    { id: 'tools:editors', name: t('desktopNavigation.libEditors'), updates: updates.editors },
    { id: 'tools:connectors', name: t('desktopNavigation.libConnectors') },
  ];
  const row = React.useRef<HTMLDivElement>(null);
  const [edges, setEdges] = React.useState({ left: false, right: false });
  const read = React.useCallback(() => {
    const el = row.current;
    if (!el) return;
    const left = el.scrollLeft > 1;
    const right = el.scrollLeft + el.clientWidth < el.scrollWidth - 1;
    setEdges((was) => was.left === left && was.right === right ? was : { left, right });
  }, []);
  const reveal = () => row.current?.querySelector('[aria-current]')?.scrollIntoView({ block: 'nearest', inline: 'nearest' });
  const ids = tabs.map((tab) => tab.id).join('|');
  React.useLayoutEffect(() => {
    const el = row.current!;
    const resize = () => { reveal(); read(); };
    resize();
    const observer = new ResizeObserver(resize);
    observer.observe(el);
    observer.observe(el.firstElementChild!);
    return () => observer.disconnect();
  }, [active, ids, read]);
  const select = (id: string) => {
    if (id === active && id !== 'files') { reveal(); return; }
    onChoose(id === 'files' ? 'all' : id);
  };
  const step = (dir: number) => row.current?.scrollBy({ left: dir * row.current.clientWidth * 0.75,
    behavior: window.matchMedia('(prefers-reduced-motion: reduce)').matches ? 'instant' : 'smooth' });
  const wheel = (e: React.WheelEvent) => {
    if (e.ctrlKey || e.metaKey || e.shiftKey || Math.abs(e.deltaX) >= Math.abs(e.deltaY)) return;
    const el = e.currentTarget;
    el.scrollLeft += e.deltaY * (e.deltaMode === 1 ? 16 : e.deltaMode === 2 ? el.clientWidth : 1);
  };
  const navigate = (e: React.KeyboardEvent, i: number) => {
    const last = tabs.length - 1;
    const next = e.key === 'Home' ? 0 : e.key === 'End' ? last
      : e.key === 'ArrowRight' ? (i === last ? 0 : i + 1) : e.key === 'ArrowLeft' ? (i === 0 ? last : i - 1) : null;
    if (next === null || e.metaKey || e.altKey || e.ctrlKey) return;
    e.preventDefault();
    row.current?.querySelectorAll<HTMLButtonElement>('[data-library-tab]')[next]?.focus({ preventScroll: true });
    select(tabs[next]!.id);
  };

  // Reorder the same media categories as the project drawer. Keep hidden and plugin entries in the saved order.
  const [drag, setDrag] = React.useState<Drag | null>(null);
  const suppressClick = React.useRef(false);
  const cancelDrag = React.useRef<(() => void) | null>(null);
  React.useEffect(() => () => cancelDrag.current?.(), []);
  const hold = (e: React.PointerEvent<HTMLButtonElement>, id: string) => {
    if (e.button !== 0 || !e.isPrimary || e.pointerType === 'touch') return;
    const el = row.current!;
    const button = e.currentTarget;
    const x0 = e.clientX;
    const scroll0 = el.scrollLeft;
    const boxes = Array.from(el.querySelectorAll('[data-kind-row]'), (node) => node.getBoundingClientRect());
    const from = kinds.indexOf(id);
    const box = boxes[from]!;
    const gap = parseFloat(getComputedStyle(button.parentElement!).columnGap) || 0;
    let to = from;
    let moved = false;
    const move = (ev: PointerEvent) => {
      if (!moved && Math.abs(ev.clientX - x0) < 4) return;
      moved = true;
      const rect = el.getBoundingClientRect();
      if (ev.clientX > rect.right - 32) el.scrollLeft += 12;
      if (ev.clientX < rect.left + 32) el.scrollLeft -= 12;
      const dx = ev.clientX - x0 + el.scrollLeft - scroll0;
      const center = box.left + box.width / 2 + dx;
      to = boxes.filter((b, i) => i !== from && b.left + b.width / 2 < center).length;
      setDrag({ id, from, to, dx, width: box.width + gap });
    };
    const finish = (commit: boolean) => {
      cancelDrag.current = null;
      button.removeEventListener('pointermove', move);
      button.removeEventListener('pointerup', up);
      button.removeEventListener('lostpointercapture', cancel);
      window.removeEventListener('keydown', escape, true);
      if (!moved) return;
      setDrag(null);
      suppressClick.current = true;
      if (!commit || to === from) return;
      const next = kinds.filter((key) => key !== id);
      next.splice(to, 0, id);
      const known = [...new Set([...available, ...(arranged?.order ?? [])])];
      const order = arrangedCategories(known, arranged).map((entry) => entry.id).filter((key) => key !== FIRST_CATEGORY);
      order.splice(order.indexOf(id), 1);
      const target = order.indexOf(kinds[to]!);
      order.splice(from < to ? target + 1 : target, 0, id);
      setDropped(next);
      void api.setPrefs({ libraryCategories: { order, off: arranged?.off ?? [] } }).catch(() => setDropped(null));
    };
    const up = () => finish(true);
    const cancel = () => finish(false);
    const escape = (ev: KeyboardEvent) => {
      if (ev.key === 'Escape') { ev.preventDefault(); ev.stopPropagation(); cancel(); }
    };
    cancelDrag.current = cancel;
    button.setPointerCapture(e.pointerId);
    button.addEventListener('pointermove', move);
    button.addEventListener('pointerup', up);
    button.addEventListener('lostpointercapture', cancel);
    window.addEventListener('keydown', escape, true);
  };
  const shift = (i: number) => {
    if (!drag || i < 0) return undefined;
    const dx = i === drag.from ? drag.dx : i > drag.from && i <= drag.to ? -drag.width : i < drag.from && i >= drag.to ? drag.width : 0;
    return { transform: `translateX(${dx}px)` };
  };

  return (
    <nav className="library-tabs" data-library-tabs="" aria-label={t('desktopNavigation.library')}>
      <div className="library-tabs-window">
        <div ref={row} className="library-tabs-scroll" onScroll={read} onWheel={wheel}>
          <div className="library-tabs-track" onPointerDownCapture={() => { suppressClick.current = false; }} data-kind-dragging={drag ? '' : undefined}>
            {tabs.map(({ id, name, updates: count }, i) => {
              const kind = id.startsWith('cat:') ? id.slice(4) : undefined;
              return (
                <button key={id} type="button" className="library-tab" data-library-tab={id} data-library-spot={id}
                  title={name.length > 16 ? name : undefined} aria-pressed={active === id} aria-current={active === id ? 'page' : undefined} tabIndex={active === id ? 0 : -1}
                  data-kind-row={kind} data-kind-held={kind && drag?.id === kind ? '' : undefined}
                  style={kind ? shift(kinds.indexOf(kind)) : undefined}
                  onPointerDown={kind ? (e) => hold(e, kind) : undefined}
                  onKeyDown={(e) => navigate(e, i)} onClick={(e) => { if (!suppressClick.current || e.detail === 0) select(id); }}>
                  <span className="library-tab-label">{name}</span>
                  {recording && kind === 'voice' && <i data-recording="" />}
                  {count ? <small title={t('assetDrawer.updates')} data-library-updates={count}>{count}</small> : null}
                </button>
              );
            })}
          </div>
        </div>
        {edges.left ? <button type="button" className="library-tabs-prev" aria-label={t('assetDrawer.catsPrev')} onClick={() => step(-1)}><ChevronLeft size={16} /></button> : null}
        {edges.right ? <button type="button" className="library-tabs-next" aria-label={t('assetDrawer.catsMore')} onClick={() => step(1)}><ChevronRight size={16} /></button> : null}
      </div>
    </nav>
  );
}
