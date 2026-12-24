/** Preview a library file, or edit ratings, tags and collection membership across a selection. */
import * as React from 'react';
import { AudioLines, Check, Expand, FileQuestion, FolderOpen, LayoutGrid, MoreHorizontal, Plus, Star, X } from 'lucide-react';
import { api } from '@/api';
import { useLanguage, useT } from '@/i18n';
import { assetLibrary, type AssetUse } from '@/lib/asset-library';
import { libraryMeta, type FileMeta, type LibraryShelf } from '@/lib/library-meta';
import { openProject } from '@/lib/navigate';
import { refreshSaved, savedActions, savedSources } from '@/lib/saved';
import type { WorkspaceResource } from '@/lib/workspace-resources';
import { ContextMenu, type ContextMenuEntry } from '../ContextMenu';
import { Popover } from '../Popover';
import { fileTint } from './fileTint';
import './LibraryInspector.css';

const sizeOf = (bytes: number) => bytes >= 1e9 ? `${(bytes / 1e9).toFixed(2)} GB` : bytes >= 1e6 ? `${(bytes / 1e6).toFixed(1)} MB` : bytes >= 1e3 ? `${Math.round(bytes / 1e3)} KB` : `${bytes} B`;
const lengthOf = (ms: number) => { const s = Math.round(ms / 1000); return `${Math.floor(s / 60)}:${String(s % 60).padStart(2, '0')}`; };

/** Explicit additions bind the source to the project. Adding it again reuses the existing copy or link. */
export async function takeIntoProject(projectId: string, file: WorkspaceResource): Promise<string | null> {
  const taken = file.path.startsWith('saved/')
    ? (await assetLibrary.add(projectId, file.path, 'copy')).taken
    : await api.takeSaved(projectId, file.path);
  /* Refresh project usage and the chat’s file list. */
  refreshSaved();
  return 'path' in taken ? taken.path : null;
}

/** Click the current rating again to clear it. Arrow keys move within the group. */
export function Stars({ value, onChange, label }: { value: number; onChange: (stars: number) => void; label: string }) {
  const move = (e: React.KeyboardEvent<HTMLButtonElement>, n: number) => {
    if (e.metaKey || e.altKey || e.ctrlKey) return;
    const previous = e.key === 'ArrowLeft' || e.key === 'ArrowUp';
    const next = e.key === 'ArrowRight' || e.key === 'ArrowDown';
    if (!previous && !next) return;
    e.preventDefault();
    e.stopPropagation();
    const index = previous ? (n + 3) % 5 : n % 5;
    e.currentTarget.parentElement?.querySelectorAll('button')[index]?.focus();
    onChange(index + 1);
  };
  return (
    <span className="library-stars" role="radiogroup" aria-label={label}>
      {[1, 2, 3, 4, 5].map((n) => (
        <button key={n} type="button" role="radio" aria-checked={value === n} aria-label={`${n}`} data-on={n <= value || undefined}
          tabIndex={n === (value || 1) ? 0 : -1} onKeyDown={(e) => move(e, n)}
          onClick={() => onChange(value === n ? 0 : n)}>
          <Star size={16} strokeWidth={1.8} fill={n <= value ? 'currentColor' : 'none'} />
        </button>
      ))}
    </span>
  );
}

/**
 * Tags as chips (each taken off by its ×) and a field to add one: the library's tags offered as it is typed, in a menu
 * drawn as Studio's menus are (the browser's own list was drawn by the system, as Windows likes it), ↑ ↓ to move
 * through them, Enter to take one.
 */
