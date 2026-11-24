/**
 * The Library page's panel at its right (components/LibraryPage), as an asset manager's inspector is:
 *
 *   one file   itself large (a picture, a video or a sound to play), its name and star, its stars (0 to 5), its tags (a
 *              tag typed and Enter; one of the library's offered as it is typed), a note, the collections it is in
 *              (added to one from here), its facts, the films it is used in (each opened from there), and the ways
 *              to hand it to this film (add it, point at it in the chat, show it in the file manager);
 *   several    how many, a few of them, and what is done to all of them at once: tags (those all of them have, each
 *              taken off all; one typed added to all), stars, a star, a collection, added to this film.
 */
import * as React from 'react';
import { AudioLines, Check, FileQuestion, FolderOpen, Plus, Star, X } from 'lucide-react';
import { api } from '@/api';
import { useLanguage, useT } from '@/i18n';
import { assetLibrary, type AssetUse } from '@/lib/asset-library';
import { studioHost } from '@/lib/host';
import { libraryMeta, type FileMeta, type LibraryShelf } from '@/lib/library-meta';
import { openProject } from '@/lib/navigate';
import { refreshSaved, savedActions, savedSources, starSaved } from '@/lib/saved';
import { fileRef } from '@/lib/studio-refs';
import type { WorkspaceResource } from '@/lib/workspace-resources';
import { ContextMenu, type ContextMenuEntry } from '../ContextMenu';

const sizeOf = (bytes: number) => bytes >= 1e9 ? `${(bytes / 1e9).toFixed(2)} GB` : bytes >= 1e6 ? `${(bytes / 1e6).toFixed(1)} MB` : `${Math.max(1, Math.round(bytes / 1e3))} KB`;
const lengthOf = (ms: number) => { const s = Math.round(ms / 1000); return `${Math.floor(s / 60)}:${String(s % 60).padStart(2, '0')}`; };

/** A file brought into this film (its own copy or link there): its path in the project. */
export async function takeIntoFilm(projectId: string, file: WorkspaceResource): Promise<string | null> {
  const taken = await api.takeSaved(projectId, file.path);
  /* the Library page's "In this film" and the chat's Assets follow */
  refreshSaved();
  return 'path' in taken ? taken.path : null;
}

/** Five stars: the one pressed sets them, the same one again none. */
export function Stars({ value, onChange, label }: { value: number; onChange: (stars: number) => void; label: string }) {
  return (
    <span className="library-stars" role="radiogroup" aria-label={label}>
      {[1, 2, 3, 4, 5].map((n) => (
        <button key={n} type="button" role="radio" aria-checked={value === n} aria-label={`${n}`} data-on={n <= value || undefined}
          onClick={() => onChange(value === n ? 0 : n)}>
          <Star size={16} strokeWidth={1.8} fill={n <= value ? 'currentColor' : 'none'} />
        </button>
      ))}
    </span>
  );
}

/** Tags as chips (each taken off by its ×) and a field to add one (the library's tags offered as it is typed). */
export function TagEditor({ tags, known, onAdd, onRemove, inputRef }: {
  tags: readonly string[]; known: readonly string[]; onAdd: (tag: string) => void; onRemove: (tag: string) => void; inputRef?: React.Ref<HTMLInputElement>;
}) {
  const t = useT();
  const id = React.useId();
  const [draft, setDraft] = React.useState('');
  const add = () => { const tag = draft.trim(); if (tag) onAdd(tag); setDraft(''); };
  return (
    <div className="library-tags">
      {tags.map((tag) => (
        <span key={tag} className="library-tag">{tag}<button type="button" aria-label={`${t('desktopNavigation.libDelete')} ${tag}`} onClick={() => onRemove(tag)}><X size={11} strokeWidth={2.4} /></button></span>
      ))}
      <input ref={inputRef} list={id} value={draft} placeholder={t('desktopNavigation.libTagPlaceholder')} aria-label={t('desktopNavigation.libTagsLabel')} maxLength={40}
        onChange={(e) => setDraft(e.target.value)} onBlur={add}
        onKeyDown={(e) => {
          e.stopPropagation();
          if ((e.key === 'Enter' || e.key === ',') && !e.nativeEvent.isComposing) { e.preventDefault(); add(); }
          if (e.key === 'Backspace' && !draft && tags.length) onRemove(tags[tags.length - 1]!);
        }} />
      <datalist id={id}>{known.filter((tag) => !tags.includes(tag)).slice(0, 40).map((tag) => <option key={tag} value={tag} />)}</datalist>
    </div>
  );
}

