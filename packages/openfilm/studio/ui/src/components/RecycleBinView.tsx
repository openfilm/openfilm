/**
 * OpenFilm's recycle bin in the resource center (studio/server/recycle-bin.mjs): what was deleted in OpenFilm, the last
 * first, with where it was and when; put back, deleted for good, or all of it emptied. Laid out as a file manager's bin
 * is: a list with its columns, picked with a click (⌘/Ctrl adds one, ⇧ a run), a right-click menu, the commands on the
 * bar.
 *
 * In the desktop sidebar's projects page it is a page of the projects (components/SidePage): its title the way back
 * (Projects › Recycle bin), Empty the bin at its right; the search, then what to do with what is picked, on the
 * toolbar; Esc goes back to the projects too.
 */
import React from 'react';
import { ArrowLeft, ArrowUpDown, Check, ChevronRight, File, Film, Folder, Loader2, Mic, MoreHorizontal, Puzzle, Search, Trash2, Undo2, UserRound, X } from 'lucide-react';
import { useT } from '@/i18n';
import { refreshSaved } from '@/lib/saved';
import { formatFileSize } from '@/lib/workspace-resources';
import { ConfirmDialog } from './ConfirmDialog';
import { ContextMenu, type ContextMenuEntry } from './ContextMenu';
import shared from './ProjectsView.module.css';
import { nextTileSize, SidePageBar, SidePageHead, SidePageMenuButton, SidePageSearch, SidePageSteps, SidePageToolbar, SidePageViewSwitch, useInSidePage, useWheelZoom, ZOOM_KEY, type TileSize } from './SidePage';
import bin from './RecycleBin.module.css';

interface Recycled { id: string; name: string; from: string; at: string; kind: 'file' | 'folder' | 'project' | 'skill' | 'voice' | 'subject'; size: number }

const ICON = { file: File, folder: Folder, project: Film, skill: Puzzle, voice: Mic, subject: UserRound };
const BIN_VIEW_KEY = 'openfilm.recycle-bin.view';

async function call<T>(path: string, body?: unknown): Promise<T> {
  const response = await fetch(`/api/recycle${path}`, body === undefined ? { cache: 'no-store' } : { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify(body) });
  const value = await response.json().catch(() => ({}));
  if (!response.ok) throw new Error(value.error ?? `Studio answered ${response.status}`);
  return value as T;
}

