import * as React from 'react';
import {
  Bookmark, BookmarkMinus, Copy, Filter, Folder, FolderCog, FolderClosed, FolderOpen, FolderPlus,
  FolderSymlink, Inbox, Layers, Link2, Pencil, Plus, Trash2, X,
} from 'lucide-react';
import { useT } from '@/i18n';
import { libraryMeta, type LibraryCollection, type LibraryShelf } from '@/lib/library-meta';
import { nameOf, relOf, type OwnFolder } from '@/lib/library-places';
import { pickFromComputer, savedActions, SAVED, useSavedRevision, type FileNavStats } from '@/lib/saved';
import { isMediaFileDrop, mediaDropFiles } from '@/lib/media-drop';
import { safeName } from '@/lib/workspace-resources';
import { ConfirmDialog } from '../ConfirmDialog';
import { ContextMenu, type ContextMenuEntry } from '../ContextMenu';
import { mediaImportError } from '../media-import-menu';
import './LibraryFiles.css';
import './LibraryFileNav.css';

const mediaDrag = 'application/x-openfilm-media';
const parent = (path: string) => path.split('/').slice(0, -1).join('/');
type Drop = (paths: string[]) => void;
type FileDrop = (files: File[], path: string) => void;

/** File manager drops use the import preference. Internal cards move or join a collection. */
function dropTarget(listed: ReadonlySet<string>, action?: Drop, move = false, external?: (files: File[]) => void): React.HTMLAttributes<HTMLElement> {
  if (!action && !external) return {};
  return {
    onDragOver(e) {
      const fromDisk = isMediaFileDrop(e.dataTransfer);
      if (fromDisk ? !external : !action || !e.dataTransfer.types.includes(mediaDrag)) return;
      e.preventDefault();
      e.stopPropagation();
      e.dataTransfer.dropEffect = !fromDisk && move ? 'move' : 'copy';
      e.currentTarget.dataset.over = '';
    },
    onDragLeave(e) { if (!(e.relatedTarget instanceof Node) || !e.currentTarget.contains(e.relatedTarget)) delete e.currentTarget.dataset.over; },
    onDrop(e) {
      delete e.currentTarget.dataset.over;
      if (isMediaFileDrop(e.dataTransfer)) {
        e.preventDefault();
        e.stopPropagation();
        external?.(mediaDropFiles(e.dataTransfer));
        return;
      }
      if (!action) return;
      const paths = e.dataTransfer.getData(mediaDrag).split('\n');
      if (!paths.every(path => path.startsWith(SAVED + '/') && listed.has(path))) return;
      e.preventDefault();
      e.stopPropagation();
      action(paths);
    },
  };
}

function Naming({ label, initial, onDone, icon = <Folder />, depth = 0 }: {
  icon?: React.ReactNode; depth?: number; label: string; initial: string; onDone: (name: string) => void }) {
  const done = React.useRef(false);
  const finish = (name: string) => {
    if (done.current) return;
    done.current = true;
    onDone(name.trim());
  };
  return <div className="library-nav-item library-nav-naming" style={{ paddingInlineStart: 20 + Math.min(6, depth) * 16 }}>
    {icon}
    <input autoFocus aria-label={label} placeholder={label} defaultValue={initial}
      onFocus={e => e.currentTarget.select()} onBlur={e => finish(e.currentTarget.value)}
      onKeyDown={e => {
        e.stopPropagation();
        if (e.nativeEvent.isComposing) return;
        if (e.key === 'Enter' || e.key === 'Escape') { e.preventDefault(); finish(e.key === 'Escape' ? '' : e.currentTarget.value); }
      }} />
  </div>;
}

type FolderProps = {
  stats?: FileNavStats;
  linked: ReadonlyMap<string, OwnFolder['link']>; current: string; listed: ReadonlySet<string>; revision: number;
  open: (rel: string) => void; onImport: FileDrop; move?: (paths: string[], rel: string) => void;
  menu: (event: React.MouseEvent, folder: OwnFolder) => void;
  renaming: string | undefined; rename: (rel: string, name: string) => void; error: (e: unknown) => void;
};