export function TagEditor({ tags, known, onAdd, onRemove, inputRef }: {
  tags: readonly string[]; known: readonly string[]; onAdd: (tag: string) => void; onRemove: (tag: string) => void; inputRef?: React.Ref<HTMLInputElement>;
}) {
  const t = useT();
  const listId = React.useId();
  const field = React.useRef<HTMLInputElement | null>(null);
  const [draft, setDraft] = React.useState('');
  const [open, setOpen] = React.useState(false);
  const [active, setActive] = React.useState(-1);
  const needle = draft.trim().toLowerCase();
  const offered = React.useMemo(() => known.filter((tag) => !tags.includes(tag) && tag.toLowerCase() !== needle
    && (!needle || tag.toLowerCase().includes(needle))).slice(0, 40), [known, tags, needle]);
  const shown = open && offered.length > 0;
  const add = (tag = draft.trim()) => { if (tag) onAdd(tag); setDraft(''); setActive(-1); };
  const setRef = (el: HTMLInputElement | null) => {
    field.current = el;
    if (typeof inputRef === 'function') inputRef(el);
    else if (inputRef) (inputRef as React.MutableRefObject<HTMLInputElement | null>).current = el;
  };
  return (
    <div className="library-tags">
      {tags.map((tag) => (
        <span key={tag} className="library-tag" style={fileTint(tag)}>{tag}<button type="button" aria-label={`${t('desktopNavigation.libDelete')} ${tag}`} onClick={() => onRemove(tag)}><X size={11} strokeWidth={2.4} /></button></span>
      ))}
      <input ref={setRef} value={draft} placeholder={t('desktopNavigation.libTagPlaceholder')} aria-label={t('desktopNavigation.libTagsLabel')} maxLength={40}
        role="combobox" aria-autocomplete="list" aria-expanded={shown} aria-controls={shown ? listId : undefined}
        aria-activedescendant={shown && active >= 0 ? `${listId}-${active}` : undefined}
        onChange={(e) => { setDraft(e.target.value); setActive(-1); setOpen(true); }}
        onFocus={() => setOpen(true)}
        onBlur={() => { setOpen(false); add(); }}
        onKeyDown={(e) => {
          e.stopPropagation();
          if (e.nativeEvent.isComposing) return;
          if (shown && (e.key === 'ArrowDown' || e.key === 'ArrowUp')) {
            e.preventDefault();
            const step = e.key === 'ArrowDown' ? 1 : -1;
            setActive((at) => (at < 0 ? (step > 0 ? 0 : offered.length - 1) : (at + step + offered.length) % offered.length));
            return;
          }
          if (e.key === 'ArrowDown' && !shown) { setOpen(true); return; }
          if (e.key === 'Enter' || e.key === ',') { e.preventDefault(); add(shown && active >= 0 ? offered[active] : undefined); return; }
          if (e.key === 'Backspace' && !draft && tags.length) onRemove(tags[tags.length - 1]!);
        }} />
      <Popover open={shown} onOpenChange={setOpen} anchorRef={field} placement="auto" clampToViewport trigger={null}
        onEscapeKeyDown={() => setOpen(false)}>
        <div id={listId} role="listbox" aria-label={t('desktopNavigation.libTagsLabel')} className="of-menu overflow-y-auto"
          style={{ minWidth: Math.max(160, field.current?.offsetWidth ?? 0), maxWidth: 'calc(100vw - 24px)', maxHeight: 'min(240px, var(--popover-max-h, 240px))' }}>
          {offered.map((tag, i) => (
            <button key={tag} id={`${listId}-${i}`} type="button" role="option" aria-selected={i === active} tabIndex={-1}
              className="of-menu-item" data-active={i === active ? '' : undefined}
              onMouseEnter={() => setActive(i)} onMouseDown={(e) => e.preventDefault()} onClick={() => add(tag)}>
              <span className="min-w-0 flex-1 truncate">{tag}</span>
            </button>
          ))}
        </div>
      </Popover>
    </div>
  );
}

/** The menu of the collections made by hand, to add files to one (or a new one, named after). */
export function collectionItems(shelf: LibraryShelf | null, paths: string[], newName: string, onMade: (id: string) => void,
  options?: { included: ReadonlySet<string>; onError: (reason: unknown) => void }): ContextMenuEntry[] {
  const own = (shelf?.collections ?? []).filter((c) => !c.rule && !c.pack);
  return [
    ...own.map((c) => ({
      id: c.id, label: c.name, checked: options?.included.has(c.id), disabled: options?.included.has(c.id),
      onSelect: () => void libraryMeta.collection('add', { id: c.id, paths }).catch(options?.onError),
    })),
    ...(own.length ? [{ id: 'sep-new', separator: true } as const] : []),
    { id: 'new', icon: <Plus size={14} />, label: newName, onSelect: () => void libraryMeta.collection('create', { name: newName, paths }).then((made) => { if (made) onMade(made); }, options?.onError) },
  ];
}

