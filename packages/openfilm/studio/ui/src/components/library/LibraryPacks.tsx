/**
 * The Library's Assets as packs (components/LibraryPage › 素材): every kind's things are shown pack by pack, as the
 * Community shows them and as the chat's Assets lists them under 资源库: OpenFilm's own, the Community's saved, and the
 * person's own (files of theirs made one pack, from 文件: "Add to Assets"; kept as a collection marked a pack, the
 * files staying where they are). A pack opens to what it holds.
 *
 * The files themselves are 文件's; a pack here is a thing to use, as a saved pack is (internal/community-library-assets.md).
 */
import * as React from 'react';
import { Pencil, Trash2 } from 'lucide-react';
import { useLanguage, useT } from '@/i18n';
import { isClipMotion } from '@/lib/clip-presets';
import { byOpenFilm, inLibrary, makerName, nameOf, setAdded, TEXT_COMPONENT, useLibraryAdded, useLibraryIndex, type LibraryCategory, type LibraryItem, type LibraryPack } from '@/lib/library';
import { libraryMeta, useLibraryShelf, type LibraryCollection } from '@/lib/library-meta';
import { packKey, shelfActions, useLibraryPlaces } from '@/lib/library-places';
import { savedSources } from '@/lib/saved';
import type { WorkspaceResource } from '@/lib/workspace-resources';
import { ContextMenu, type ContextMenuEntry } from '../ContextMenu';
import { PackCover } from './PluginsPane';

/** A pack as the grid shows it: one of the library's (by its group) or the person's own (a collection). */
export type PackCard =
  | { from: 'library'; group: string; cat: string; name: string; by?: string; count: number; pack: LibraryPack; first?: LibraryItem }
  | { from: 'mine'; collection: LibraryCollection };

/** The packs the person has of a kind (all kinds: null), OpenFilm's first, then the Community's, then their own. */
export function usePacks(kind: string | null): PackCard[] {
  const lang = useLanguage();
  const index = useLibraryIndex();
  const added = useLibraryAdded();
  const { hidden } = useLibraryPlaces();
  const shelf = useLibraryShelf(true);
  return React.useMemo(() => {
    const groups = new Map<string, { cat: string; items: LibraryItem[] }>();
    for (const it of index?.items ?? []) {
      if (!it.group || (kind && it.cat !== kind) || isClipMotion(it) || !inLibrary(it, added) || hidden.includes(packKey(it.group))) continue;
      if (it.cat === 'text' && ((it.kind !== 'textstyle' && it.kind !== 'page') || it.id === TEXT_COMPONENT)) continue;
      const key = `${it.cat}:${it.group}`;
      const had = groups.get(key);
      if (had) had.items.push(it); else groups.set(key, { cat: it.cat, items: [it] });
    }
    const listed = index?.groups as Partial<Record<string, { id: string; name: LibraryItem['name']; by?: string }[]>> | undefined;
    const cards: PackCard[] = [...groups].map(([key, g]) => {
      const group = key.slice(g.cat.length + 1);
      const known = (index?.packs ?? []).find((p) => p.group === group && (p.cats as string[]).includes(g.cat)) ?? (index?.packs ?? []).find((p) => p.group === group);
      const named = listed?.[g.cat]?.find((x) => x.id === group);
      const by = known?.by ?? named?.by ?? g.items[0]?.by;
      const name = known ? nameOf(known.name, lang) : named ? nameOf(named.name, lang) : group;
      const pack: LibraryPack = known ?? { id: group, name: named?.name ?? { en: group }, cats: [g.cat as LibraryCategory], group, count: g.items.length, ...(by ? { by } : { official: true as const }) };
      return { from: 'library' as const, group, cat: g.cat, name, ...(by ? { by } : {}), count: g.items.length, pack, first: g.items[0] };
    });
    /* OpenFilm's own first (theirs and the Community's @openfilm), then the Community's */
    cards.sort((a, b) => Number(Boolean(a.from === 'library' && a.by && !byOpenFilm(a.by))) - Number(Boolean(b.from === 'library' && b.by && !byOpenFilm(b.by))));
    const mine = !kind || kind === 'media' ? (shelf?.collections ?? []).filter((c) => c.pack).map((collection): PackCard => ({ from: 'mine', collection })) : [];
    return [...cards, ...mine];
  }, [index, kind, added, hidden, shelf, lang]);
}

/* a pack of the person's own: its first file's picture (a still itself, a video its poster) */
const IMAGE = /\.(png|jpe?g|gif|webp|avif|svg|bmp)$/i;
const VIDEO = /\.(mp4|mov|m4v|webm|mkv|avi)$/i;
const coverOf = (path: string): string | undefined => IMAGE.test(path) ? savedSources.file({ path, mtimeMs: 0 } as WorkspaceResource)
  : VIDEO.test(path) ? savedSources.poster?.({ path, kind: 'video', mtimeMs: 0 } as WorkspaceResource) : undefined;

