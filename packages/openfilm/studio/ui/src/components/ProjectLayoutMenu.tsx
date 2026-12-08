/**
 * One workspace control for every arrangement (the edit's, the canvas's, a plugin's): its own blocks' presets (of panels
 * that keep their places, Cut's, its shapes), its rearranging (not of those), and its saved layouts
 * (自定义布局), portable, one of them marked as the one new conversations and timelines open in (lib/use-workspaces).
 * The chat's column and the assets are the app's, placed from the chat's … menu.
 */
import React from 'react';
import { Check, Download, GripVertical, MoreHorizontal, PanelsRightBottom, Pencil, Plus, RotateCcw, Save, Star, StarOff, Trash2, Upload, X } from 'lucide-react';
import { useLanguage, useT } from '@/i18n';
import { LAYOUT_SHAPES, MAX_WORKSPACES, keepWorkspace, pageOf, parseWorkspaces, sameWorkspace, serializeWorkspaces, shapeTree, workspacePresets, type ArrangementSpec, type LayoutShape, type SavedWorkspace, type WorkspaceLayout, type WorkspaceStarts } from '@/lib/workspaces';
import { keepSavedWorkspaces, useSavedWorkspaces } from '@/lib/use-workspaces';
import type { BlockRoom, DrawnBlock } from '@/lib/workspace-preview';
import { usePlugins } from '@/lib/plugins';
import { WorkspacePreview } from './WorkspacePreview';
import { Popover } from './Popover';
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

