/**
 * One kind of the Library's things on its page (components/LibraryPage › 素材): what the person has of it — OpenFilm's
 * own and the Community's saved, pack by pack — as the chat's Assets shows it under 资源库, at the page's size: the same
 * chips (全部, 星标, each pack), the same cards. A thing picked shows at the right with what is done to it: used in the
 * film (the Assets opened on it), starred, its page in the Community, its pack taken out of the Library. The voice-over's
 * is the person's voices: their own, the starred, every voice.
 *
 * Only what is saved is here (internal/community-library-assets.md): liking or bookmarking in the Community is not.
 */
import * as React from 'react';
import { ArrowUpRight, Star, Trash2 } from 'lucide-react';
import { useLanguage, useT } from '@/i18n';
import { isClipMotion } from '@/lib/clip-presets';
import {
  inLibrary, makerName, nameOf, posterUrl, setAdded, TEXT_COMPONENT, toggleFavorite, useLibraryAdded, useLibraryFavorites, useLibraryHere, useLibraryIndex,
  type LibraryCategory, type LibraryItem,
} from '@/lib/library';
import { packKey, shelfActions, useLibraryPlaces } from '@/lib/library-places';
import { revealInLibrary } from '@/lib/library-reveal';
import { openPlugins } from '@/lib/plugins-window';
import { MY_VOICES } from '@/lib/private-voices';
import { sideHistory } from '@/lib/side-history';
import { ContextMenu, type ContextMenuEntry } from '../ContextMenu';
import { FEATURE_KINDS } from '../feature-kinds';
import { MusicCard, SoundRow, usePlayer } from './AudioList';
import { Card } from './LibraryDrawer';
import { STARRED, VoicesPane, type VoiceSample } from './VoicesPane';

/** The chips' own places: the starred (a pack's id is any other). */
export const KIND_STARRED = '@star';
/** The voice-over's: every voice (its first place is the person's own). */
const ALL_VOICES = '@all';
/** How many are drawn at first, and more each time they are asked for (the emoji alone are some 1,600). */
const PAGE = 240;

type KindProps = {
  cat: string; group: string; query: string; onGroup: (group: string) => void;
  /** the page's search, between the chips and the things */
  toolbar?: React.ReactNode;
  /** the chips drawn here (the media's are the page's own, over its files and its packs alike) */
  chips?: boolean;
};

export function LibraryKind(props: KindProps) {
  return props.cat === 'voice' ? <LibraryVoices {...props} /> : <LibraryThings {...props} />;
}

/** The Assets opened on this kind (a pack of it), the page put away: where it is put in the film. */
export function openInAssets(cat: string, group?: string, kind?: string): void {
  sideHistory.leave();
  const at = !group ? undefined : cat === 'text' ? `${kind === 'page' ? 'tpl' : 'art'}:${group}` : group;
  revealInLibrary(cat, at);
}