/** Read just the expanded branches, including when navigating to a deep folder via history. */
function FolderLine({ folder, depth, tree }: { folder: OwnFolder; depth: number; tree: FolderProps }) {
  const t = useT();
  const rel = relOf(folder.path);
  const active = tree.current === rel;
  const inside = tree.current.startsWith(rel + '/');
  const [expanded, setExpanded] = React.useState(inside);
  const [children, setChildren] = React.useState<string[] | null>(null);
  React.useEffect(() => { if (inside) setExpanded(true); }, [inside, tree.current]);
  React.useEffect(() => {
    if (!expanded) { setChildren(null); return; }
    let live = true;
    void savedActions.folders(rel).then(paths => {
      if (live) setChildren(paths.filter(p => parent(p) === rel));
    }, err => { if (live) { tree.error(err); setExpanded(false); } });
    return () => { live = false; };
  }, [rel, expanded, tree.revision]);
  const writable = ![...tree.linked.keys()].some(root => folder.path === root || folder.path.startsWith(root + '/'));
  const details = tree.stats?.folders[rel];
  // A linked directory has not necessarily been indexed. Only inspect it when opened.
  const branch = !writable ? !folder.link?.missing && children?.length !== 0 : inside || Boolean(details?.hasChildren);
  const Icon = folder.link ? FolderSymlink : active || (branch && expanded) ? FolderOpen : Folder;
  return <>
    {tree.renaming === rel ? <Naming depth={depth} label={t('desktopNavigation.libRename')} initial={folder.name} onDone={name => tree.rename(rel, name)} /> :
      <div className="file-branch" style={{ paddingInlineStart: Math.min(6, depth) * 16 }} data-current={active || undefined}
        onContextMenu={e => tree.menu(e, folder)}
        {...(writable ? dropTarget(tree.listed, tree.move ? paths => tree.move!(paths, rel) : undefined, true, files => tree.onImport(files, folder.path)) : {})}>
        {branch && <button type="button" className="file-twist" aria-expanded={expanded} aria-label={folder.name} onClick={() => setExpanded(!expanded)}>
          <svg width="10" height="10" viewBox="0 0 10 10" aria-hidden="true"><path d="M3 1.5 8 5 3 8.5Z" /></svg>
        </button>}
        <button type="button" className="library-nav-item" data-library-folder={rel} aria-current={active ? 'page' : undefined}
          onClick={() => tree.open(rel)} onDoubleClick={() => { if (branch) setExpanded(!expanded); }} title={folder.link?.to ?? rel}>
          <Icon /><span>{folder.name}</span>
          {folder.link?.missing ? <i className="library-nav-off" /> :
            details && details.count > 0 ? <small>{details.count.toLocaleString()}</small> : null}
        </button>
      </div>}
    {expanded && children?.map(path => <FolderLine key={path} folder={{ path: SAVED + '/' + path, name: nameOf(path), link: tree.linked.get(SAVED + '/' + path) }} depth={depth + 1} tree={tree} />)}
  </>;
}