export function ProjectLayoutMenu({ className, value, spec, title, onChange, onReset, onShape, hasChat, onEdit, layoutEditing, storageFailed, viewport, sizes }: {
  className?: string; value: WorkspaceLayout; spec: ArrangementSpec; title?: Readonly<Record<string, string>>; onChange: (layout: WorkspaceLayout) => void; onReset: () => void;
  /** panels that keep their places (`fixedLayout`, Cut's): one of their shapes picked (lib/workspaces LAYOUT_SHAPES) */
  onShape?: (shape: LayoutShape) => void;
  viewport: {width:number;height:number}; sizes: (layout: WorkspaceLayout, room: BlockRoom) => Readonly<Record<string, DrawnBlock>>;
  hasChat: boolean; onEdit: () => void; layoutEditing?: boolean; storageFailed?: boolean;
}) {
  const t = useT();
  const words = useArrangementWords(value.mode, title);
  const fixed = Boolean(spec.fixedLayout);
  const [open, setOpen] = React.useState(false);
  React.useEffect(() => { if (layoutEditing) setOpen(false); }, [layoutEditing]);
  /* the saved layouts (自定义布局), and the one this arrangement's new conversations and timelines open in */
  const { rows: saved, starts } = useSavedWorkspaces();
  const mode = value.mode;
  const startId = starts[mode] ?? null;
  const [editing, setEditing] = React.useState<{ id: string | null; name: string } | null>(null);
  const [actions, setActions] = React.useState<string | null>(null);
  const [notice, setNotice] = React.useState('');
  const [removed, setRemoved] = React.useState<{ row: SavedWorkspace; start: boolean } | null>(null);
  const input = React.useRef<HTMLInputElement>(null), importInput = React.useRef<HTMLInputElement>(null);
  const button = React.useRef<HTMLButtonElement>(null), panel = React.useRef<HTMLDivElement>(null);
  const id = React.useId();
  React.useEffect(() => {
    if (!open) return;
    setEditing(null); setActions(null); setNotice(''); setRemoved(null);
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
  const begin = (row?: SavedWorkspace) => { setActions(null); setEditing({ id: row?.id ?? null, name: row?.name ?? t('layout.untitled').replace('{n}',String(saved.length+1)) }); };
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
  const label = t('layout.title');
  /* each preset as it would look here: the page's panels where they are now (they are not the preset's); of panels
     that keep their places, each shape (LAYOUT_SHAPES) with the blocks as they are now */
  const presets = fixed
    ? LAYOUT_SHAPES.map(shape => ({ id: shape, label: t(SHAPE_NAMES[shape]), pressed: (value.shape ?? 'standard') === shape, pick: () => onShape?.(shape),
      layout: shape === 'standard' ? { ...value, shape: null, tree: null } : { ...value, shape, tree: value.shape === shape && value.tree ? value.tree : shapeTree(spec, shape) } }))
    : workspacePresets(spec).map(preset => {
      const layout = { ...preset.layout, ...pageOf(value) };
      return { id: preset.id, label: t(`layout.preset_${preset.id}`), pressed: sameWorkspace(value, layout, spec), pick: () => onChange(layout), layout };
    });
  const own = saved.filter(row => row.layout.mode === mode);
  return <Popover open={open} onOpenChange={show} align="end" placement="bottom" clampToViewport layer={10060}
    onEscapeKeyDown={event => { event.stopPropagation(); if (editing) setEditing(null); else if (actions) setActions(null); else show(false); }}
    trigger={<button ref={button} data-layout-trigger type="button" disabled={layoutEditing} className={className}
      aria-label={label} title={label} aria-haspopup="dialog" aria-expanded={open} aria-controls={open ? id : undefined}>
      <PanelsRightBottom size={16} aria-hidden />
    </button>}>
    <div ref={panel} id={id} data-layout-menu role="dialog" tabIndex={-1} aria-label={t('layout.title')} className={styles.menu}>
      <div className={styles.heading}><strong>{t('layout.title')}</strong><button type="button" className={styles.reset} onClick={onReset}><RotateCcw size={12}/>{t(fixed ? 'layout.shape_reset' : 'layout.restoreDefault')}</button></div>
      <p className={styles.modeLabel}>{words.layouts}</p>
      {presets.length>1?<div className={styles.presets}>{presets.map(preset=><button key={preset.id} type="button" data-layout-preset={preset.id} aria-label={preset.label} aria-pressed={preset.pressed} onClick={preset.pick}><WorkspacePreview layout={preset.layout} spec={spec} viewport={viewport} hasChat={hasChat} sizes={sizes} className={styles.preview}/><span>{preset.label}</span></button>)}</div>:null}
      {fixed?null:<button type="button" className={styles.editLayout} onClick={()=>{show(false);onEdit();}}><GripVertical size={15}/><span>{t('layout.editLayout')}</span><Pencil size={13}/></button>}
      <section className={styles.section} data-saved-layouts><div className={styles.customHeading}><h3>{t('layout.savedLayouts')}</h3><span>{saved.length}/{MAX_WORKSPACES}</span><button type="button" disabled={saved.length>=MAX_WORKSPACES} aria-label={t('layout.saveCurrentShort')} onClick={()=>begin()}><Plus size={14}/>{t('layout.saveCurrentShort')}</button></div>
        {editing?<form className={styles.nameForm} onSubmit={event=>{event.preventDefault();save();}}><input ref={input} aria-label={t('layout.name')} value={editing.name} maxLength={40} onChange={event=>setEditing({...editing,name:event.target.value})}/><button type="button" className={styles.iconButton} aria-label={t('layout.cancel')} onClick={()=>setEditing(null)}><X size={13}/></button><button type="submit" className={styles.done} disabled={!name||duplicate}>{t('layout.save')}</button></form>:null}
        {own.map(row=>{
          const start = row.id === startId, same = sameWorkspace(value,row.layout,spec);
          return <div key={row.id} className={styles.slot} data-saved-layout={row.name}><div className={styles.slotRow}><button type="button" className={styles.savedName} aria-pressed={same} onClick={()=>{onChange(row.layout);setActions(null);}}><span>{row.name}</span>{same?<Check size={13}/>:null}</button>{start?<span className={styles.startTag} data-start-layout>{t('layout.startTag')}</span>:null}<button type="button" className={styles.iconButton} aria-label={t('layout.moreNamed').replace('{name}',row.name)} aria-expanded={actions===row.id} onClick={()=>setActions(actions===row.id?null:row.id)}><MoreHorizontal size={15}/></button></div>
            {actions===row.id?<div className={styles.actions}>
              <button type="button" onClick={()=>begin(row)}><Pencil size={12}/>{t('layout.rename')}</button>
              <button type="button" onClick={()=>{const next=keepWorkspace(saved,{...row,layout:value});if(next)keep(next);setActions(null);}}><Save size={12}/>{t('layout.update')}</button>
              <button type="button" onClick={()=>{keep(saved,withStart(starts,start?null:row.id));setActions(null);}}>{start?<StarOff size={12}/>:<Star size={12}/>}{t(start?'layout.startNot':'layout.startNew')}</button>
              <button type="button" onClick={()=>{setRemoved({row,start});keep(saved.filter(r=>r.id!==row.id),start?withStart(starts,null):starts);setActions(null);}}><Trash2 size={12}/>{t('layout.removeShort')}</button>
            </div>:null}</div>;
        })}
        {!own.length&&!editing?<p className={styles.hint}>{t('layout.noSaved')}</p>:own.length&&!startId?<p className={styles.hint}>{t('layout.startNone')}</p>:null}
        {removed?<button type="button" className={styles.reset} onClick={()=>{const next=keepWorkspace(saved,removed.row);if(next){keep(next,removed.start&&!startId?withStart(starts,removed.row.id):starts);setRemoved(null);}else setNotice(t('layout.nameTaken'));}}><RotateCcw size={12}/>{t('layout.undoDelete')}</button>:null}
        <div className={styles.portable}><button type="button" onClick={()=>importInput.current?.click()}><Upload size={13}/>{t('layout.import')}</button><button type="button" onClick={exportLayouts}><Download size={13}/>{t('layout.export')}</button><input ref={importInput} type="file" accept="application/json,.json" hidden onChange={event=>void importLayouts(event.target.files?.[0])}/></div>
      </section>
      {duplicate?<p role="alert" className={styles.notice}>{t('layout.nameTaken')}</p>:null}
      {notice||storageFailed?<p role="status" className={styles.notice}>{notice||t('layout.storageFailed')}</p>:null}
    </div>
  </Popover>;
}

/** The words of each shape of an arrangement whose panels keep their places (lib/workspaces LAYOUT_SHAPES), each named by what it puts where. */
const SHAPE_NAMES: Record<LayoutShape, string> = { standard: 'layout.shape_standard', 'portrait-right': 'layout.shape_portraitRight', 'portrait-left': 'layout.shape_portraitLeft' };
