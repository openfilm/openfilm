/**
 * The library's ready-made things a person has, by the kind they are listed under: OpenFilm's own, less the packs put
 * away, and the Community's added. Captions (字幕) are the looks of words made to be read under a picture, apart from
 * titles (文字), which are looked at.
 */
import * as React from 'react';
import { useLanguage, type Language } from '@/i18n';
import { inLibrary, isClipMotion, TEXT_COMPONENT, useLibraryAdded, useLibraryIndex, type LibraryIndex, type LibraryItem } from '@/lib/library';
import { stickerPlace } from '@/lib/library-loved';
import type { PartedKind } from '@/lib/library-parts';
import { packKey, useLibraryPlaces } from '@/lib/library-places';
import { itemThing, type ThingOf } from './things';

export type ItemKind = PartedKind | 'caption';
export type Items = Readonly<Record<ItemKind, readonly ThingOf<'item'>[]>>;
const KINDS: readonly ItemKind[] = ['music', 'sound', 'caption', 'text', 'sticker', 'effect', 'transition', 'filter', 'template'];

const forCaptions = ({ kind, tags }: LibraryItem) => kind === 'textstyle' && Boolean(tags?.includes('subtitle') || tags?.includes('caption'));
/** The kind a thing is listed under; none: it is on no page of its own (how words move, a bare text). */
export function kindOf(item: LibraryItem): ItemKind | null {
  if (item.cat !== 'text') return (KINDS as readonly string[]).includes(item.cat) && !isClipMotion(item) ? item.cat as ItemKind : null;
  if (item.id === TEXT_COMPONENT || (item.kind !== 'textstyle' && item.kind !== 'page')) return null;
  return forCaptions(item) ? 'caption' : 'text';
}

/** Whether nothing of the Library has come to this computer yet. */
export const useListAway = (): boolean => Boolean(useLibraryIndex()?.away);

/* worked out once for everything on the page that asks: thousands of things */
let known: { index: LibraryIndex; added: unknown; hidden: unknown; lang: Language; items: Items } | null = null;
export function useItems(): Items | null {
  const lang = useLanguage();
  const index = useLibraryIndex();
  const added = useLibraryAdded();
  const { hidden } = useLibraryPlaces();
  return React.useMemo(() => {
    if (!index) return null;
    if (known?.index === index && known.added === added && known.hidden === hidden && known.lang === lang) return known.items;
    const items = Object.fromEntries(KINDS.map((kind) => [kind, [] as ThingOf<'item'>[]])) as Record<ItemKind, ThingOf<'item'>[]>;
    const away = new Set(hidden);
    for (const item of index.items) {
      const kind = kindOf(item);
      if (kind && inLibrary(item, added) && !away.has(packKey(item.group))) items[kind].push(itemThing(item, lang));
    }
    items.sticker.sort((a, b) => stickerPlace(a.item) - stickerPlace(b.item));
    known = { index, added, hidden, lang, items };
    return items;
  }, [index, added, hidden, lang]);
}