/** Rating submenu for the file context menu in chat. */
export function libraryFileItems(_shelf: LibraryShelf | null, paths: string[], words: { rating: string; none: string; collection: string; newName: string }, _onMade: (id: string) => void): ContextMenuEntry[] {
  return [
    { id: 'rating', icon: <Star size={14} />, label: words.rating,
      submenu: [5, 4, 3, 2, 1, 0].map((n) => ({ id: `r${n}`, label: n ? '★'.repeat(n) : words.none, onSelect: () => void libraryMeta.edit(paths, { rating: n }) })) },
  ];
}

export function LibraryInspector({ files, meta, shelf, projectId, inProject, tagFocus, onClose, onPreview, previewing = false, onCollectionMade, auto }: {
  files: WorkspaceResource[];
  meta: Readonly<Record<string, FileMeta>>;
  shelf: LibraryShelf | null;
  projectId: string | null;
  /** the library's files this film has taken already */
  inProject?: ReadonlySet<string>;
  /** a number changed by "Add tags…": the tag field takes the focus */
  tagFocus: number;
  onClose: () => void;
  onPreview?: (file: WorkspaceResource) => void;
  /** In the single-file viewer, the thumbnail returns to the grid. */
  previewing?: boolean;
  onCollectionMade: (id: string) => void;
  /** whether a click opens this pane (its switch in its head) */
  auto?: { on: boolean; onToggle: () => void };
}) {
  const t = useT();
  const tagField = React.useRef<HTMLInputElement>(null);
  React.useEffect(() => { if (tagFocus) tagField.current?.focus(); }, [tagFocus]);
  const [menu, setMenu] = React.useState<{ x: number; y: number; items: ContextMenuEntry[] } | null>(null);
  const [error, setError] = React.useState<string | null>(null);
  const report = (reason: unknown) => setError(reason instanceof Error ? reason.message : String(reason));
  const paths = files.map((f) => f.path);
  const key = paths.join('\n');
  React.useEffect(() => { setMenu(null); setError(null); }, [key]);

  const file = files.length === 1 ? files[0] : undefined;
  const known = (shelf?.tags ?? []).map((tag) => tag.name);
  // Start from one file's tags, even if the library contains thousands of different tags.
  const common = (meta[paths[0]]?.tags ?? []).filter((tag) => paths.every((path) => meta[path]?.tags?.includes(tag)));
  const ratings = new Set(paths.map((path) => meta[path]?.rating ?? 0));
  const edit = (change: Parameters<typeof libraryMeta.edit>[1]) => {
    setError(null);
    void libraryMeta.edit(paths, change).catch(report);
  };

  // A partial membership can be completed from the menu, or removed from the chip.
  const memberships = React.useMemo(() => {
    const selected = new Set(files.map((f) => meta[f.path]?.id));
    return (shelf?.collections ?? []).flatMap((c) => {
      if (c.rule || c.pack || !c.ids) return [];
      const count = c.ids.reduce((n, id) => n + Number(selected.has(id)), 0);
      return count ? [{ id: c.id, name: c.name, count }] : [];
    });
  }, [files, meta, shelf]);
  const collectionMenu = (from: HTMLElement) => {
    const box = from.getBoundingClientRect();
    const included = new Set(memberships.filter((c) => c.count === files.length).map((c) => c.id));
    setError(null);
    setMenu({ x: box.left, y: box.bottom + 6, items: collectionItems(shelf, paths, t('desktopNavigation.libNewCollectionName'), onCollectionMade, { included, onError: report }) });
  };
  return (
    <aside data-library-details data-file-inspector aria-label={t('desktopNavigation.libDetails')} className="library-details">
      <div className="library-details-head">
        <h2>{files.length <= 1 ? t('desktopNavigation.libDetailsPane') : t('desktopNavigation.libSelected').replace('{n}', String(files.length))}</h2>
        {auto ? <AutoOpen on={auto.on} onToggle={auto.onToggle} /> : null}
        <button type="button" className="side-page-icon" aria-label={t('switcher.close')} onClick={onClose}><X size={16} aria-hidden /></button>
      </div>
      {error ? <div role="alert" className="library-file-error">{error}<button type="button" aria-label={t('switcher.close')} onClick={() => setError(null)}><X size={14} /></button></div> : null}
      {!files.length ? <div className="files-details-empty">
        <p>{t('desktopNavigation.libPickToSee')}</p>
      </div> : <div key={key} className="library-details-scroll">
        <section className="library-details-top">
          {file ? <FilePreview file={file} onPreview={onPreview} previewing={previewing} /> : <>
            <div className="library-mosaic">
              {files.slice(0, 4).map((f, i) => <Thumb key={f.path} file={f} more={i === 3 ? files.length - 4 : 0} />)}
            </div>
            <dl className="library-details-facts">
              <dt>{t('desktopNavigation.libSize')}</dt>
              <dd>{sizeOf(files.reduce((sum, f) => sum + f.size, 0))}</dd>
            </dl>
          </>}
          <div className="library-prop library-file-rating">
            <span>{t('desktopNavigation.libRating')}</span>
            <Stars value={ratings.size === 1 ? [...ratings][0] : 0} label={t('desktopNavigation.libRating')} onChange={(rating) => edit({ rating })} />
            {ratings.size > 1 ? <span className="library-file-mixed">{t('desktopNavigation.libMixed')}</span> : null}
          </div>
        </section>
        <section className="library-details-props">
          <div className="library-prop">
            <span>{t(file ? 'desktopNavigation.libTagsLabel' : 'desktopNavigation.libCommonTags')}</span>
            <TagEditor tags={common} known={known} inputRef={tagField}
              onAdd={(tag) => edit({ tags: { add: [tag] } })} onRemove={(tag) => edit({ tags: { remove: [tag] } })} />
          </div>
          <div className="library-prop library-file-groups">
            <span>{t('desktopNavigation.libInCollections')}</span>
            <div className="library-tags">
              {memberships.map((c) => (
                <span key={c.id} className="library-tag library-file-collection">
                  {c.name}
                  {c.count < files.length ? <small>{c.count}/{files.length}</small> : null}
                  <button type="button" aria-label={`${t('desktopNavigation.libRemoveFromCollection')} ${c.name}`} title={t('desktopNavigation.libRemoveFromCollection')}
                    onClick={() => { setError(null); void libraryMeta.collection('remove', { id: c.id, paths }).catch(report); }}>
                    <X size={11} strokeWidth={2.4} />
                  </button>
                </span>
              ))}
              <button type="button" className="library-tag-add" aria-haspopup="menu" aria-label={t('desktopNavigation.libAddToCollection')} title={t('desktopNavigation.libAddToCollection')} onClick={(e) => collectionMenu(e.currentTarget)}>
                <Plus size={14} strokeWidth={2} aria-hidden />{memberships.length ? null : t('desktopNavigation.libAddToCollection')}
              </button>
            </div>
          </div>
          {file ? <FileNote note={meta[file.path]?.note ?? ''} onSave={(note) => edit({ note })} /> : null}
        </section>
        {file ? <FileFacts file={file} projectId={projectId} inProject={Boolean(inProject?.has(file.path))} /> : null}
      </div>}
      {menu ? <ContextMenu x={menu.x} y={menu.y} items={menu.items} onClose={() => setMenu(null)} /> : null}
    </aside>
  );
}