export function LibraryPacks({ kind, query, onOpen, only, empty }: {
  kind: string | null; query: string; onOpen: (card: PackCard) => void;
  /** the packs of one source only (the page's 一级) */
  only?: (card: PackCard) => boolean;
  /** what is said when there is none */
  empty?: string;
}) {
  const t = useT();
  const lang = useLanguage();
  const packs = usePacks(kind);
  const [menu, setMenu] = React.useState<{ x: number; y: number; items: ContextMenuEntry[] } | null>(null);
  const [renaming, setRenaming] = React.useState<string | null>(null);
  const q = query.trim().toLowerCase();
  const shown = packs.filter((p) => (!only || only(p)) && (!q || (p.from === 'mine' ? p.collection.name : `${p.name} ${p.by ?? ''}`).toLowerCase().includes(q)));
  /* a pack out of the Library: OpenFilm's own hidden (put back from the Assets' + Add), the Community's unsaved, the
     person's own taken apart (its files stay in 文件) */
  const menuOf = (p: PackCard): ContextMenuEntry[] => p.from === 'mine' ? [
    { id: 'rename', icon: <Pencil size={14} />, label: t('desktopNavigation.libRename'), onSelect: () => setRenaming(p.collection.id) },
    { id: 'sep', separator: true },
    { id: 'out', icon: <Trash2 size={14} />, danger: true, label: t('desktopNavigation.libPackDelete'), onSelect: () => void libraryMeta.collection('delete', { id: p.collection.id }) },
  ] : [
    { id: 'out', icon: <Trash2 size={14} />, danger: true, label: t('desktopNavigation.libPackOut').replace('{name}', p.name),
      onSelect: () => { if (!p.by) void shelfActions.hide(packKey(p.group), true); else setAdded(p.pack.id, false); } },
  ];
  if (!shown.length) return <p className="library-kind-empty">{q ? t('assetDrawer.nothing').replace('{q}', query.trim()) : empty ?? t('desktopNavigation.libKindNone')}</p>;
  return (
    <>
      <div className="library-packs" data-library-packs={kind ?? 'all'}>
        {shown.map((p) => {
          const key = p.from === 'mine' ? `mine:${p.collection.id}` : `${p.cat}:${p.group}`;
          const name = p.from === 'mine' ? p.collection.name : p.name;
          const whose = p.from === 'mine' ? t('desktopNavigation.libPackMine') : p.by ? makerName(p.by) : 'OpenFilm';
          const count = p.from === 'mine' ? p.collection.count ?? 0 : p.count;
          const cover = p.from === 'mine' && p.collection.first ? coverOf(p.collection.first) : undefined;
          return (
            <div key={key} className="library-pack" data-library-pack={key}
              onContextMenu={(e) => { e.preventDefault(); setMenu({ x: e.clientX, y: e.clientY, items: menuOf(p) }); }}>
              <button type="button" className="library-pack-cover" onClick={() => onOpen(p)} aria-label={name}>
                {p.from === 'mine' ? (cover ? <img src={cover} alt="" loading="lazy" draggable={false} /> : null) : <PackCover pack={p.pack} first={p.first} lang={lang} />}
              </button>
              {renaming === key.slice(5) && p.from === 'mine' ? (
                <input className="library-pack-rename" autoFocus defaultValue={name} maxLength={80} aria-label={t('desktopNavigation.libRename')}
                  onFocus={(e) => e.currentTarget.select()}
                  onBlur={(e) => { setRenaming(null); const next = e.currentTarget.value.trim(); if (next && next !== name) void libraryMeta.collection('rename', { id: p.collection.id, name: next }); }}
                  onKeyDown={(e) => { if (e.key === 'Enter' && !e.nativeEvent.isComposing) e.currentTarget.blur(); if (e.key === 'Escape') { e.currentTarget.value = name; e.currentTarget.blur(); } }} />
              ) : (
                <button type="button" className="library-pack-name" onClick={() => onOpen(p)}>{name}</button>
              )}
              <span className="library-pack-meta">
                {whose}{!kind && p.from === 'library' ? ` · ${t(`assetDrawer.cat_${p.cat}`)}` : ''} · {t('assetDrawer.countItems').replace('{n}', count.toLocaleString(lang))}
              </span>
            </div>
          );
        })}
      </div>
      {menu ? <ContextMenu x={menu.x} y={menu.y} items={menu.items} onClose={() => setMenu(null)} /> : null}
    </>
  );
}
