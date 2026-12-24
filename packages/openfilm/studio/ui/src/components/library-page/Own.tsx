/** 「我的」 on a ready-made kind's page: what one starred of it, what one brought oneself, and how to bring more. */
import * as React from 'react';
import { Plus } from 'lucide-react';
import { useT } from '@/i18n';
import { useLibraryFavorites } from '@/lib/library';
import { useOwnPacks } from '@/lib/own-packs';
import { SAVED } from '@/lib/saved';
import { useLibraryWall } from '@/lib/library-wall';
import { ownPackFor } from './adds';
import { Blank, Section } from './Frame';
import { chooseFiles } from './own-files';
import page from './page.module.css';
import { fileThing, type Thing, type ThingOf } from './things';

/** The kinds one's own of which are files, brought into a pack of one's own. */
export type FileKind = 'music' | 'sound' | 'sticker';

/** One's own files of a kind: those in one's own packs of it, the newest first. */
export function useOwnFiles(kind: FileKind): readonly ThingOf<'file'>[] {
  const { packed } = useLibraryWall();
  const packs = useOwnPacks(kind);
  return React.useMemo(() => {
    const at = packs.map((pack) => `${pack.path.startsWith(`${SAVED}/`) ? pack.path : `${SAVED}/${pack.path}`}/`);
    return packed.filter((file) => at.some((path) => file.path.startsWith(path)) && (kind === 'sticker' ? file.kind === 'image' : file.kind === 'audio')).sort((a, b) => b.mtimeMs - a.mtimeMs).map(fileThing);
  }, [packed, packs, kind]);
}
/** The starred of a kind's things, the last starred first. */
export function useStarredOf<T extends Thing>(things: readonly T[], idOf: (thing: T) => string): readonly T[] {
  const favorites = useLibraryFavorites();
  return React.useMemo(() => {
    const at = new Map(favorites.map((id, i) => [id, i]));
    return things.filter((thing) => at.has(idOf(thing))).sort((a, b) => at.get(idOf(a))! - at.get(idOf(b))!);
  }, [things, favorites, idOf]);
}

/** `files`: one's own, as files (`own`) or not at all; `starred`: what one starred, drawn as the kind is; `kept`: what one made in a film and kept (kept.tsx), `how`: said when there is none of it. */
export function OwnOf({ kind, own, ownDrawn, starred, starredDrawn, kept, how }: { kind?: FileKind; own?: readonly Thing[]; ownDrawn?: React.ReactNode; starred: readonly Thing[]; starredDrawn: React.ReactNode; kept?: React.ReactNode; how?: string | undefined }) {
  const t = useT();
  const packs = useOwnPacks();
  const some = Boolean(own?.length);
  return <>
    {kept ? <><Section name={t('libraryPage.keptOnes')} />{kept}</> : null}
    {some ? <><Section name={t(`libraryPage.mine_${kind}`)} />{ownDrawn}</> : null}
    {starred.length ? <><Section name={t('libraryPage.starredOnes')} />{starredDrawn}</> : null}
    {kind ? (
      <div className={page.own} data-library-own={kind}>
        <p>{t(`libraryPage.bring_${kind}`)}</p>
        <button type="button" className={`${page.button} ${page.soft}`} onClick={() => void ownPackFor(kind, packs, t(`libraryPage.mine_${kind}`)).then((path) => chooseFiles(false, path))}><Plus size={14} strokeWidth={1.9} />{t(`libraryPage.bringThem_${kind}`)}</button>
      </div>
    ) : kept ? null : starred.length ? how ? <div className={page.own}><p>{how}</p></div> : null
      : <Blank title={t('libraryPage.noneStarred')}>{t('libraryPage.noneStarredNote')}{how ? <><br />{how}</> : null}</Blank>}
  </>;
}