function FileNote({ note, onSave }: { note: string; onSave: (value: string) => void }) {
  const t = useT();
  const [draft, setDraft] = React.useState(note);
  React.useEffect(() => { setDraft(note); }, [note]);
  return (
    <label className="library-prop">
      <span>{t('desktopNavigation.libNoteLabel')}</span>
      <textarea className="library-note" value={draft} placeholder={t('desktopNavigation.libNotePlaceholder')} rows={2} maxLength={2000}
        onChange={(e) => setDraft(e.target.value)} onBlur={() => { if (draft !== note) onSave(draft); }}
        onKeyDown={(e) => {
          e.stopPropagation();
          if (e.nativeEvent.isComposing) return;
          if (e.key === 'Enter' && (e.ctrlKey || e.metaKey)) e.currentTarget.blur();
          if (e.key === 'Escape') setDraft(note);
        }} />
    </label>
  );
}

function Thumb({ file, more }: { file: WorkspaceResource; more: number }) {
  const poster = file.kind === 'image' ? savedSources.still?.(file) ?? savedSources.file(file) : savedSources.poster?.(file) ?? savedSources.pagePoster?.(file);
  return (
    <span className="library-thumb" title={file.name}>
      {poster ? <img src={poster} alt="" draggable={false} /> : file.kind === 'audio' ? <AudioLines size={18} aria-hidden /> : <FileQuestion size={18} strokeWidth={1.5} aria-hidden />}
      {more > 0 ? <span>+{more}</span> : null}
    </span>
  );
}

