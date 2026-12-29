import * as React from 'react';
import { CircleMinus, Pencil, Tag } from 'lucide-react';
import { useT } from '@/i18n';
import { libraryMeta, type LibraryCollection } from '@/lib/library-meta';
import type { SavedMediaListing } from '@/lib/saved';
import type { WorkspaceResource } from '@/lib/workspace-resources';
import { ConfirmDialog } from '../ConfirmDialog';
import { ContextMenu } from '../ContextMenu';
import { fileTint } from './fileTint';
import './FileTags.css';

// The server applies up to 2,000 file edits atomically. Do not split a rename across requests.
const MAX_EDIT = 2000;

export function FileTags({ files, meta, query, onChoose, onError, rules }: {
  files: readonly WorkspaceResource[];
  meta: SavedMediaListing['meta'];
  query: string;
  onChoose: (place: string) => void;
  onError: (message: string) => void;
  rules?: readonly LibraryCollection[];
}) {
  const t = useT();
  const [menu, setMenu] = React.useState<{ name: string; x: number; y: number } | null>(null);
  const [editing, setEditing] = React.useState<string | null>(null);
  const [confirm, setConfirm] = React.useState<{ name: string; into?: string } | null>(null);
  const [busy, setBusy] = React.useState(false);
  const tags = React.useMemo(() => {
    const result = new Map<string, string[]>();
    for (const { path } of files) {
      for (const name of meta[path]?.tags ?? []) {
        const paths = result.get(name);
        if (paths) paths.push(path);
        else result.set(name, [path]);
      }
    }
    return result;
  }, [files, meta]);
  const reserved = React.useMemo(() => new Set(rules?.flatMap(c => c.rule?.tags ?? [])), [rules]);
  // A saved search stores tag names verbatim. Leave these tags intact, including while the rules are loading.
  const readOnly = (name: string) => !rules || reserved.has(name);
  const needle = query.trim().normalize().toLowerCase();
  const rows = React.useMemo(() => [...tags.keys()].filter(name => name.normalize().toLowerCase().includes(needle))
    .sort((a, b) => a.localeCompare(b, undefined, { numeric: true })), [tags, needle]);
  const disabled = Boolean(menu && (tags.get(menu.name)?.length ?? 0) > MAX_EDIT);
  const apply = async (name: string, into?: string) => {
    setConfirm(null);
    const paths = tags.get(name);
    if (!paths || busy || readOnly(name)) return;
    if (paths.length > MAX_EDIT) return onError(t('desktopNavigation.libTagLimit'));
    setBusy(true);
    try {
      // The server de-duplicates additions and keeps all other tags on each file.
      await libraryMeta.edit(paths, { tags: { remove: [name], ...(into ? { add: [into] } : {}) } });
    } catch {
      onError(t('desktopNavigation.libTagError'));
    } finally {
      setBusy(false);
    }
  };
  const rename = (name: string, value: string) => {
    setEditing(null);
    const into = value.trim().replace(/\s+/g, ' ');
    if (!into || into === name) return;
    if (tags.has(into)) setConfirm({ name, into });
    else void apply(name, into);
  };
  return <div data-file-tags="" aria-busy={busy}>
    {!rows.length ? <div className="file-tags-empty">
      <Tag size={26} strokeWidth={1.35} aria-hidden />
      {t(needle ? 'workspaceTabs.noMatches' : 'desktopNavigation.libNoTags')}
    </div> : <ul>
      {rows.map(name => {
        const count = tags.get(name)!.length;
        const icon = <Tag size={15} strokeWidth={1.65} aria-hidden />;
        const number = <small>{count.toLocaleString()}</small>;
        return <li key={name} style={fileTint(name)}>
          {editing === name ? <div className="file-tag-row">
            {icon}
            <input className="of-rename" autoFocus data-rename-tag="" maxLength={40} defaultValue={name} aria-label={t('desktopNavigation.libRename')}
              onFocus={e => e.currentTarget.select()} onBlur={() => setEditing(null)}
              onKeyDown={e => {
                e.stopPropagation();
                if (e.nativeEvent.isComposing) return;
                if (e.key === 'Enter') { e.preventDefault(); rename(name, e.currentTarget.value); }
                if (e.key === 'Escape') { e.preventDefault(); setEditing(null); }
              }} />
            {number}
          </div> : <button type="button" className="file-tag-row" data-file-tag={name} title={name}
            onClick={() => onChoose('tag:' + name)}
            onContextMenu={e => {
              e.stopPropagation(); e.preventDefault();
              if (!busy) setMenu({ name, x: e.clientX, y: e.clientY });
            }}
            onKeyDown={e => {
              if (e.key === 'F2' && !busy && count <= MAX_EDIT && !readOnly(name)) { e.preventDefault(); setEditing(name); }
            }}>
            {icon}<span>{name}</span>{number}
          </button>}
        </li>;
      })}
    </ul>}
    {menu && <ContextMenu x={menu.x} y={menu.y} onClose={() => setMenu(null)}
      items={readOnly(menu.name)
        ? [{ id: 'show', label: menu.name, icon: <Tag size={14} />, onSelect: () => onChoose('tag:' + menu.name) }]
        : [
          { id: 'rename', label: t('desktopNavigation.libRename'), icon: <Pencil size={14} />,
            disabled, hint: disabled ? t('desktopNavigation.libTagLimit') : undefined, onSelect: () => setEditing(menu.name) },
          { id: 'remove', label: t('desktopNavigation.libDelete'), icon: <CircleMinus size={14} />, danger: true,
            disabled, hint: disabled ? t('desktopNavigation.libTagLimit') : undefined, onSelect: () => setConfirm({ name: menu.name }) },
        ]} />}
    {confirm && <ConfirmDialog open danger={!confirm.into} initialFocus="cancel"
      title={t(confirm.into ? 'desktopNavigation.libRename' : 'desktopNavigation.libDelete')}
      description={confirm.into
        ? t('desktopNavigation.libMergeTag').replace(/\{(name|old)\}/g, (_, key) => key === 'old' ? confirm.name : confirm.into!)
        : t('desktopNavigation.libRemoveTag').replace('{n}', (tags.get(confirm.name)?.length ?? 0).toLocaleString()).replace('{name}', () => confirm.name)}
      confirmLabel={t(confirm.into ? 'confirm.ok' : 'desktopNavigation.libDelete')}
      onCancel={() => setConfirm(null)} onConfirm={() => void apply(confirm.name, confirm.into)} />}
  </div>;
}