export function RecycleBinView({ onBack, onClose, onRestored }: { onBack?: () => void; onClose?: () => void; onRestored?: () => void }) {
  const t = useT();
  const inPage = useInSidePage();
  /* the desktop page's tools: the order, rows or tiles and their size (kept on this computer), a box being dragged */
  const [order, setOrder] = React.useState<'deleted' | 'name' | 'size' | 'kind'>('deleted');
  const [layout, setLayoutState] = React.useState<'list' | 'grid'>(() => { try { return localStorage.getItem(BIN_VIEW_KEY) === 'grid' ? 'grid' : 'list'; } catch { return 'list'; } });
  const setLayout = (next: 'list' | 'grid') => { setLayoutState(next); try { localStorage.setItem(BIN_VIEW_KEY, next); } catch { /* private window */ } };
  const [tileSize, setTileSize] = React.useState<TileSize>('medium');
  const [marquee, setMarquee] = React.useState<{ left: number; top: number; width: number; height: number } | null>(null);
  const area = React.useRef<HTMLDivElement>(null);
  useWheelZoom(area, (bigger) => { if (layout === 'grid') setTileSize((size) => nextTileSize(size, bigger)); }, inPage);
  const [items, setItems] = React.useState<Recycled[] | null>(null);
  const [picked, setPicked] = React.useState<string[]>([]);
  const anchor = React.useRef<string | null>(null);
  const [query, setQuery] = React.useState('');
  const [menu, setMenu] = React.useState<{ x: number; y: number; items: ContextMenuEntry[] } | null>(null);
  const [asking, setAsking] = React.useState<{ ids: string[] | null } | null>(null);
  const [notice, setNotice] = React.useState('');
  const [busy, setBusy] = React.useState(false);
  const read = React.useCallback(() => { void call<{ items: Recycled[] }>('').then((value) => setItems(value.items), (e: Error) => { setItems([]); setNotice(e.message); }); }, []);
  React.useEffect(() => { read(); window.addEventListener('focus', read); return () => window.removeEventListener('focus', read); }, [read]);
  const shown = React.useMemo(() => (items ?? []).filter((item) => !query.trim() || item.name.toLocaleLowerCase().includes(query.trim().toLocaleLowerCase())), [items, query]);
  const run = async (work: () => Promise<unknown>) => {
    setBusy(true);
    try { await work(); setPicked([]); } catch (e) { setNotice(e instanceof Error ? e.message : t('assetLibrary.failed')); } finally { setBusy(false); read(); }
  };
  const restore = (ids: string[]) => void run(async () => {
    const { restored } = await call<{ restored: unknown[] }>('/restore', { ids });
    refreshSaved(); onRestored?.();
    setNotice(t('recycleBin.restored').replace('{n}', String(restored.length)));
  });
  const pick = (id: string, e: React.MouseEvent | React.KeyboardEvent) => {
    if (e.shiftKey && anchor.current) {
      const a = shown.findIndex((item) => item.id === anchor.current); const b = shown.findIndex((item) => item.id === id);
      setPicked(shown.slice(Math.min(a, b), Math.max(a, b) + 1).map((item) => item.id));
      return;
    }
    anchor.current = id;
    setPicked((old) => (e.metaKey || e.ctrlKey ? (old.includes(id) ? old.filter((p) => p !== id) : [...old, id]) : [id]));
  };
  const menuFor = (ids: string[]): ContextMenuEntry[] => [
    { id: 'restore', icon: <Undo2 size={14} />, label: t('recycleBin.restore'), onSelect: () => restore(ids) },
    { id: 'sep', separator: true },
    { id: 'delete', icon: <Trash2 size={14} />, label: t('recycleBin.deleteForGood'), danger: true, onSelect: () => setAsking({ ids }) },
  ];
  const when = (at: string) => { const d = new Date(at); return Number.isNaN(d.getTime()) ? '' : d.toLocaleString(); };
  const where = (from: string) => from.slice(0, Math.max(0, from.lastIndexOf(from.includes('\\') ? '\\' : '/'))) || from;
  const listing = (
    <div className="min-h-0 flex-1 overflow-auto" style={inPage ? { paddingInline: 'calc(var(--page-x) - 24px)' } : undefined} onMouseDown={(e) => { if (e.target === e.currentTarget) setPicked([]); }}
        onKeyDown={(e) => {
          if ((e.key === 'a' || e.key === 'A') && (e.metaKey || e.ctrlKey)) { e.preventDefault(); setPicked(shown.map((item) => item.id)); }
          if ((e.key === 'Delete' || e.key === 'Backspace') && picked.length) { e.preventDefault(); setAsking({ ids: picked }); }
        }}>
        {items === null ? <div className="flex h-40 items-center justify-center text-[var(--text-faint)]"><Loader2 size={18} className="animate-spin" /></div>
          : !shown.length ? <div className="flex h-60 flex-col items-center justify-center gap-2 text-center"><Trash2 size={24} className="text-[var(--text-faint)]" /><strong className="text-[13px] font-medium">{t(items.length ? 'media.noResults' : 'recycleBin.emptyTitle')}</strong>{items.length ? null : <span className="max-w-[360px] text-[12px] text-[var(--text-faint)]">{t('recycleBin.emptyHint')}</span>}</div>
          : <table className="w-full table-fixed border-collapse text-[12px]" role="grid" aria-label={t('recycleBin.title')}>
            <thead className="sticky top-0 bg-[var(--bg-topbar-popover)] text-left text-[11px] text-[var(--text-faint)]">
              <tr className="h-8 border-b border-[var(--border)]">
                <th className="w-[34%] pl-6 font-normal">{t('recycleBin.name')}</th>
                <th className="w-[34%] font-normal">{t('recycleBin.from')}</th>
                <th className="w-[18%] font-normal">{t('recycleBin.deletedAt')}</th>
                <th className="w-[14%] pr-6 text-right font-normal">{t('assetLibrary.size')}</th>
              </tr>
            </thead>
            <tbody>
              {shown.map((item) => {
                const Icon = ICON[item.kind] ?? File;
                const on = picked.includes(item.id);
                return (
                  <tr key={item.id} data-recycled={item.name} tabIndex={0} aria-selected={on}
                    className={`h-9 cursor-default border-b border-[var(--border)] outline-none ${on ? 'bg-[var(--bg-pressed)]' : 'hover:bg-[var(--bg-hover)]'} focus-visible:outline focus-visible:outline-1 focus-visible:outline-[var(--accent)]`}
                    onClick={(e) => pick(item.id, e)}
                    onKeyDown={(e) => { if (e.key === ' ' || e.key === 'Enter') { e.preventDefault(); pick(item.id, e); } }}
                    onContextMenu={(e) => { e.preventDefault(); const ids = picked.includes(item.id) ? picked : [item.id]; if (!picked.includes(item.id)) { setPicked([item.id]); anchor.current = item.id; } setMenu({ x: e.clientX, y: e.clientY, items: menuFor(ids) }); }}>
                    <td className="truncate pl-6"><span className="flex min-w-0 items-center gap-2"><Icon size={15} className="shrink-0 text-[var(--text-muted)]" /><span className="truncate" title={item.name}>{item.name}</span></span></td>
                    <td className="truncate text-[var(--text-muted)]" title={item.from}>{where(item.from)}</td>
                    <td className="truncate text-[var(--text-muted)]">{when(item.at)}</td>
                    <td className="truncate pr-6 text-right tabular-nums text-[var(--text-muted)]">{item.size ? formatFileSize(item.size) : ''}</td>
                  </tr>
                );
              })}
            </tbody>
          </table>}
      </div>
  );
  const notes = notice ? <div role="status" className="flex items-center gap-2 border-b border-[var(--border)] bg-[var(--bg-hover)] px-6 py-2 text-[12px] text-[var(--text-muted)]"><span className="min-w-0 flex-1">{notice}</span><button type="button" aria-label={t('media.dismiss')} onClick={() => setNotice('')}><X size={13} /></button></div> : null;
  const dialogs = <>
    {menu ? <ContextMenu x={menu.x} y={menu.y} items={menu.items} onClose={() => setMenu(null)} /> : null}
    <ConfirmDialog open={Boolean(asking)} danger
      title={asking?.ids ? t('recycleBin.deleteForGoodTitle').replace('{n}', String(asking.ids.length)) : t('recycleBin.emptyConfirmTitle')}
      description={t('recycleBin.deleteForGoodHint')}
      confirmLabel={asking?.ids ? t('recycleBin.deleteForGood') : t('recycleBin.empty')} cancelLabel={t('confirm.cancel')}
      onCancel={() => setAsking(null)}
      onConfirm={() => { const ids = asking?.ids ?? null; setAsking(null); void run(() => (ids ? call('/delete', { ids }) : call('/empty', {}))); }} />
  </>;
  /* the desktop's projects page: the bin as one of its pages, with the way back in its title */
  /* the desktop's projects page: the bin as one of its pages (the bar's way says where it is, and leads back), with
     the projects' tools: the search, the order in words, rows or tiles (⌘ + the wheel sizes the tiles). What was
     deleted in rows grouped by when (today, yesterday, this week, before) while it is in that order; each row or tile
     with its kind's mark, its name and the folder it came from, its size and how long ago. Picked with a click, ⌘/Ctrl
     and ⇧ as in a file manager, its round check (to add one), or a box dragged over the empty room; ⌘A all, Esc none
     (then back to the projects), Delete for good; Restore under the pointer, the rest on the toolbar and right-click. */
  if (inPage) {
    const day = 86_400_000;
    const now = new Date();
    const today = new Date(now.getFullYear(), now.getMonth(), now.getDate()).getTime();
    const timeOf = (item: Recycled) => { const at = new Date(item.at).getTime(); return Number.isFinite(at) ? at : 0; };
    const ordered = [...shown].sort(order === 'name' ? (a, b) => a.name.localeCompare(b.name)
      : order === 'size' ? (a, b) => b.size - a.size
      : order === 'kind' ? (a, b) => a.kind.localeCompare(b.kind) || a.name.localeCompare(b.name)
      : (a, b) => timeOf(b) - timeOf(a));
    const groups = order === 'deleted' ? [
      { key: 'today', label: t('recycleBin.today'), from: today },
      { key: 'yesterday', label: t('recycleBin.yesterday'), from: today - day },
      { key: 'week', label: t('recycleBin.week'), from: today - 6 * day },
      { key: 'earlier', label: t('recycleBin.earlier'), from: -Infinity },
    ].map((group) => ({ ...group, items: [] as Recycled[] })) : [{ key: 'all', label: '', from: -Infinity, items: [] as Recycled[] }];
    for (const item of ordered) (groups.find((group) => timeOf(item) >= group.from) ?? groups[groups.length - 1]!).items.push(item);
    const shortWhere = (from: string) => where(from).split(/[\\/]/).filter(Boolean).slice(-2).join('/');
    const ago = (at: string) => {
      const ms = new Date(at).getTime();
      const seconds = (Date.now() - ms) / 1000;
      if (!Number.isFinite(seconds) || seconds < 0 || seconds > 7 * 86400) return Number.isFinite(ms) ? new Date(ms).toLocaleDateString(undefined, { year: 'numeric', month: 'short', day: 'numeric' }) : '';
      try {
        const say = new Intl.RelativeTimeFormat(undefined, { numeric: 'auto' });
        return seconds < 3600 ? say.format(-Math.max(1, Math.floor(seconds / 60)), 'minute') : seconds < 86400 ? say.format(-Math.floor(seconds / 3600), 'hour') : say.format(-Math.floor(seconds / 86400), 'day');
      } catch { return when(at); }
    };
    const toggle = (id: string) => { anchor.current = id; setPicked((old) => (old.includes(id) ? old.filter((p) => p !== id) : [...old, id])); };
    const rowMenu = (e: React.MouseEvent, item: Recycled) => {
      e.preventDefault(); e.stopPropagation();
      const ids = picked.includes(item.id) ? picked : [item.id];
      if (!picked.includes(item.id)) { setPicked([item.id]); anchor.current = item.id; }
      setMenu({ x: e.clientX, y: e.clientY, items: menuFor(ids) });
    };
    const ORDERS = [
      { id: 'deleted', label: t('recycleBin.deletedAt') }, { id: 'name', label: t('recycleBin.name') },
      { id: 'size', label: t('assetLibrary.size') }, { id: 'kind', label: t('desktopNavigation.libKind') },
    ] as const;
    const check = (item: Recycled, on: boolean) => (
      <button type="button" className={bin.check} data-on={on || undefined} aria-label={item.name} aria-pressed={on}
        onClick={(e) => { e.stopPropagation(); toggle(item.id); }}>
        {on ? <Check size={12} strokeWidth={3} aria-hidden /> : null}
      </button>
    );
    const restoreOne = (item: Recycled) => (
      <button type="button" className={bin.restore} disabled={busy} onClick={(e) => { e.stopPropagation(); restore([item.id]); }}><Undo2 size={14} strokeWidth={1.9} aria-hidden />{t('recycleBin.restore')}</button>
    );
    const row = (item: Recycled) => {
      const Icon = ICON[item.kind] ?? File;
      const on = picked.includes(item.id);
      return (
        <div key={item.id} role="row" tabIndex={0} aria-selected={on} data-recycled={item.name} data-recycled-id={item.id} className={bin.row} data-picking={picked.length ? '' : undefined}
          onClick={(e) => pick(item.id, e)} onContextMenu={(e) => rowMenu(e, item)}
          onKeyDown={(e) => { if (e.key === ' ' || e.key === 'Enter') { e.preventDefault(); pick(item.id, e); } }}>
          {check(item, on)}
          <span className={bin.mark} data-kind={item.kind}><Icon size={18} strokeWidth={1.6} aria-hidden /></span>
          <span className={bin.words}>
            <b title={item.name}>{item.name}</b>
            <span title={item.from}>{t('recycleBin.fromPlace').replace('{where}', shortWhere(item.from))}</span>
          </span>
          <span className={bin.meta}>{item.size ? formatFileSize(item.size) : ''}</span>
          <span className={bin.meta}>{ago(item.at)}</span>
          <span className={bin.actions}>
            {restoreOne(item)}
            <button type="button" className={bin.more} aria-label={t('projectMenu.more')} aria-haspopup="menu"
              onClick={(e) => { e.stopPropagation(); const box = e.currentTarget.getBoundingClientRect(); setMenu({ x: box.right, y: box.bottom + 4, items: menuFor(picked.includes(item.id) ? picked : [item.id]) }); }}>
              <MoreHorizontal size={16} aria-hidden />
            </button>
          </span>
        </div>
      );
    };
    const tile = (item: Recycled) => {
      const Icon = ICON[item.kind] ?? File;
      const on = picked.includes(item.id);
      return (
        <div key={item.id} role="row" tabIndex={0} aria-selected={on} data-recycled={item.name} data-recycled-id={item.id} className={bin.tile} data-picking={picked.length ? '' : undefined}
          onClick={(e) => pick(item.id, e)} onContextMenu={(e) => rowMenu(e, item)}
          onKeyDown={(e) => { if (e.key === ' ' || e.key === 'Enter') { e.preventDefault(); pick(item.id, e); } }}>
          <span className={bin.face} data-kind={item.kind}>
            <Icon size={34} strokeWidth={1.3} aria-hidden />
            {check(item, on)}
            <span className={bin.tileRestore}>{restoreOne(item)}</span>
          </span>
          <b title={item.name}>{item.name}</b>
          <span title={item.from}>{shortWhere(item.from)} · {ago(item.at)}</span>
        </div>
      );
    };
    /* a box dragged over the empty room picks what it touches (⌘/Ctrl or ⇧ adds to what was picked) */
    const boxDown = (e: React.PointerEvent<HTMLDivElement>) => {
      if (e.button !== 0 || (e.target as HTMLElement).closest('[data-recycled-id], button')) return;
      const area = e.currentTarget;
      const box = area.getBoundingClientRect();
      const start = { x: e.clientX - box.left + area.scrollLeft, y: e.clientY - box.top + area.scrollTop, kept: e.metaKey || e.ctrlKey || e.shiftKey ? picked : [] };
      if (!start.kept.length) setPicked([]);
      area.setPointerCapture(e.pointerId);
      const move = (ev: PointerEvent) => {
        const x = ev.clientX - box.left + area.scrollLeft, y = ev.clientY - box.top + area.scrollTop;
        if (Math.abs(x - start.x) + Math.abs(y - start.y) < 5) return;
        const rect = { left: Math.min(start.x, x), top: Math.min(start.y, y), width: Math.abs(x - start.x), height: Math.abs(y - start.y) };
        setMarquee(rect);
        const hit = new Set(start.kept);
        area.querySelectorAll<HTMLElement>('[data-recycled-id]').forEach((el) => {
          const r = el.getBoundingClientRect();
          const l = r.left - box.left + area.scrollLeft, tp = r.top - box.top + area.scrollTop;
          if (l < rect.left + rect.width && l + r.width > rect.left && tp < rect.top + rect.height && tp + r.height > rect.top) hit.add(el.dataset.recycledId!);
        });
        setPicked([...hit]);
      };
      const up = () => { area.removeEventListener('pointermove', move); area.removeEventListener('pointerup', up); area.removeEventListener('pointercancel', up); setMarquee(null); };
      area.addEventListener('pointermove', move);
      area.addEventListener('pointerup', up);
      area.addEventListener('pointercancel', up);
    };
    return (
      <div className={shared.browser} data-recycle-bin=""
        onKeyDown={(e) => {
          if (e.key !== 'Escape' || e.defaultPrevented || (e.target as HTMLElement).closest('input')) return;
          e.preventDefault(); e.stopPropagation();
          if (picked.length) setPicked([]); else onBack?.();
        }}>
        <SidePageBar>
          <SidePageSteps />
          <nav className="side-page-way" aria-label={t('projectBrowser.path')}>
            {onBack ? <button type="button" onClick={onBack}>{t('projects.sideProjects')}</button> : <span>{t('projects.sideProjects')}</span>}
            <ChevronRight size={12} aria-hidden /><span aria-current="page">{t('recycleBin.title')}</span>
          </nav>
        </SidePageBar>
        <SidePageHead title={<span>{t('recycleBin.title')}</span>} note={t('recycleBin.hint')}
          actions={<button type="button" className="side-page-quiet" disabled={!items?.length || busy} onClick={() => setAsking({ ids: null })}><Trash2 size={15} strokeWidth={1.8} aria-hidden />{t('recycleBin.empty')}</button>} />
        <SidePageToolbar>
          <SidePageSearch value={query} onChange={setQuery} placeholder={t('resourceCenter.searchIn').replace('{name}', t('recycleBin.title'))} />
          {picked.length ? (
            <span className={bin.picking} role="toolbar" aria-label={t('library.selectedCount').replace('{n}', String(picked.length))}>
              <button type="button" className={bin.unpick} aria-label={t('recycleBin.unselect')} title={t('recycleBin.unselect')} onClick={() => setPicked([])}><X size={14} strokeWidth={2} aria-hidden /></button>
              <span>{t('library.selectedCount').replace('{n}', String(picked.length))}</span>
              <button type="button" disabled={busy} onClick={() => restore(picked)}><Undo2 size={15} strokeWidth={1.8} aria-hidden />{t('recycleBin.restore')}</button>
              <button type="button" className={bin.danger} disabled={busy} onClick={() => setAsking({ ids: picked })}><Trash2 size={15} strokeWidth={1.8} aria-hidden />{t('recycleBin.deleteForGood')}</button>
            </span>
          ) : null}
          <span className="side-page-fill" />
          <SidePageMenuButton icon={<ArrowUpDown size={15} strokeWidth={1.8} aria-hidden />} label={ORDERS.find((o) => o.id === order)?.label ?? ''}
            items={ORDERS.map((o) => ({ id: o.id, label: o.label, checked: o.id === order, onSelect: () => setOrder(o.id) }))} />
          <SidePageViewSwitch list={layout === 'list'} onGrid={() => setLayout('grid')} onList={() => setLayout('list')}
            gridLabel={`${t(`resourceCenter.view_${tileSize}`)} · ${t('desktopNavigation.zoomHint').replace('{key}', ZOOM_KEY)}`} listLabel={t('resourceCenter.view_list')} />
        </SidePageToolbar>
        {notes}
        <div ref={area} className={bin.list} role="grid" aria-label={t('recycleBin.title')} aria-multiselectable="true" data-layout={layout}
          style={{ '--bin-tile': `${{ small: 140, medium: 184, large: 248 }[tileSize]}px` } as React.CSSProperties}
          onPointerDown={boxDown}
          onContextMenu={(e) => {
            if ((e.target as HTMLElement).closest('[data-recycled-id]')) return;
            e.preventDefault();
            setMenu({ x: e.clientX, y: e.clientY, items: [
              { id: 'all', label: t('library.selectAll'), disabled: !shown.length, onSelect: () => setPicked(shown.map((item) => item.id)) },
              { id: 'sep', separator: true },
              { id: 'empty', icon: <Trash2 size={14} />, label: t('recycleBin.empty'), danger: true, disabled: !items?.length, onSelect: () => setAsking({ ids: null }) },
            ] });
          }}
          onKeyDown={(e) => {
            if ((e.key === 'a' || e.key === 'A') && (e.metaKey || e.ctrlKey)) { e.preventDefault(); setPicked(shown.map((item) => item.id)); }
            if ((e.key === 'Delete' || e.key === 'Backspace') && picked.length) { e.preventDefault(); setAsking({ ids: picked }); }
          }}>
          {items === null ? <div className={bin.quiet}><Loader2 size={18} className="animate-spin" /></div>
            : !shown.length ? (
              <div className={bin.empty}>
                <span className={bin.emptyMark} aria-hidden><Trash2 size={24} strokeWidth={1.5} /></span>
                <strong>{t(items.length ? 'media.noResults' : 'recycleBin.emptyTitle')}</strong>
                {items.length ? null : <p>{t('recycleBin.emptyHint')}</p>}
              </div>
            ) : groups.filter((group) => group.items.length).map((group) => (
              <section key={group.key} className={bin.group} aria-label={group.label || undefined}>
                {group.label ? <h3>{group.label}</h3> : null}
                {layout === 'grid' ? <div className={bin.grid}>{group.items.map(tile)}</div> : group.items.map(row)}
              </section>
            ))}
          {marquee ? <div className={bin.marquee} style={marquee} /> : null}
        </div>
        {dialogs}
      </div>
    );
  }
  return (
    <div className={shared.browser} data-recycle-bin="">
      <div className={shared.navigation}>
        {onBack ? <button type="button" className={shared.iconButton} aria-label={t('projectBrowser.back')} onClick={onBack}><ArrowLeft size={16} /></button> : null}
        <nav className={shared.path} aria-label={t('projectBrowser.path')}><button type="button"><Trash2 size={15} /><span>{t('recycleBin.title')}</span></button></nav>
        <button type="button" className={shared.action} disabled={!picked.length || busy} onClick={() => restore(picked)}><Undo2 size={15} />{t('recycleBin.restore')}</button>
        <button type="button" className={shared.action} disabled={!picked.length || busy} onClick={() => setAsking({ ids: picked })}><Trash2 size={15} />{t('recycleBin.deleteForGood')}</button>
        <button type="button" className={shared.action} disabled={!items?.length || busy} onClick={() => setAsking({ ids: null })}>{t('recycleBin.empty')}</button>
        <label className={shared.search}><Search size={14} /><input value={query} onChange={(e) => setQuery(e.target.value)} placeholder={t('resourceCenter.searchIn').replace('{name}', t('recycleBin.title'))} aria-label={t('resourceCenter.searchIn').replace('{name}', t('recycleBin.title'))} /></label>
        {onClose ? <button type="button" className={shared.iconButton} aria-label={t('project.close')} onClick={onClose}><X size={17} /></button> : null}
      </div>
      {notes}
      {listing}
      <footer className={shared.status} aria-live="polite">
        <span>{t('resourceCenter.itemCount').replace('{n}', String(shown.length))}</span>
        {picked.length ? <span>{t('library.selectedCount').replace('{n}', String(picked.length))}</span> : null}
        <span className={shared.hint}>{t('recycleBin.hint')}</span>
      </footer>
      {dialogs}
    </div>
  );
}