/** The menu of the collections made by hand, to add files to one (or a new one, named after). */
export function collectionItems(shelf: LibraryShelf | null, paths: string[], newName: string, onMade: (id: string) => void): ContextMenuEntry[] {
  const own = (shelf?.collections ?? []).filter((c) => !c.rule && !c.pack);
  return [
    ...own.map((c) => ({ id: c.id, label: c.name, onSelect: () => void libraryMeta.collection('add', { id: c.id, paths }) })),
    ...(own.length ? [{ id: 'sep-new', separator: true } as const] : []),
    { id: 'new', icon: <Plus size={14} />, label: newName, onSelect: () => void libraryMeta.collection('create', { name: newName, paths }).then((made) => { if (made) onMade(made); }) },
  ];
}

/** "Add to Assets": files of 文件 into a pack of the person's own (a new one, or one they have), the files staying put. */
export function assetPackItems(shelf: LibraryShelf | null, paths: string[], newName: string, onMade: (id: string) => void): ContextMenuEntry[] {
  const own = (shelf?.collections ?? []).filter((c) => c.pack);
  return [
    ...own.map((c) => ({ id: c.id, label: c.name, onSelect: () => void libraryMeta.collection('add', { id: c.id, paths }) })),
    ...(own.length ? [{ id: 'sep-new', separator: true } as const] : []),
    { id: 'new', icon: <Plus size={14} />, label: newName, onSelect: () => void libraryMeta.collection('create', { name: newName, paths, pack: true }).then((made) => { if (made) onMade(made); }) },
  ];
}

/** A file of the Library's right-click, wherever it is listed (its page, the chat's Assets): its stars, a collection. */
export function libraryFileItems(_shelf: LibraryShelf | null, paths: string[], words: { rating: string; none: string; collection: string; newName: string }, _onMade: (id: string) => void): ContextMenuEntry[] {
  return [
    { id: 'rating', icon: <Star size={14} />, label: words.rating,
      submenu: [5, 4, 3, 2, 1, 0].map((n) => ({ id: `r${n}`, label: n ? '★'.repeat(n) : words.none, onSelect: () => void libraryMeta.edit(paths, { rating: n }) })) },
  ];
}

