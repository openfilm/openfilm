/**
 * What there is to put into a film, as a bar over it: each a mark with its name under it, the one shown lit. First what
 * is in the film's own project (导入), one's files and subjects, then the materials, called and drawn as the app's sidebar
 * has them (components/LibraryNavigation) and in the order the person put them in there; after them the pages plugins
 * have in the Library. What each comes in stands down the left (SmallHead). To add to them is the Library's own page's.
 */
import * as React from 'react';
import { ChevronsLeft, ChevronsRight } from 'lucide-react';
import { useT } from '@/i18n';
import { placed, useAssetOrder } from '@/lib/asset-order';
import { filmOf, filmPlace, useLibrarySpot, type LibraryKind } from '@/lib/library-kinds';
import { useSideways } from '@/lib/sideways';
import { CategoryMark, useCategoryName, usePluginTabs } from '../library/plugin-tabs';
import { queryCell, useDesk } from '../library-page/desk';
import { AssetMark, ColumnMark } from '../library-page/asset-marks';
import css from './room.module.css';
import { paneCell, useSide } from './side';

const MATERIALS = ['template', 'text', 'music', 'sound', 'sticker', 'effect', 'transition', 'filter'] as const;
const SIZE = 19;

export function KindList() {
  const t = useT();
  const desk = useDesk();
  const { projectId } = useSide();
  const spot = useLibrarySpot();
  const pane = paneCell.use();
  const { materials } = useAssetOrder();
  const tabs = usePluginTabs(projectId);
  const nameOf = useCategoryName(tabs);

  const plugin = pane?.as === 'plugin' ? pane.id : null;
  const film = !plugin && spot.kind === 'files' && filmOf(spot.at) !== null;
  /* brands are among the subjects, on their page */
  const lit = plugin ?? (film ? 'film' : spot.kind === 'brand' ? 'role' : spot.kind);
  /* one pressed is that place, whatever was looked for: also the one that is shown */
  const go = (kind: LibraryKind, at = '') => { queryCell.set(''); desk.go({ kind, at }); };
  const bar = useSideways();
  React.useLayoutEffect(() => { bar.ref.current?.querySelector('[aria-current]')?.scrollIntoView({ block: 'nearest', inline: 'nearest' }); }, [lit, bar.ref]);

  const one = (id: string, name: string, mark: React.ReactNode, onPress: () => void, title?: string) => (
    <button key={id} type="button" className={css.kind} data-film-kind={id} aria-current={lit === id ? 'page' : undefined} title={title} onClick={onPress}>{mark}<span>{name}</span></button>
  );
  const more = t(bar.end ? 'assetDrawer.catsStart' : 'assetDrawer.catsMore');
  return (
    <div className={css.kinds}>
      <nav ref={bar.ref} aria-label={t('desktopNavigation.library')} data-film-list="" data-more={!bar.over ? undefined : bar.end ? 'before' : 'after'} onScroll={bar.read}
        onWheel={(event) => { if (!event.deltaX) event.currentTarget.scrollLeft += event.deltaY; }}>
        {one('film', t('filmLibrary.film'), <ColumnMark name="import" size={SIZE} />, () => go('files', filmPlace(projectId)), t('filmLibrary.filmSay'))}
        {one('files', t('filmLibrary.library'), <AssetMark name="files" size={SIZE} />, () => go('files'))}
        {one('role', t('libraryKinds.role'), <AssetMark name="subjects" size={SIZE} />, () => go('role'))}
        {placed(MATERIALS, materials).map((kind) => one(kind, t(`libraryKinds.${kind}`), <AssetMark name={kind} size={SIZE} />, () => go(kind)))}
        {tabs.map((tab) => one(tab.id, nameOf(tab.id), <CategoryMark id={tab.id} tabs={tabs} on={plugin === tab.id} size={SIZE} />, () => { queryCell.set(''); paneCell.set({ as: 'plugin', id: tab.id }); }))}
      </nav>
      {bar.over ? <button type="button" className={css.further} aria-label={more} title={more} data-film-further="" onClick={bar.toggle}>{bar.end ? <ChevronsLeft size={16} aria-hidden /> : <ChevronsRight size={16} aria-hidden />}</button> : null}
    </div>
  );
}