/** Estimate representative colors from the already decoded preview. A denied canvas read (e.g. a
 * local image served on another origin) simply leaves out the palette. */
function imagePalette(image: HTMLImageElement): string[] {
  try {
    const sample = document.createElement('canvas');
    sample.width = sample.height = 40;
    const ctx = sample.getContext('2d');
    if (!ctx) return [];
    ctx.drawImage(image, 0, 0, sample.width, sample.height);
    const pixels = ctx.getImageData(0, 0, sample.width, sample.height).data;
    const bins = new Map<number, { r: number; g: number; b: number; count: number }>();
    for (let i = 0; i < pixels.length; i += 4) {
      if (pixels[i + 3] < 160) continue;
      const r = pixels[i], g = pixels[i + 1], b = pixels[i + 2];
      const key = (r >> 5) * 64 + (g >> 5) * 8 + (b >> 5);
      const bin = bins.get(key) ?? { r: 0, g: 0, b: 0, count: 0 };
      bin.r += r; bin.g += g; bin.b += b; bin.count++;
      bins.set(key, bin);
    }
    const colors: number[][] = [];
    for (const bin of [...bins.values()].sort((a, b) => b.count - a.count)) {
      const rgb = [bin.r, bin.g, bin.b].map((v) => Math.round(v / bin.count));
      if (colors.some(([r, g, b]) => Math.hypot(r - rgb[0], g - rgb[1], b - rgb[2]) < 44)) continue;
      colors.push(rgb);
      if (colors.length >= 7) break;
    }
    const lightness = ([r, g, b]: number[]) => 0.21 * r + 0.72 * g + 0.07 * b;
    return colors.sort((a, b) => lightness(a) - lightness(b))
      .map((rgb) => '#' + rgb.map((v) => v.toString(16).padStart(2, '0')).join('').toUpperCase());
  } catch { return []; }
}

function Picture({ children, name, onOpen, previewing }: {
  children: React.ReactNode; name: string; onOpen?: () => void; previewing: boolean;
}) {
  const t = useT();
  if (!onOpen) return <div className="library-details-picture">{children}</div>;
  const action = previewing ? t('assetDrawer.closePreview') : `${t('chatHome.preview')} ${name}`;
  return (
    <button type="button" className="library-details-picture" aria-label={action} title={action} data-previewing={previewing || undefined} onClick={onOpen}>
      {children}
      <span aria-hidden className="library-picture-action">{previewing ? <LayoutGrid size={15} /> : <Expand size={15} />}</span>
    </button>
  );
}