function LibraryThings({ cat, group, query, onGroup, toolbar, chips = true }: KindProps) {
  const t = useT();
  const lang = useLanguage();
  const index = useLibraryIndex();
  const added = useLibraryAdded();
  const favorites = useLibraryFavorites();
  const { hidden } = useLibraryPlaces();
  const hereOf = useLibraryHere();
  const player = usePlayer<LibraryItem>(() => {});
  const [picked, setPicked] = React.useState<string | null>(null);
  const [menu, setMenu] = React.useState<{ x: number; y: number; items: ContextMenuEntry[] } | null>(null);
  const [drawn, setDrawn] = React.useState(PAGE);
  React.useEffect(() => { setDrawn(PAGE); setPicked(null); }, [cat, group, query]);
  /* what the person has of this kind: in the library, its pack not taken out; the text's looks and templates */
  const mine = React.useMemo(() => (index?.items ?? []).filter((it) => it.cat === cat && !isClipMotion(it) && inLibrary(it, added) && !hidden.includes(packKey(it.group))
    && (cat !== 'text' || ((it.kind === 'textstyle' || it.kind === 'page') && it.id !== TEXT_COMPONENT))), [index, cat, added, hidden]);
  const listed = (index?.groups as Partial<Record<string, { id: string; name: LibraryItem['name']; by?: string }[]>> | undefined)?.[cat] ?? [];
  const packs = [...new Set(mine.map((it) => it.group).filter(Boolean))].map((id) => {
    const g = listed.find((x) => x.id === id);
    return { id, name: g ? nameOf(g.name, lang) : id, official: mine.some((it) => it.group === id && !it.by) };
  });
  const packName = (id: string) => packs.find((p) => p.id === id)?.name ?? id;
  const q = query.trim().toLowerCase();
  const shown = mine.filter((it) => (group === KIND_STARRED ? favorites.includes(it.id) : group ? it.group === group : true)
    && (!q || Object.values(it.name).some((n) => n?.toLowerCase().includes(q)) || Boolean(it.tags?.some((x) => x.toLowerCase().includes(q)))));
  const item = shown.find((it) => it.id === picked) ?? null;
  const inCommunity = (FEATURE_KINDS as readonly string[]).includes(cat);
  /* a pack out of the Library: OpenFilm's own hidden (put back from the Assets' + Add), the Community's unsaved */
  const takeOut = (id: string) => {
    if (packs.find((p) => p.id === id)?.official) void shelfActions.hide(packKey(id), true);
    else setAdded(id, false);
    if (group === id) onGroup('');
  };
  const itemMenu = (it: LibraryItem): ContextMenuEntry[] => [
    { id: 'use', label: t('desktopNavigation.libUseInAssets'), icon: <ArrowUpRight size={14} />, onSelect: () => openInAssets(cat, it.group, it.kind) },
    { id: 'star', label: t(favorites.includes(it.id) ? 'assetDrawer.unstar' : 'assetDrawer.star'), icon: <Star size={14} />, onSelect: () => toggleFavorite(it.id) },
    ...(inCommunity && it.by ? [{ id: 'community', label: t('assetDrawer.seeInCommunity'), icon: <ArrowUpRight size={14} />,
      onSelect: () => openPlugins({ line: `kind:${cat as LibraryCategory}`, page: `asset:${it.id}` }) }] : []),
    ...(it.group ? [{ id: 'sep', separator: true as const },
      { id: 'out', label: t('desktopNavigation.libPackOut').replace('{name}', packName(it.group)), icon: <Trash2 size={14} />, danger: true, onSelect: () => takeOut(it.group) }] : []),
  ];
  const packMenu = (id: string): ContextMenuEntry[] => [
    { id: 'use', label: t('desktopNavigation.libUseInAssets'), icon: <ArrowUpRight size={14} />, onSelect: () => openInAssets(cat, id, mine.find((it) => it.group === id)?.kind) },
    { id: 'sep', separator: true },
    { id: 'out', label: t('desktopNavigation.libPackOut').replace('{name}', packName(id)), icon: <Trash2 size={14} />, danger: true, onSelect: () => takeOut(id) },
  ];
  const chip = (id: string, label: string, menuOf?: ContextMenuEntry[]) => (
    <button key={id || 'all'} type="button" className="library-place" aria-pressed={group === id} onClick={() => onGroup(id)}
      onContextMenu={menuOf ? (e) => { e.preventDefault(); setMenu({ x: e.clientX, y: e.clientY, items: menuOf }); } : undefined}>{label}</button>
  );
  const onAt = (e: React.MouseEvent, it: LibraryItem) => { e.preventDefault(); setPicked(it.id); setMenu({ x: e.clientX, y: e.clientY, items: itemMenu(it) }); };
  const list = shown.slice(0, drawn);
  return (
    <>
      {/* as the Assets' 资源库 has them: all of it, the starred, then each pack */}
      {chips ? (
        <div className="library-places" data-library-places={cat}>
          {chip('', t('assetDrawer.all'))}
          {chip(KIND_STARRED, t('assetDrawer.favorites'))}
          {packs.length ? <span className="library-places-gap" aria-hidden /> : null}
          {packs.map((p) => chip(p.id, p.name, packMenu(p.id)))}
        </div>
      ) : null}
      {toolbar}
      <div className="flex min-h-0 min-w-0 flex-1">
        <div className="library-kind" data-library-kind={cat} onClick={(e) => { if (e.target === e.currentTarget) setPicked(null); }}>
          {!shown.length ? (
            <p className="library-kind-empty">{q ? t('assetDrawer.nothing').replace('{q}', query.trim()) : group === KIND_STARRED ? t('assetDrawer.noFavorites') : t('desktopNavigation.libKindNone')}</p>
          ) : cat === 'sound' ? (
            <div className="library-kind-rows">
              {list.map((it) => (
                <div key={it.id} onContextMenu={(e) => onAt(e, it)}>
                  <SoundRow item={it} name={nameOf(it.name, lang)} group={packName(it.group)} picked={picked === it.id} player={player} kept={favorites.includes(it.id)}
                    addTip={t('desktopNavigation.libUseInAssets')} onPick={() => setPicked(it.id)} onAdd={() => openInAssets(cat, it.group, it.kind)} drag={{}} here={hereOf(it.id)} />
                </div>
              ))}
            </div>
          ) : (
            <div className="library-kind-grid" data-wide={cat === 'music' || cat === 'template' ? '' : undefined}>
              {list.map((it) => (
                <div key={it.id} onContextMenu={(e) => onAt(e, it)}>
                  {cat === 'music' ? (
                    <MusicCard item={it} name={nameOf(it.name, lang)} group={packName(it.group)} picked={picked === it.id} player={player} kept={favorites.includes(it.id)}
                      addTip={t('desktopNavigation.libUseInAssets')} onPick={() => setPicked(it.id)} onAdd={() => openInAssets(cat, it.group, it.kind)} drag={{}} here={hereOf(it.id)} />
                  ) : (
                    <Card item={it} lang={lang} picked={picked === it.id} kept={favorites.includes(it.id)} mark={group === KIND_STARRED}
                      square={cat !== 'template' && !(cat === 'text' && it.kind === 'page')} here={hereOf(it.id)} hover={{}} previewing={false}
                      onPick={() => setPicked(it.id)} onAdd={() => openInAssets(cat, it.group, it.kind)} />
                  )}
                </div>
              ))}
            </div>
          )}
          {drawn < shown.length ? <button type="button" className="side-page-quiet library-kind-more" onClick={() => setDrawn((n) => n + PAGE)}>{t('desktopNavigation.libShowMore')}</button> : null}
        </div>
        {item ? (
          /* the thing picked: what it is, where it comes from, what is done to it */
          <aside className="library-details" data-library-thing={item.id}>
            <div className="library-details-head"><h2>{t('desktopNavigation.libDetails')}</h2></div>
            <span className="library-details-picture">
              {item.kind === 'sound' || cat === 'music' ? null : <img src={posterUrl(item)} alt="" draggable={false} style={{ width: '100%', height: '100%', objectFit: 'contain' }} />}
            </span>
            <div className="library-details-name">
              <h3>{nameOf(item.name, lang)}</h3>
              <button type="button" className="side-page-icon" data-on={favorites.includes(item.id) ? '' : undefined}
                aria-label={t(favorites.includes(item.id) ? 'assetDrawer.unstar' : 'assetDrawer.star')} title={t(favorites.includes(item.id) ? 'assetDrawer.unstar' : 'assetDrawer.star')}
                onClick={() => toggleFavorite(item.id)}>
                <Star size={17} strokeWidth={1.8} fill={favorites.includes(item.id) ? 'currentColor' : 'none'} />
              </button>
            </div>
            <div className="library-details-actions">
              <button type="button" className="side-page-primary" onClick={() => openInAssets(cat, item.group, item.kind)}><ArrowUpRight size={15} strokeWidth={2.2} aria-hidden />{t('desktopNavigation.libUseInAssets')}</button>
              {inCommunity && item.by ? <button type="button" className="side-page-quiet" onClick={() => openPlugins({ line: `kind:${cat as LibraryCategory}`, page: `asset:${item.id}` })}>{t('assetDrawer.seeInCommunity')}</button> : null}
            </div>
            <dl className="library-details-facts">
              {item.group ? <><dt>{t('desktopNavigation.libPackLabel')}</dt><dd>{packName(item.group)}</dd></> : null}
              <dt>{t('desktopNavigation.libMaker')}</dt><dd>{item.by ? makerName(item.by) : 'OpenFilm'}</dd>
              <dt>{t('desktopNavigation.libKind')}</dt><dd>{t(`assetDrawer.cat_${cat}`)}</dd>
            </dl>
            {item.group ? <button type="button" className="side-page-quiet library-details-out" onClick={() => takeOut(item.group)}><Trash2 size={14} strokeWidth={1.8} aria-hidden />{t('desktopNavigation.libPackOut').replace('{name}', packName(item.group))}</button> : null}
          </aside>
        ) : null}
      </div>
      {menu ? <ContextMenu x={menu.x} y={menu.y} items={menu.items} onClose={() => setMenu(null)} /> : null}
    </>
  );
}

