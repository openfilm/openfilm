/**
 * What can be pointed at from the place to write on Chat's home: one's own files, the people, things and places kept for
 * every film, and what is ready made in the Library. Each goes into what is written its own way (`give`).
 */
import * as React from 'react';
import { useLanguage, useT } from '@/i18n';
import { recentAssets, usedAsset } from '@/lib/home-tools';
import type { HeldFile } from '@/lib/held-files';
import type { HostComposerControl } from '@/lib/host';
import { fetchLibraryItem, libraryUrl, posterUrl, useLibraryFavorites } from '@/lib/library';
import { itemReference } from '@/lib/library-references';
import { useRoles, type RoleKind } from '@/lib/library-roles';
import { useLibraryWall } from '@/lib/library-wall';
import { savedSources, useStarredSaved } from '@/lib/saved';
import { held } from '../../library-page/begin';
import { starId } from '../../library-page/desk';
import { useItems, type ItemKind } from '../../library-page/items';
import { fileThing, roleThing, sortOf, type Thing as Kept } from '../../library-page/things';
import { feelOf, seconds } from '../../library-page/words';

export type AssetTab = 'recent' | 'files' | 'roles' | 'stock';
export interface Asset {
  key: string; name: string; thing: Kept;
  tab: Exclude<AssetTab, 'recent'>;
  /** what sort of thing it is, in a word; how long it lasts, when it does */
  sort: string; length: string;
  /** which of its tab it is among */
  among: RoleKind | ItemKind | 'files';
  /** what else is said of it */
  more: string;
  /** where its sound is, for one that is heard and not seen */
  sound?: () => Promise<string | null>;
}
export interface Assets {
  files: readonly Asset[]; roles: readonly Asset[]; stock: readonly Asset[]; recent: readonly Asset[];
  waiting: boolean;
  starred: (asset: Asset) => boolean;
  /** one or several of them at once */
  give: (some: readonly Asset[], to: { control: HostComposerControl | null; hold: (files: readonly HeldFile[]) => void }) => void;
}

const ROLES: readonly RoleKind[] = ['person', 'object', 'place'];
/* those with a command that brings them into a film; a template is a way of making one (the composer's tools) */
export const STOCK = ['music', 'sound', 'sticker', 'text', 'caption', 'effect', 'transition', 'filter'] as const satisfies readonly ItemKind[];

export function useAssets(): Assets {
  const t = useT(), language = useLanguage();
  const wall = useLibraryWall(), roles = useRoles(), items = useItems();
  const favorites = useLibraryFavorites(), starredFiles = useStarredSaved();
  const used = React.useSyncExternalStore(recentAssets.subscribe, recentAssets.get);
  const lasts = (ms: number | undefined) => (ms ? seconds(ms, t) : '');
  const all = React.useMemo(() => {
    const files = [...(wall?.files ?? [])].filter((file) => !file.link?.missing).sort((a, b) => b.mtimeMs - a.mtimeMs).map((file): Asset => {
      const thing = fileThing(file), folder = file.path.split('/').slice(1, -1).join(' / ');
      return { key: thing.key, name: file.name, thing, tab: 'files', among: 'files', sort: t(`homeTools.asset_${sortOf(thing)}`), length: lasts(file.durationMs), more: [folder, file.note ?? '', ...(file.tags ?? [])].filter(Boolean).join(' · '), ...(file.kind === 'audio' ? { sound: () => Promise.resolve(savedSources.file(file)) } : {}) };
    });
    const kept = [...(roles ?? [])].sort((a, b) => ROLES.indexOf(a.kind) - ROLES.indexOf(b.kind) || b.created - a.created).map((role): Asset => {
      const thing = roleThing(role);
      return { key: thing.key, name: role.name, thing, tab: 'roles', among: role.kind, sort: t(`libraryPage.role_${role.kind}`), length: '', more: role.about ?? '' };
    });
    const stock = STOCK.flatMap((kind) => (items?.[kind] ?? []).map((thing): Asset => ({
      key: thing.key, name: thing.name, thing, tab: 'stock', among: kind, sort: t(`libraryKinds.${kind}`), length: lasts(kind === 'music' || kind === 'sound' ? thing.item.durationMs : undefined), more: feelOf(thing.item, language).join(' · '),
      ...(kind === 'music' || kind === 'sound' ? { sound: async () => ((await fetchLibraryItem(thing.item.id)) ? libraryUrl(thing.item.id) : null) } : {}),
    })));
    return { files, roles: kept, stock };
  }, [wall?.files, roles, items, language]); // eslint-disable-line react-hooks/exhaustive-deps
  return React.useMemo((): Assets => {
    const by = new Map([...all.files, ...all.roles, ...all.stock].map((asset) => [asset.key, asset]));
    const starred = ({ thing }: Asset) => (thing.kind === 'file' ? starredFiles.has(thing.file.path) : favorites.includes(starId(thing) ?? ''));
    return {
      ...all, starred, recent: used.flatMap((key) => by.get(key) ?? []), waiting: !wall?.ready || !roles || !items,
      give: (some, { control, hold }) => {
        /* the files together: one by one, each would be held in place of the one before */
        const files = some.flatMap(({ thing }) => (thing.kind === 'file' ? [thing] : []));
        if (files.length) void held(files).then(hold);
        for (const { key, name, thing, sort, among } of some) {
          usedAsset(key);
          if (thing.kind === 'role') control?.write?.(`@${name} `);
          else if (thing.kind === 'item') control?.refer?.([itemReference(thing.item, among as (typeof STOCK)[number], { name, kind: sort, ...(among === 'sticker' ? { picture: posterUrl(thing.item) } : {}) })]);
        }
        control?.focus();
      },
    };
  }, [all, used, favorites, starredFiles, wall?.ready, roles, items]);
}