export function LibraryInspector({ files, meta, starred, shelf, projectId, inFilm, tagFocus, onClose, onCollectionMade, onPackMade }: {
  files: WorkspaceResource[];
  meta: Readonly<Record<string, FileMeta>>;
  starred: ReadonlySet<string>;
  shelf: LibraryShelf | null;
  projectId: string | null;
  /** the library's files this film has taken already */
  inFilm?: ReadonlySet<string>;
  /** a number changed by "Add tags…": the tag field takes the focus */
  tagFocus: number;
  onClose: () => void;
  onCollectionMade: (id: string) => void;
  /** a pack of the person's own just made (素材): shown */
  onPackMade?: (id: string) => void;
}) {
  const t = useT();
  const tagField = React.useRef<HTMLInputElement>(null);
  React.useEffect(() => { if (tagFocus) tagField.current?.focus(); }, [tagFocus]);
  const [said, setSaid] = React.useState<string | null>(null);
  const [menu, setMenu] = React.useState<{ x: number; y: number; items: ContextMenuEntry[] } | null>(null);
  const paths = files.map((f) => f.path);
  const key = paths.join('\n');
  React.useEffect(() => { setSaid(null); }, [key]);
  const known = (shelf?.tags ?? []).map((tag) => tag.name);
  const collectionMenu = (from: HTMLElement) => {
    const box = from.getBoundingClientRect();
    setMenu({ x: box.left, y: box.bottom + 6, items: collectionItems(shelf, paths, t('desktopNavigation.libNewCollectionName'), onCollectionMade) });
  };
  /* into 素材: a pack of the person's own */
  const assetMenu = (from: HTMLElement) => {
    const box = from.getBoundingClientRect();
    setMenu({ x: box.left, y: box.bottom + 6, items: assetPackItems(shelf, paths, t('desktopNavigation.libNewPackName'), onPackMade ?? (() => {})) });
  };
  const head = (title: string) => (
    <div className="library-details-head">
      <h2>{title}</h2>
      <button type="button" className="side-page-icon" aria-label={t('switcher.close')} onClick={onClose}><X size={16} aria-hidden /></button>
    </div>
  );
  const addAll = async () => {
    if (!projectId) return;
    try {
      let n = 0;
      for (const file of files) { if (await takeIntoFilm(projectId, file)) n += 1; }
      setSaid(t('desktopNavigation.libAddedMany').replace('{n}', String(n)));
    } catch (e) { setSaid(e instanceof Error ? e.message : String(e)); }
  };
  const menuEl = menu ? <ContextMenu x={menu.x} y={menu.y} items={menu.items} onClose={() => setMenu(null)} /> : null;

  /* several: what is done to all of them */
  if (files.length > 1) {
    const common = known.filter((tag) => files.every((f) => meta[f.path]?.tags?.includes(tag)));
    const ratings = new Set(files.map((f) => meta[f.path]?.rating ?? 0));
    const allStarred = files.every((f) => starred.has(f.path));
    return (
      <aside data-library-details aria-label={t('desktopNavigation.libDetails')} className="library-details">
        {head(t('desktopNavigation.libPicked').replace('{n}', String(files.length)))}
        <div className="library-details-scroll">
          <section className="library-details-top">
            <div className="library-mosaic">
              {files.slice(0, 4).map((f) => <Thumb key={f.path} file={f} />)}
            </div>
            <div className="library-details-actions">
              {projectId ? <button type="button" className="side-page-primary" onClick={() => void addAll()}><Plus size={14} strokeWidth={2.2} aria-hidden />{t('desktopNavigation.libAddHere')}</button> : null}
              <button type="button" className="side-page-quiet" onClick={() => { for (const p of paths) void starSaved(p, !allStarred); }}>
                <Star size={14} strokeWidth={1.8} fill={allStarred ? 'currentColor' : 'none'} aria-hidden />{t(allStarred ? 'desktopNavigation.libUnstarAll' : 'desktopNavigation.libStarAll')}
              </button>
            </div>
            {said ? <p role="status" className="library-details-said">{said}</p> : null}
          </section>
          <section className="library-details-props">
            <div className="library-prop">
              <span>{t('desktopNavigation.libRating')}</span>
              <Stars value={ratings.size === 1 ? [...ratings][0]! : 0} label={t('desktopNavigation.libRating')} onChange={(rating) => void libraryMeta.edit(paths, { rating })} />
            </div>
            <div className="library-prop">
              <span>{t('desktopNavigation.libTagsLabel')}</span>
              <TagEditor tags={common} known={known} inputRef={tagField}
                onAdd={(tag) => void libraryMeta.edit(paths, { tags: { add: [tag] } })} onRemove={(tag) => void libraryMeta.edit(paths, { tags: { remove: [tag] } })} />
            </div>
            <div className="library-prop">
              <span>{t('desktopNavigation.libPackLabel')}</span>
              <div className="library-tags">
                <button type="button" className="library-tag-add" aria-haspopup="menu" onClick={(e) => assetMenu(e.currentTarget)}><Plus size={12} strokeWidth={2.2} aria-hidden />{t('desktopNavigation.libAddToAssets')}</button>
              </div>
            </div>
          </section>
        </div>
        {menuEl}
      </aside>
    );
  }

  const file = files[0]!;
  return <OneFile key={file.path} file={file} meta={meta[file.path]} starred={starred.has(file.path)} shelf={shelf} known={known} projectId={projectId} inFilm={Boolean(inFilm?.has(file.path))}
    tagField={tagField} head={head} said={said} setSaid={setSaid} onCollectionMenu={collectionMenu} onAssetMenu={assetMenu} menu={menuEl} />;
}

function Thumb({ file }: { file: WorkspaceResource }) {
  const poster = file.kind === 'image' ? savedSources.file(file) : savedSources.poster?.(file) ?? savedSources.pagePoster?.(file);
  return <span className="library-thumb">{poster ? <img src={poster} alt="" draggable={false} /> : <FileQuestion size={18} strokeWidth={1.5} aria-hidden />}</span>;
}