/** The voice-over's: the person's own voices (recorded, cloned), the starred, every voice of the services. */
function LibraryVoices({ group, query, onGroup, toolbar }: KindProps) {
  const t = useT();
  const favorites = useLibraryFavorites();
  const player = usePlayer<VoiceSample>(() => {}, (sample) => sample.voice.sample ?? sample.id, true);
  const [picked, setPicked] = React.useState<string | null>(null);
  const pane = group === KIND_STARRED ? STARRED : group === ALL_VOICES ? '' : MY_VOICES;
  const chip = (id: string, label: string) => (
    <button key={id || 'mine'} type="button" className="library-place" aria-pressed={group === id} onClick={() => onGroup(id)}>{label}</button>
  );
  return (
    <>
      <div className="library-places" data-library-places="voice">
        {chip('', t('assetDrawer.railMine'))}
        {chip(KIND_STARRED, t('assetDrawer.favorites'))}
        {chip(ALL_VOICES, t('assetDrawer.all'))}
      </div>
      {toolbar}
      <div className="library-kind" data-library-kind="voice">
        <VoicesPane group={pane} query={query} favorites={favorites} onServices={() => openInAssets('voice')} onAll={() => onGroup(ALL_VOICES)} onMyVoices={() => onGroup('')}
          player={player} previewBar={null} picked={picked} onPick={setPicked} onClosePreview={() => { setPicked(null); player.close(); }} />
      </div>
    </>
  );
}
