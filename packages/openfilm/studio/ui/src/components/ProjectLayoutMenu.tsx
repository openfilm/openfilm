/**
 * One workspace control for every arrangement (Cut's, a plugin's), redrawn 2026-12-12 (River: "not refined or
 * beautiful enough, and its features are oddly designed"): its presets as three cards (Cut's: with the inspector,
 * without it, vertical; of panels that keep their places, `fixedLayout`, their shapes); its saved layouts (自定义布局)
 * as a list, each one's rename, update, mark and delete behind its ⋯ (or a right click), import and export behind the
 * list's; and at its foot the two ways to make one's own: rearranging the panels by hand (Edit layout; of panels that
 * keep their places, resetting their sizes) and saving the layout as it is. One saved layout is marked as the one new
 * conversations and timelines open in (lib/use-workspaces). The chat's column and the assets are the app's, placed
 * from the chat's … menu.
 */
import React from 'react';
import { Check, Download, MoreHorizontal, PanelsRightBottom, Pencil, Plus, RotateCcw, Save, Star, StarOff, Trash2, Upload, X } from 'lucide-react';
import { useLanguage, useT } from '@/i18n';
import { LAYOUT_SHAPES, MAX_WORKSPACES, besideBlocks, keepWorkspace, pageOf, parseWorkspaces, sameWorkspace, serializeWorkspaces, shapeTree, workspacePresets, type ArrangementSpec, type LayoutShape, type SavedWorkspace, type WorkspaceLayout, type WorkspaceStarts } from '@/lib/workspaces';
import { keepSavedWorkspaces, useSavedWorkspaces } from '@/lib/use-workspaces';
import type { BlockRoom, DrawnBlock } from '@/lib/workspace-preview';
import { usePlugins } from '@/lib/plugins';
import { WorkspacePreview } from './WorkspacePreview';
import { Popover } from './Popover';
import { ContextMenu, type ContextMenuEntry } from './ContextMenu';
import styles from './ProjectLayoutMenu.module.css';

/** The words naming an arrangement's layouts and its rearranging, with its workbench's name. */
export function useArrangementWords(name: string, titled?: Readonly<Record<string, string>>): { layouts: string; editing: string } {
  const t = useT();
  const language = useLanguage();
  /* a plugin of OpenFilm's own by the plugins listed; one someone made by the words its workbench was given (`titled`) */
  const own = usePlugins().find((p) => p.workbench === name)?.title;
  const words = titled ?? own;
  const title = words?.[language] ?? words?.en ?? name;
  return { layouts: t('layout.layoutsOf').replace('{name}', title), editing: t('layout.editingOf').replace('{name}', title) };
}

/** A popup menu off the panel: a saved layout's (by its id) or the list's own (import, export), where it opens. */
type Menu = { of: string; x: number; y: number; flipTo?: number; align: 'start' | 'end' };
const LIST_MENU = '\u0000list';