export function LibraryFileNav({ spot, at, onChoose, onFolder, shelf, folders, onImport, listed, move, onConnect, onError, createdId, onCreated, stats, linked }: {
  spot: string; at: string; onChoose: (spot: string) => void; onFolder: (rel: string) => void;
  shelf: LibraryShelf | null; folders: OwnFolder[]; onImport: FileDrop;
  listed: ReadonlySet<string>; move?: FolderProps['move']; onConnect: () => void; onError: (message: string) => void;
  createdId: string | null; onCreated: (id: string) => void; stats?: FileNavStats;
  linked: ReadonlyMap<string, OwnFolder['link']>;
}) {
  const t = useT();
  const revision = useSavedRevision();
  const [filter, setFilter] = React.useState('');
  const needle = filter.normalize().trim().toLocaleLowerCase();
  const matches = (name: string) => name.normalize().toLocaleLowerCase().includes(needle);
  const [editing, setEditing] = React.useState<{ type: 'folder' | 'collection'; id: string } | null>(null);
  const [removing, setRemoving] = React.useState<OwnFolder | null>(null);
  const [menu, setMenu] = React.useState<{ x: number; y: number; items: ContextMenuEntry[] } | null>(null);
  const error = (e: unknown) => onError(mediaImportError(t, e));
  const collections = shelf?.collections.filter(c => !c.pack && matches(c.name)) ?? [];
  const smart = collections.filter(c => c.rule);
  const manual = collections.filter(c => !c.rule);
  const visibleTags = needle ? shelf?.tags.filter(tag => matches(tag.name)) ?? [] : [];
  // Filtering searches the indexed paths without loading every directory or losing tree expansion.
  const matchedFolders = React.useMemo(() => {
    if (!needle) return [];
    return Object.keys(stats?.folders ?? {}).filter(rel => nameOf(rel).normalize().toLocaleLowerCase().includes(needle))
      .sort((a, b) => a.localeCompare(b));
  }, [needle, stats]);
  const insideLink = (path: string) => [...linked.keys()].some(root => path.startsWith(root + '/'));
  const context = (e: React.MouseEvent, items: ContextMenuEntry[]) => {
    e.preventDefault(); e.stopPropagation();
    setMenu({ x: e.clientX, y: e.clientY, items });
  };
  const add = (type: 'folder' | 'collection', label: string) => <button type="button" className="library-nav-add" aria-label={label} title={label}
    data-new={type} onClick={() => { setFilter(''); setEditing({ type, id: '' }); }}>
    {type === 'folder' ? <FolderPlus /> : <><Layers /><Plus className="file-add-mark" /></>}
  </button>;
  const item = (key: string, icon: React.ReactNode, label: string, selected = spot === key, total?: number, drop?: Drop, actions?: ContextMenuEntry[]) => (
    <button key={key} type="button" className="library-nav-item" title={label} aria-current={selected ? 'page' : undefined}
      data-library-spot={key} onClick={() => onChoose(key)} onContextMenu={actions ? e => context(e, actions) : undefined}
      {...dropTarget(listed, drop, false, key === 'all' ? files => onImport(files, SAVED) : undefined)}>
      {icon}<span>{label}</span>{total != null ? <small className="library-nav-count">{total.toLocaleString()}</small> : null}
    </button>
  );

  React.useEffect(() => {
    if (createdId) { setFilter(''); setEditing({ type: 'collection', id: createdId }); }
  }, [createdId]);
  const saveCollection = (name: string, c?: LibraryCollection) => {
    setEditing(null);
    if (!name || c?.name === name) return;
    if (c) void libraryMeta.collection('rename', { id: c.id, name }).catch(error);
    else void libraryMeta.collection('create', { name }).then(id => { if (id) onCreated(id); }, error);
  };
  const collectionLine = (c: LibraryCollection) => {
    const icon = c.rule ? <FolderCog /> : <Layers />;
    if (editing?.type === 'collection' && editing.id === c.id) return <Naming key={c.id} icon={icon} label={t('desktopNavigation.libRename')} initial={c.name} onDone={name => saveCollection(name, c)} />;
    const key = (c.rule ? 'smart:' : 'collection:') + c.id;
    return item(key, icon, c.name, spot === key, c.rule ? undefined : c.count,
      c.rule ? undefined : paths => void libraryMeta.collection('add', { id: c.id, paths }).catch(error), [
        { id: 'rename', icon: <Pencil size={14} />, label: t('desktopNavigation.libRename'), onSelect: () => setEditing({ type: 'collection', id: c.id }) },
        { id: 'delete', icon: <Trash2 size={14} />, label: t('desktopNavigation.libDeleteCollection'), onSelect: () => void libraryMeta.collection('delete', { id: c.id }).catch(error) },
      ]);
  };

  const rename = async (rel: string, name: string) => {
    setEditing(null);
    if (!name || (rel && name === nameOf(rel))) return;
    if (name !== safeName(name)) { onError(t('assets.renameFailed')); return; }
    const dest = parent(rel) ? parent(rel) + '/' + name : name;
    const path = SAVED + '/' + dest;
    const result = rel ? await savedActions.move(SAVED + '/' + rel, path) : await savedActions.newFolder(path);
    if (result !== 'ok') { onError(t(result === 'taken' ? 'assets.renameTaken' : rel ? 'assets.renameFailed' : 'assets.newFolderFailed')); return; }
    onFolder(dest);
  };
  const relink = async (folder: OwnFolder) => {
    const pick = await pickFromComputer(t('desktopNavigation.libRelink'), true);
    if (pick === 'no-dialog') onError(t('media.noDialog'));
    else if (pick[0]) await savedActions.relink(folder.path, pick[0]);
  };
  const tree: FolderProps = {
    current: at, revision, linked, stats, listed, open: onFolder, move, onImport, error,
    renaming: editing?.type === 'folder' ? editing.id : undefined,
    rename: (rel, name) => void rename(rel, name).catch(error),
    menu: (e, folder) => context(e, [
      { id: 'reveal', icon: <FolderOpen size={14} />, label: t('desktopNavigation.libReveal'), onSelect: () => savedActions.reveal(folder.path) },
      { id: 'rename', disabled: insideLink(folder.path), icon: <Pencil size={14} />, label: t('desktopNavigation.libRename'), onSelect: () => setEditing({ type: 'folder', id: relOf(folder.path) }) },
      ...(folder.link ? [{ id: 'relink', label: t('desktopNavigation.libRelink'), onSelect: () => void relink(folder).catch(error) }] : []),
      { id: 'sep', separator: true },
      { id: 'delete', disabled: insideLink(folder.path), danger: true, icon: <Trash2 size={14} />,
        label: t(folder.link ? 'resourceCenter.removeLink' : 'assets.delete'), onSelect: () => setRemoving(folder) },
    ]),
  };
  const remove = async (f: OwnFolder) => {
    setRemoving(null);
    if (await savedActions.remove(f.path) !== 'ok') { onError(t('assets.deleteFailed')); return; }
    const path = relOf(f.path);
    if (at === path || at.startsWith(path + '/')) onFolder(parent(path));
  };
  return (
    <nav className="library-nav" aria-label={t('desktopNavigation.libFiles')} data-library-section="files">
      <div className="file-tree-scroll">
        <div className="library-nav-group">
          {item('all', <Inbox />, t('desktopNavigation.libShowAll'), spot === 'all' && !at, stats?.total ?? shelf?.total.files)}
          {item('unfiled', <FolderClosed />, t('desktopNavigation.libUnfiled'), undefined, stats?.unfiled)}
          {item('untagged', <BookmarkMinus />, t('desktopNavigation.libUntagged'), undefined, stats?.untagged)}
          {item('tags', <Bookmark />, t('desktopNavigation.libManageTags'), spot === 'tags' || spot.startsWith('tag:'), shelf?.tags.length)}
          {item('duplicates', <Copy />, t('desktopNavigation.libDuplicates'))}
        </div>
        {smart.length > 0 && <div className="library-nav-group">
          <h3>{t('desktopNavigation.libSmartFolders')} ({smart.length})</h3>
          {smart.map(collectionLine)}
        </div>}
        {manual.length > 0 || (editing?.type === 'collection' && !editing.id) ? <div className="library-nav-group">
          <h3>{t('desktopNavigation.libCollections')} ({manual.length})</h3>
          {editing?.type === 'collection' && !editing.id && <Naming icon={<Layers />} label={t('desktopNavigation.libNewCollection')} initial="" onDone={name => saveCollection(name)} />}
          {manual.map(collectionLine)}
        </div> : null}
        <div className="library-nav-group">
          <h3>{t('desktopNavigation.libFolders')} ({needle ? matchedFolders.length : folders.length})
            <button type="button" className="library-nav-add" aria-label={t('desktopNavigation.libConnectDrive')} title={t('desktopNavigation.libConnectDrive')} onClick={onConnect}><Link2 /></button>
          </h3>
          {editing?.type === 'folder' && !editing.id && <Naming label={t('assets.newFolder')} initial="" onDone={name => tree.rename('', name)} />}
          <div hidden={Boolean(needle)}>
            {folders.map(f => <FolderLine key={f.path} folder={f} depth={0} tree={tree} />)}
          </div>
          {matchedFolders.map(rel => <button type="button" key={rel} className="library-nav-item" data-folder-match={rel} title={rel}
            onClick={() => { setFilter(''); onFolder(rel); }}>
            <Folder /><span>{nameOf(rel)}{parent(rel) && <small>{parent(rel)}</small>}</span>
          </button>)}
          {needle && !matchedFolders.length && !collections.length && !visibleTags.length && <p>{t('workspaceTabs.noMatches')}</p>}
        </div>
        {visibleTags.length > 0 && <div className="library-nav-group">
          <h3>{t('desktopNavigation.libTags')}</h3>
          {visibleTags.map(tag => item('tag:' + tag.name, <Bookmark />, tag.name, spot === 'tag:' + tag.name, tag.count))}
        </div>}
      </div>
      <div className="file-tree-tools">
        <div className="file-tree-filter">
          <Filter size={14} />
          <input type="text" value={filter} placeholder={t('desktopNavigation.libFilterFolders')} aria-label={t('desktopNavigation.libFilterFolders')}
            onChange={e => setFilter(e.target.value)} onKeyDown={e => {
              if (e.nativeEvent.isComposing) return;
              if (e.key === 'Escape') {
                e.preventDefault(); e.stopPropagation();
                if (filter) setFilter(''); else e.currentTarget.blur();
              }
              if (e.key === 'Enter' && matchedFolders.length === 1) { e.preventDefault(); setFilter(''); onFolder(matchedFolders[0]!); }
            }} />
          {filter && <button type="button" onClick={() => setFilter('')} aria-label={t('desktopNavigation.libClearFilters')}><X size={13} /></button>}
        </div>
        {add('folder', t('assets.newFolder'))}
        {add('collection', t('desktopNavigation.libNewCollection'))}
      </div>
      {removing && <ConfirmDialog open danger={!removing.link} initialFocus="cancel"
        title={removing.link ? t('resourceCenter.removeLink') : t('media.deleteFolderTitle').replace('{name}', removing.name)}
        description={t(removing.link ? 'resourceCenter.removeLinkHint' : 'assets.deleteConfirm')}
        confirmLabel={t(removing.link ? 'resourceCenter.removeLink' : 'assets.delete')}
        onConfirm={() => void remove(removing).catch(error)} onCancel={() => setRemoving(null)} />}
      {menu && <ContextMenu {...menu} onClose={() => setMenu(null)} />}
    </nav>
  );
}