function ImagePreview({ src, ...props }: { src: string; name: string; onOpen?: () => void; previewing: boolean }) {
  const t = useT();
  const [colors, setColors] = React.useState<string[]>([]);
  const [copied, setCopied] = React.useState<string | null>(null);
  const [manual, setManual] = React.useState<string | null>(null);
  React.useEffect(() => {
    if (!copied) return;
    const timer = window.setTimeout(() => setCopied(null), 1300);
    return () => window.clearTimeout(timer);
  }, [copied]);
  const copy = async (color: string) => {
    try {
      await navigator.clipboard.writeText(color);
      setCopied(color);
      setManual(null);
    } catch { setManual(color); }
  };
  return <>
    <Picture {...props}>
      <img src={src} alt={props.name} onLoad={(e) => setColors(imagePalette(e.currentTarget))} />
    </Picture>
    {colors.length ? (
      <div className="library-file-palette">
        {colors.map((color) => {
          const label = t('desktopNavigation.libCopyColor').replace('{color}', color);
          return <button key={color} type="button" title={label} aria-label={label} onClick={() => void copy(color)}>
            <span style={{ backgroundColor: color }}>{copied === color ? <Check size={13} strokeWidth={3} color="#fff" aria-hidden /> : null}</span>
          </button>;
        })}
        <span role="status" className="sr-only">{copied ? `${t('article.copied')} ${copied}` : ''}</span>
      </div>
    ) : null}
    {manual ? <output className="library-file-manual">{manual}</output> : null}
  </>;
}

function FilePreview({ file, onPreview, previewing }: { file: WorkspaceResource; onPreview?: (file: WorkspaceResource) => void; previewing: boolean }) {
  const t = useT();
  const open = onPreview && (() => onPreview(file));
  const src = savedSources.file(file);
  const picture = savedSources.still?.(file) ?? src;
  const poster = savedSources.poster?.(file) ?? savedSources.pagePoster?.(file);
  const ext = file.name.includes('.') ? file.name.split('.').pop()!.toUpperCase() : '';
  return <>
    {file.kind === 'image' ? <ImagePreview key={picture} src={picture} name={file.name} onOpen={open} previewing={previewing} />
      : previewing && open ? <Picture name={file.name} previewing onOpen={open}>
        {poster ? <img src={poster} alt={file.name} /> : <Thumb file={file} more={0} />}
      </Picture>
      : file.kind === 'video' ? <div className="library-details-picture"><video key={src} src={src} poster={poster} controls /></div>
      : file.kind === 'audio' ? <div className="library-details-picture library-file-audio">
        <AudioLines size={30} strokeWidth={1.4} aria-hidden /><audio key={src} src={src} controls className="w-full" />
      </div>
      : poster ? <div className="library-details-picture"><img key={poster} src={poster} alt={file.name} /></div>
      : <div className="library-details-file"><FileQuestion size={22} strokeWidth={1.5} aria-hidden /><span>{ext}</span></div>}
    <div className="library-details-name">
      <h3 title={file.name}>{file.name}</h3>
      <button type="button" onClick={() => savedActions.reveal(file.path)} className="library-details-reveal"
        aria-label={t('exportTray.reveal')} title={t('exportTray.reveal')}>
        <FolderOpen size={16} strokeWidth={1.7} aria-hidden />
      </button>
    </div>
  </>;
}