export function ProjectLayoutMenu({ className, value, spec, title, onChange, onReset, onShape, hasChat, onEdit, layoutEditing, storageFailed, viewport, sizes }: {
  className?: string; value: WorkspaceLayout; spec: ArrangementSpec; title?: Readonly<Record<string, string>>; onChange: (layout: WorkspaceLayout) => void;
  /** panels that keep their places (`fixedLayout`): the shape shown with its sizes as declared */
  onReset: () => void;
  /** panels that keep their places (`fixedLayout`): one of their shapes picked (lib/workspaces LAYOUT_SHAPES) */
  onShape?: (shape: LayoutShape) => void;
  viewport: {width:number;height:number}; sizes: (layout: WorkspaceLayout, room: BlockRoom) => Readonly<Record<string, DrawnBlock>>;
  hasChat: boolean; onEdit: () => void; layoutEditing?: boolean; storageFailed?: boolean;
}) {
  const t = useT();
  const language = useLanguage();
  const words = useArrangementWords(value.mode, title);
  const fixed = Boolean(spec.fixedLayout);
  const [open, setOpen] = React.useState(false);
  React.useEffect(() => { if (layoutEditing) setOpen(false); }, [layoutEditing]);
  /* the saved layouts (自定义布局), and the one this arrangement's new conversations and timelines open in */
  const { rows: saved, starts } = useSavedWorkspaces();
  const mode = value.mode;
  const startId = starts[mode] ?? null;
  const [editing, setEditing] = React.useState<{ id: string | null; name: string } | null>(null);
  const [menu, setMenu] = React.useState<Menu | null>(null);
  const [notice, setNotice] = React.useState('');
  const [removed, setRemoved] = React.useState<{ row: SavedWorkspace; start: boolean; at: number } | null>(null);
  const input = React.useRef<HTMLInputElement>(null), importInput = React.useRef<HTMLInputElement>(null);
  const button = React.useRef<HTMLButtonElement>(null), panel = React.useRef<HTMLDivElement>(null);
  /* the ⋯ the open menu hangs from: a press on it toggles the menu, not closes and reopens it */
  const menuFrom = React.useRef<HTMLElement | null>(null);
  const id = React.useId();
  React.useEffect(() => {
    if (!open) return;
    setEditing(null); setMenu(null); setNotice(''); setRemoved(null);
  }, [open]);
  React.useEffect(() => { if (editing) { input.current?.focus(); input.current?.select(); } }, [Boolean(editing)]);
  const show = (next: boolean) => { setOpen(next); if (!next && panel.current?.contains(document.activeElement)) button.current?.focus(); };
  const keep = (rows: readonly SavedWorkspace[], marks: WorkspaceStarts = starts) => { setNotice(''); if (!keepSavedWorkspaces(rows, marks)) setNotice(t('layout.storageFailed')); };
  const withStart = (marks: WorkspaceStarts, start: string | null): WorkspaceStarts => {
    const { [mode]: _, ...rest } = marks;
    return start ? { ...rest, [mode]: start } : rest;
  };
  const name = editing?.name.replace(/\s+/g,' ').trim().slice(0,40) ?? '';
  const duplicate = !!name && saved.some(row => row.id !== editing?.id && row.name.toLocaleLowerCase() === name.toLocaleLowerCase());
  const begin = (row?: SavedWorkspace) => { setMenu(null); setRemoved(null); setEditing({ id: row?.id ?? null, name: row?.name ?? t('layout.untitled').replace('{n}',String(saved.length+1)) }); };
  const save = () => {
    if (!editing || !name || duplicate) return;
    const previous = saved.find(row => row.id === editing.id);
    const id = previous?.id ?? crypto.randomUUID();
    const rows = keepWorkspace(saved, { id, name, layout: previous?.layout ?? { ...value } });
    /* the first one saved is the one new conversations and timelines open in, until another is marked */
    if (rows) { keep(rows, !previous && !startId ? withStart(starts, id) : starts); setEditing(null); }
  };
  const exportLayouts = () => {
    const rows = saved.length ? saved : [{ id: crypto.randomUUID(), name: t('layout.untitled').replace('{n}','1'), layout: value }];
    const url = URL.createObjectURL(new Blob([serializeWorkspaces(rows)], { type: 'application/json' }));
    const a = document.createElement('a'); a.href = url; a.download = 'openfilm-layouts.json'; a.click(); setTimeout(() => URL.revokeObjectURL(url),1000);
  };
  const importLayouts = async (file?: File) => {
    if (!file) return;
    if (file.size > 256*1024) { setNotice(t('layout.importFailed')); return; }
    try {
      const imported = parseWorkspaces(await file.text()); if (!imported.length) throw new Error();
      let rows = [...saved], added = 0;
      for (const row of imported) {
        if (rows.some(item => item.name === row.name && sameWorkspace(item.layout,row.layout))) continue;
        let name = row.name, suffix = 2;
        while (rows.some(item => item.name.toLocaleLowerCase() === name.toLocaleLowerCase())) name = `${row.name.slice(0,34)} (${suffix++})`;
        const next = keepWorkspace(rows, { ...row, id: crypto.randomUUID(), name });
        if (next) { rows = next; added++; }
      }
      keep(rows); setNotice(t(added ? 'layout.imported' : 'layout.importLimit').replace('{n}',String(added)));
    } catch { setNotice(t('layout.importFailed')); }
    finally { if (importInput.current) importInput.current.value = ''; }
  };
  const remove = (row: SavedWorkspace) => {
    const start = row.id === startId;
    setRemoved({ row, start, at: saved.findIndex(r => r.id === row.id) }); keep(saved.filter(r => r.id !== row.id), start ? withStart(starts, null) : starts);
  };
  /* back where it was in the list, and marked again if it was and none is now */
  const undoRemove = () => {
    if (!removed) return;
    const kept = keepWorkspace(saved, removed.row);
    const next = kept && [...kept.slice(0, removed.at).filter(r => r.id !== removed.row.id), kept.at(-1)!, ...kept.slice(removed.at, -1)];
    if (next) { keep(next, removed.start && !startId ? withStart(starts, removed.row.id) : starts); setRemoved(null); }
    else setNotice(t('layout.nameTaken'));
  };
  /* the menu hung from a button (under its right edge, flipping above it), or opened at the pointer */
  const menuAt = (of: string, event: React.MouseEvent) => {
    if (event.type === 'contextmenu') { event.preventDefault(); menuFrom.current = null; setMenu({ of, x: event.clientX, y: event.clientY, align: 'start' }); return; }
    if (menu?.of === of) { setMenu(null); return; }
    const box = event.currentTarget.getBoundingClientRect();
    menuFrom.current = event.currentTarget as HTMLElement;
    setMenu({ of, x: box.right, y: box.bottom + 4, flipTo: box.top - 4, align: 'end' });
  };
  const label = t('layout.title');
  /* the blocks the presets are named by (the edit's inspector), in this language */
  const beside = besideBlocks(spec).map(b => b.title?.[language] ?? b.title?.en ?? b.id).join(language.startsWith('zh') || language === 'ja' ? '、' : ', ');
  const presetName = (id: string) => id === 'without' ? t('layout.preset_without').replace('{name}', beside)
    : id === 'vertical' ? t('layout.preset_vertical') : beside ? t('layout.preset_with').replace('{name}', beside) : t('layout.shape_standard');
  /* each preset as it would look here; of panels that keep their places, each shape (LAYOUT_SHAPES) with the blocks as
     they are now */
  const presets = fixed
    ? LAYOUT_SHAPES.map(shape => ({ id: shape, label: t(SHAPE_NAMES[shape]), pressed: (value.shape ?? 'standard') === shape, pick: () => onShape?.(shape),
      layout: shape === 'standard' ? { ...value, shape: null, tree: null } : { ...value, shape, tree: value.shape === shape && value.tree ? value.tree : shapeTree(spec, shape) } }))
    : workspacePresets(spec).map(preset => {
      const layout = { ...preset.layout, ...pageOf(value) };
      return { id: preset.id, label: presetName(preset.id), pressed: sameWorkspace(value, layout, spec), pick: () => onChange(layout), layout };
    });
  const own = saved.filter(row => row.layout.mode === mode);
  const full = saved.length >= MAX_WORKSPACES;
  const nameForm = <form key="name" className={styles.nameForm} data-layout-name-form onSubmit={event=>{event.preventDefault();save();}}>
    <input ref={input} aria-label={t('layout.name')} value={editing?.name ?? ''} maxLength={40} aria-invalid={duplicate || undefined} onChange={event=>setEditing(editing && {...editing,name:event.target.value})}/>
    <button type="submit" className={styles.done} disabled={!name||duplicate}>{t('layout.save')}</button>
    <button type="button" className={styles.iconButton} aria-label={t('layout.cancel')} title={t('layout.cancel')} onClick={()=>setEditing(null)}><X size={14}/></button>
  </form>;
  const icon = { size: 16, strokeWidth: 1.7 } as const;
  const shownRow = menu && menu.of !== LIST_MENU ? own.find(row => row.id === menu.of) : undefined;
  const menuItems: ContextMenuEntry[] = shownRow ? [
    { id: 'rename', label: t('layout.rename'), icon: <Pencil {...icon}/>, onSelect: () => begin(shownRow) },
    { id: 'update', label: t('layout.updateCurrent'), icon: <Save {...icon}/>, onSelect: () => { const next = keepWorkspace(saved, { ...shownRow, layout: value }); if (next) keep(next); } },
    shownRow.id === startId
      ? { id: 'start', label: t('layout.startNot'), icon: <StarOff {...icon}/>, onSelect: () => keep(saved, withStart(starts, null)) }
      : { id: 'start', label: t('layout.startNew'), note: t('layout.startNote'), icon: <Star {...icon}/>, onSelect: () => keep(saved, withStart(starts, shownRow.id)) },
    { id: 'sep', separator: true },
    { id: 'delete', label: t('layout.removeShort'), icon: <Trash2 {...icon}/>, danger: true, onSelect: () => remove(shownRow) },
  ] : menu?.of === LIST_MENU ? [
    { id: 'import', label: t('layout.importFile'), icon: <Upload {...icon}/>, disabled: full, hint: full ? t('layout.full') : undefined, onSelect: () => importInput.current?.click() },
    { id: 'export', label: t('layout.exportFile'), icon: <Download {...icon}/>, onSelect: exportLayouts },
  ] : [];
  return <Popover open={open} onOpenChange={show} align="end" placement="bottom" clampToViewport layer={10060}
    onEscapeKeyDown={event => { event.stopPropagation(); if (menu) setMenu(null); else if (editing) setEditing(null); else show(false); }}
    trigger={<button ref={button} data-layout-trigger type="button" disabled={layoutEditing} className={className}
      aria-label={label} title={label} aria-haspopup="dialog" aria-expanded={open} aria-controls={open ? id : undefined}>
      <PanelsRightBottom size={16} aria-hidden />
    </button>}>
    <div ref={panel} id={id} data-layout-menu role="dialog" tabIndex={-1} aria-label={words.layouts} className={styles.menu}>
      {presets.length>1?<section className={styles.group} aria-label={t('layout.presets')}>
        <h3 className={styles.heading}>{t('layout.presets')}</h3>
        <div className={styles.presets} style={{ gridTemplateColumns: `repeat(${Math.min(3, presets.length)}, minmax(0, 1fr))` }}>
          {presets.map(preset=><button key={preset.id} type="button" className={styles.preset} data-layout-preset={preset.id} aria-pressed={preset.pressed} onClick={preset.pick}>
            <span className={styles.thumb}><WorkspacePreview layout={preset.layout} spec={spec} viewport={viewport} hasChat={hasChat} sizes={sizes} className={styles.preview}/></span>
            <span className={styles.presetName}>{preset.label}</span>
          </button>)}
        </div>
      </section>:null}
      <section className={styles.group} data-saved-layouts aria-label={t('layout.savedLayouts')}>
        <div className={styles.headingRow}>
          <h3 className={styles.heading}>{t('layout.savedLayouts')}</h3>
          <button type="button" className={styles.iconButton} aria-label={t('layout.portableMenu')} title={t('layout.portableMenu')} aria-haspopup="menu" aria-expanded={menu?.of===LIST_MENU}
            onClick={event=>menuAt(LIST_MENU,event)}><MoreHorizontal size={16}/></button>
        </div>
        {own.length || editing ? <div className={styles.list}>
          {own.map(row=>{
            if (editing?.id === row.id) return nameForm;
            const start = row.id === startId, same = sameWorkspace(value,row.layout,spec);
            return <div key={row.id} className={styles.row} data-saved-layout={row.name} data-menu-open={menu?.of===row.id || undefined} onContextMenu={event=>menuAt(row.id,event)}>
              <button type="button" className={styles.rowName} aria-label={row.name} aria-describedby={start ? `${id}-start` : undefined} aria-pressed={same} onClick={()=>{onChange(row.layout);setMenu(null);}}>
                <span>{row.name}</span>
                {start?<span id={`${id}-start`} className={styles.startTag} data-start-layout title={t('layout.startNote')}>{t('layout.startTag')}</span>:null}
                {same?<Check size={15} className={styles.tick} aria-hidden/>:null}
              </button>
              <button type="button" className={styles.iconButton} aria-label={t('layout.moreNamed').replace('{name}',row.name)} aria-haspopup="menu" aria-expanded={menu?.of===row.id}
                onClick={event=>menuAt(row.id,event)}><MoreHorizontal size={16}/></button>
            </div>;
          })}
          {editing && !editing.id ? nameForm : null}
        </div> : <p className={styles.empty}>{t('layout.noSaved')}</p>}
        {removed?<div className={styles.removed} role="status"><span>{t('layout.removedNamed').replace('{name}',removed.row.name)}</span><button type="button" onClick={undoRemove}>{t('layout.undoDelete')}</button></div>:null}
        <input ref={importInput} type="file" accept="application/json,.json" hidden onChange={event=>void importLayouts(event.target.files?.[0])}/>
      </section>
      {duplicate?<p role="alert" className={styles.notice}>{t('layout.nameTaken')}</p>:null}
      {notice||storageFailed?<p role="status" className={styles.notice}>{notice||t('layout.storageFailed')}</p>:null}
      <div className={styles.foot}>
        {fixed
          ? <button type="button" onClick={onReset}><RotateCcw size={14}/>{t('layout.shape_reset')}</button>
          : <button type="button" data-layout-edit onClick={()=>{show(false);onEdit();}}><Pencil size={14}/>{t('layout.editLayout')}</button>}
        <button type="button" disabled={full} title={full ? t('layout.full') : undefined} onClick={()=>begin()}><Plus size={15}/>{t('layout.saveCurrentShort')}</button>
      </div>
    </div>
    {menu && menuItems.length ? <ContextMenu x={menu.x} y={menu.y} align={menu.align} flipTo={menu.flipTo} trigger={menuFrom} items={menuItems} onClose={() => setMenu(null)} /> : null}
  </Popover>;
}

/** The words of each shape (lib/workspaces LAYOUT_SHAPES), each named by what it puts where: an arrangement whose panels keep their places. */
const SHAPE_NAMES: Record<LayoutShape, string> = { standard: 'layout.shape_standard', 'portrait-right': 'layout.shape_portraitRight', 'portrait-left': 'layout.shape_portraitLeft' };