function OneFile({ file, meta, starred, shelf, known, projectId, inFilm, tagField, head, said, setSaid, onAssetMenu, menu }: {
  file: WorkspaceResource; meta: FileMeta | undefined; starred: boolean; shelf: LibraryShelf | null; known: string[]; projectId: string | null; inFilm: boolean;
  tagField: React.RefObject<HTMLInputElement | null>; head: (title: string) => React.ReactNode; said: string | null; setSaid: (said: string | null) => void;
  onCollectionMenu: (from: HTMLElement) => void; onAssetMenu: (from: HTMLElement) => void; menu: React.ReactNode;
}) {
  const t = useT();
  const language = useLanguage();
  const src = savedSources.file(file);
  const poster = savedSources.poster?.(file) ?? savedSources.pagePoster?.(file);
  const word = file.kind === 'mg' ? 'page' : file.kind;
  const [uses, setUses] = React.useState<AssetUse[] | null>(null);
  const [note, setNote] = React.useState(meta?.note ?? '');
  React.useEffect(() => { setNote(meta?.note ?? ''); }, [meta?.note]);
  React.useEffect(() => {
    let live = true;
    void assetLibrary.usage(file.path).then((list) => { if (live) setUses(list); }, () => { if (live) setUses([]); });
    return () => { live = false; };
  }, [file.path]);
  const facts: [string, string][] = [
    [t('desktopNavigation.libKind'), `${t(`media.filter_${word}`)}${file.name.includes('.') ? ` · ${file.name.split('.').pop()!.toUpperCase()}` : ''}`],
    ...(file.w && file.h ? [[t('desktopNavigation.libDimensions'), `${file.w} × ${file.h}`] as [string, string]] : []),
    ...(file.durationMs ? [[t('desktopNavigation.libDuration'), lengthOf(file.durationMs)] as [string, string]] : []),
    [t('desktopNavigation.libSize'), sizeOf(file.size)],
    [t('desktopNavigation.libModified'), new Date(file.mtimeMs).toLocaleString(language, { dateStyle: 'medium', timeStyle: 'short' })],
    [t('desktopNavigation.libWhere'), file.dir || '/'],
  ];
  /* the packs of the person's own it is in (素材) */
  const inPacks = (shelf?.collections ?? []).filter((c) => c.pack && meta?.id && c.ids?.includes(meta.id));
  const addHere = async () => {
    if (!projectId) return;
    try { const path = await takeIntoFilm(projectId, file); setSaid(path ? t('desktopNavigation.libAdded').replace('{path}', path) : null); }
    catch (e) { setSaid(e instanceof Error ? e.message : String(e)); }
  };
  const referHere = async () => {
    if (!projectId) return;
    try {
      const path = await takeIntoFilm(projectId, file);
      if (!path) return;
      const { bundle: _bundle, ...rest } = file;
      studioHost?.refer?.(fileRef({ ...rest, path }, file.kind === 'image' ? src : poster));
      setSaid(t('desktopNavigation.libReferred'));
    } catch (e) { setSaid(e instanceof Error ? e.message : String(e)); }
  };
  const ext = file.name.includes('.') ? file.name.split('.').pop()!.toUpperCase() : '';
  const visual = file.kind === 'video' || file.kind === 'image' || file.kind === 'audio' || Boolean(poster);
  return (
    <aside data-library-details aria-label={t('desktopNavigation.libDetails')} className="library-details">
      {head(t('desktopNavigation.libDetails'))}
      <div className="library-details-scroll">
        <section className="library-details-top">
          {/* its picture; a file of no picture, a small tile of its kind */}
          {visual ? (
            <div className="library-details-picture">
              {file.kind === 'video' ? <video key={src} src={src} poster={poster} controls className="h-full w-full object-contain" />
                : file.kind === 'image' ? <img key={src} src={src} alt="" className="h-full w-full object-contain" />
                : file.kind === 'audio' ? <div className="flex w-full flex-col items-center gap-4 px-4 text-[var(--text-muted)]"><AudioLines size={30} strokeWidth={1.4} aria-hidden /><audio key={src} src={src} controls className="w-full" /></div>
                : <img key={poster} src={poster} alt="" className="h-full w-full object-contain" />}
            </div>
          ) : (
            <div className="library-details-file"><FileQuestion size={22} strokeWidth={1.5} aria-hidden /><span>{ext}</span></div>
          )}
          <div className="library-details-name">
            <h3>{file.name}</h3>
            <button type="button" className="library-details-star" aria-pressed={starred} data-on={starred || undefined}
              aria-label={t(starred ? 'desktopNavigation.libUnstar' : 'desktopNavigation.libStar')} title={t(starred ? 'desktopNavigation.libUnstar' : 'desktopNavigation.libStar')}
              onClick={() => void starSaved(file.path, !starred)}>
              <Star size={16} strokeWidth={1.8} fill={starred ? 'currentColor' : 'none'} />
            </button>
          </div>
          <p className="library-details-sub">{[ext || t(`media.filter_${word}`), sizeOf(file.size), file.w && file.h ? `${file.w} × ${file.h}` : '', file.durationMs ? lengthOf(file.durationMs) : ''].filter(Boolean).join(' · ')}</p>
          {projectId ? (
            <div className="library-details-actions">
              {/* already in this film: said, and added once more if pressed */}
              {inFilm ? <button type="button" className="side-page-quiet" onClick={() => void addHere()}><Check size={14} strokeWidth={2.2} aria-hidden />{t('desktopNavigation.libAlreadyIn')}</button>
                : <button type="button" className="side-page-primary" onClick={() => void addHere()}><Plus size={14} strokeWidth={2.2} aria-hidden />{t('desktopNavigation.libAddHere')}</button>}
              {studioHost?.refer ? <button type="button" className="side-page-quiet" onClick={() => void referHere()}>{t('desktopNavigation.libRefer')}</button> : null}
            </div>
          ) : null}
          {said ? <p role="status" className="library-details-said">{said}</p> : null}
        </section>
        {/* what the person says of it, each a row: its name at the left */}
        <section className="library-details-props">
          <div className="library-prop">
            <span>{t('desktopNavigation.libRating')}</span>
            <Stars value={meta?.rating ?? 0} label={t('desktopNavigation.libRating')} onChange={(rating) => void libraryMeta.edit([file.path], { rating })} />
          </div>
          <div className="library-prop">
            <span>{t('desktopNavigation.libTagsLabel')}</span>
            <TagEditor tags={meta?.tags ?? []} known={known} inputRef={tagField}
              onAdd={(tag) => void libraryMeta.edit([file.path], { tags: { add: [tag] } })} onRemove={(tag) => void libraryMeta.edit([file.path], { tags: { remove: [tag] } })} />
          </div>
          <div className="library-prop">
            <span>{t('desktopNavigation.libNoteLabel')}</span>
            <textarea className="library-note" value={note} placeholder={t('desktopNavigation.libNotePlaceholder')} rows={2} maxLength={2000}
              onChange={(e) => setNote(e.target.value)} onBlur={() => { if (note !== (meta?.note ?? '')) void libraryMeta.edit([file.path], { note }); }}
              onKeyDown={(e) => e.stopPropagation()} />
          </div>
          {/* 素材: the packs of the person's own it is in, and the way into one */}
          <div className="library-prop">
            <span>{t('desktopNavigation.libPackLabel')}</span>
            <div className="library-tags">
              {inPacks.map((c) => (
                <span key={c.id} className="library-tag">{c.name}<button type="button" aria-label={`${t('desktopNavigation.libRemoveFromPack')} ${c.name}`} onClick={() => void libraryMeta.collection('remove', { id: c.id, paths: [file.path] })}><X size={11} strokeWidth={2.4} /></button></span>
              ))}
              <button type="button" className="library-tag-add" aria-haspopup="menu" onClick={(e) => onAssetMenu(e.currentTarget)}><Plus size={12} strokeWidth={2.2} aria-hidden />{t('desktopNavigation.libAddToAssets')}</button>
            </div>
          </div>
        </section>
        <section className="library-details-block">
          <h4>{t('desktopNavigation.libInfo')}</h4>
          <dl className="library-details-facts">
            {facts.map(([name, value]) => <React.Fragment key={name}><dt>{name}</dt><dd>{value}</dd></React.Fragment>)}
          </dl>
        </section>
        <section className="library-details-block library-details-uses" aria-label={t('desktopNavigation.libUsedIn')}>
          <h4>{t('desktopNavigation.libUsedIn')}</h4>
          {uses === null ? <p>…</p> : uses.length ? (
            <ul>
              {uses.map((use) => (
                <li key={use.id}>
                  <button type="button" onClick={() => openProject(use.id)}>
                    <span>{use.name}</span>
                    <small>{use.uses ? t(use.uses === 1 ? 'desktopNavigation.libUseOne' : 'desktopNavigation.libUses').replace('{n}', String(use.uses)) : t('desktopNavigation.libUseKept')}</small>
                  </button>
                </li>
              ))}
            </ul>
          ) : <p>{t('desktopNavigation.libUsedNone')}</p>}
          <button type="button" onClick={() => savedActions.reveal(file.path)} className="library-details-reveal">
            <FolderOpen size={14} strokeWidth={1.7} aria-hidden />{t('exportTray.reveal')}
          </button>
        </section>
      </div>
      {menu}
    </aside>
  );
}
