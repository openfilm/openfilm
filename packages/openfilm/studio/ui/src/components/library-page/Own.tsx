/** 「我的」 on a ready-made kind's page: what one brought in, made, kept from a film and added, in one list, the newest first; where there is none yet, the two ways to have one. */
import * as React from 'react';
import { FilePlus2, FolderDown } from 'lucide-react';
import { useLanguage, useT } from '@/i18n';
import { materialWords, type Material } from '@/i18n/materials';
import { useLibraryFavorites } from '@/lib/library';
import { useLibraryWall, type OwnFile } from '@/lib/library-wall';
import { ownLookKind } from '@/lib/own-look';
import { useOwnPacks } from '@/lib/own-packs';
import { SAVED } from '@/lib/saved';
import { Blank } from './Frame';
import { bringMaterial, BRINGS } from './material-in';
import { makeMaterial } from './material-cells';
import page from './page.module.css';
import { fileThing, type Thing, type ThingOf } from './things';

const FITS: Readonly<Record<Material, (file: OwnFile) => boolean>> = {
  music: (file) => file.kind === 'audio', sound: (file) => file.kind === 'audio', sticker: (file) => file.kind === 'image',
  filter: (file) => ownLookKind(file) === 'filter', text: (file) => file.kind !== 'other' || ownLookKind(file) === 'text',
  template: (file) => file.kind !== 'other', effect: (file) => file.kind !== 'other', transition: (file) => file.kind !== 'other',
};
/** One's own files of a kind: those in one's own packs of it, the newest first. */
export function useOwnFiles(kind: Material): readonly ThingOf<'file'>[] {
  const { packed } = useLibraryWall();
  const packs = useOwnPacks(kind);
  return React.useMemo(() => {
    const at = packs.map(({ path }) => `${path.startsWith(`${SAVED}/`) ? path : `${SAVED}/${path}`}/`);
    return packed.filter((file) => at.some((path) => file.path.startsWith(path)) && FITS[kind](file)).sort((a, b) => b.mtimeMs - a.mtimeMs).map(fileThing);
  }, [packed, packs, kind]);
}
/** What one added of a kind's things, the last added first. */
export function useStarredOf<T extends Thing>(things: readonly T[], idOf: (thing: T) => string): readonly T[] {
  const favorites = useLibraryFavorites();
  return React.useMemo(() => {
    const at = new Map(favorites.map((id, i) => [id, i]));
    return things.filter((thing) => at.has(idOf(thing))).sort((a, b) => at.get(idOf(a))! - at.get(idOf(b))!);
  }, [things, favorites, idOf]);
}

export function MaterialImports({ kind }: { kind: Material }) {
  const t = useT();
  const files = t('libraryPage.addFiles');
  const folder = t('libraryPage.addFolder');
  return <>
    <button type="button" className={page.headAction} data-material-files={kind} title={files} aria-label={files} onClick={() => void bringMaterial(kind)}>
      <FilePlus2 size={14} /><span>{files}</span>
    </button>
    <button type="button" className={page.headAction} data-material-folder={kind} title={folder} aria-label={folder} onClick={() => void bringMaterial(kind, true)}>
      <FolderDown size={14} /><span>{folder}</span>
    </button>
  </>;
}

/** None of one's own yet: how to have one. */
export function NoneOfOwn({ kind }: { kind: Material }) {
  const t = useT();
  const words = materialWords(useLanguage());
  return <Blank title={words.none[kind]} actions={<>
    {BRINGS[kind] ? <button type="button" className={`${page.button} ${page.soft}`} data-material-bring={kind} onClick={() => void bringMaterial(kind)}>{words.bring[kind]}</button> : null}
    <button type="button" className={`${page.button} ${page.full}`} data-material-new={kind} onClick={() => makeMaterial(kind)}>{t('homeTools.createWith')}</button>
  </>}>{words.noneNote[kind]}</Blank>;
}