function FileFacts({ file, projectId, inProject }: { file: WorkspaceResource; projectId: string | null; inProject: boolean }) {
  const t = useT();
  const language = useLanguage();
  const word = file.kind === 'mg' ? 'page' : file.kind;
  const [uses, setUses] = React.useState<AssetUse[] | null | undefined>(null);
  const [adding, setAdding] = React.useState(false);
  const [message, setMessage] = React.useState<string | null>(null);
  // A binding can outlive a deleted project copy. Explicitly adding it again repairs the binding.
  const present = uses?.find(use => use.id === projectId)?.present ?? inProject;
  React.useEffect(() => {
    if (adding) return;
    let live = true;
    void assetLibrary.usage(file.path).then((list) => { if (live) setUses(list); }, () => { if (live) setUses(undefined); });
    return () => { live = false; };
  }, [file.path, inProject, adding]);
  const facts: [string, string][] = [
    [t('desktopNavigation.libKind'), `${t(`media.filter_${word}`)}${file.name.includes('.') ? ` · ${file.name.split('.').pop()!.toUpperCase()}` : ''}`],
    ...(file.w && file.h ? [[t('desktopNavigation.libDimensions'), `${file.w} × ${file.h}`] as [string, string]] : []),
    ...(file.durationMs ? [[t('desktopNavigation.libDuration'), lengthOf(file.durationMs)] as [string, string]] : []),
    [t('desktopNavigation.libSize'), sizeOf(file.size)],
    [t('desktopNavigation.libModified'), new Date(file.mtimeMs).toLocaleString(language, { dateStyle: 'medium', timeStyle: 'short' })],
    [t('desktopNavigation.libWhere'), file.dir || '/'],
  ];
  const addHere = async (id: string) => {
    setAdding(true);
    try {
      await takeIntoProject(id, file);
      setMessage(t('desktopNavigation.libAddedHere'));
    } catch (reason) {
      setMessage(reason instanceof Error ? reason.message : String(reason));
    } finally { setAdding(false); }
  };

  return <>
    <section className="library-details-block">
      <h4>{t('desktopNavigation.libInfo')}</h4>
      <dl className="library-details-facts">
        {facts.map(([name, value]) => <React.Fragment key={name}><dt>{name}</dt><dd>{value}</dd></React.Fragment>)}
      </dl>
    </section>
    <section className="library-details-block library-details-uses" aria-label={t('desktopNavigation.libUsedIn')}>
      <h4>{t('desktopNavigation.libUsedIn')}</h4>
      {uses === null ? <p>…</p> : !uses ? <p>{t('desktopNavigation.libOffline')}</p> : uses.length ? (
        <ul>
          {uses.map((use) => (
            <li key={use.id}>
              <button type="button" onClick={() => openProject(use.id)}>
                <span>{use.name}</span>
                <small>{!use.present ? t('desktopNavigation.libOffline') : use.uses ? t(use.uses === 1 ? 'desktopNavigation.libUseOne' : 'desktopNavigation.libUses').replace('{n}', String(use.uses)) : t('desktopNavigation.libUseKept')}</small>
              </button>
            </li>
          ))}
        </ul>
      ) : <p>{t('desktopNavigation.libUsedNone')}</p>}
      {projectId && !file.bundle && !file.link?.missing && !present ? (
        <button type="button" className="library-file-join" disabled={adding} onClick={() => void addHere(projectId)}>
          <Plus size={14} aria-hidden />{t('desktopNavigation.libAddHere')}
        </button>
      ) : null}
      {message ? <p role="status" className="library-details-said">{message}</p> : null}
    </section>
  </>;
}

/**
 * The details pane's options, under the … of its head: whether a click on a file or a thing opens the pane (ticked:
 * the first click opens it; not: only its switch in the toolbar does).
 */
export function AutoOpen({ on, onToggle }: { on: boolean; onToggle: () => void }) {
  const t = useT();
  const more = React.useRef<HTMLButtonElement>(null);
  const [menu, setMenu] = React.useState<{ x: number; y: number } | null>(null);
  return <>
    <button ref={more} type="button" className="side-page-icon" data-auto-open={on ? 'on' : 'off'} aria-haspopup="menu" aria-expanded={Boolean(menu)}
      aria-label={t('desktopNavigation.more')} title={t('desktopNavigation.more')}
      onClick={(event) => { const box = event.currentTarget.getBoundingClientRect(); setMenu(menu ? null : { x: box.right, y: box.bottom + 6 }); }}>
      <MoreHorizontal size={16} strokeWidth={1.8} aria-hidden />
    </button>
    {menu ? <ContextMenu x={menu.x} y={menu.y} align="end" trigger={more} onClose={() => setMenu(null)}
      items={[{ id: 'auto-open', label: t('desktopNavigation.libAutoPreview'), checked: on, onSelect: onToggle }]} /> : null}
  </>;
}
