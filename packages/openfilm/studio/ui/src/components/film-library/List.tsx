/**
 * The Library's kinds beside a film: the list of the app's left column (components/LibraryNavigation), in the person's
 * own order and with what they put away behind 更多, and first in it the film itself. After them the pages plugins have
 * in the Library.
 */
import * as React from 'react';
import { ChevronUp, Ellipsis, Film } from 'lucide-react';
import { useT } from '@/i18n';
import { filmOf, filmPlace, LIBRARY_GROUPS, useLibrarySpot, type LibraryKind } from '@/lib/library-kinds';
import { orderOf, useLibraryRows } from '@/lib/library-rows';
import { CategoryMark, useCategoryName, usePluginTabs } from '../library/plugin-tabs';
import { cell } from '../library-page/cell';
import { queryCell, useDesk } from '../library-page/desk';
import { KindMark } from '../library-page/kind-mark';
import css from './room.module.css';
import { paneCell, useSide } from './side';

/** Whether the rows put away are in sight too. */
const moreCell = cell(false);

export function KindList() {
  const t = useT();
  const desk = useDesk();
  const { projectId } = useSide();
  const spot = useLibrarySpot();
  const pane = paneCell.use();
  const rows = useLibraryRows();
  const more = moreCell.use();
  const tabs = usePluginTabs(projectId);
  const nameOf = useCategoryName(tabs);

  const plugin = pane?.as === 'plugin' ? pane.id : null;
  const film = !plugin && spot.kind === 'files' && filmOf(spot.at) !== null;
  const shown = plugin || film ? null : spot.kind;
  const waits = (kind: LibraryKind) => rows.away.includes(kind);
  const seen = (kind: LibraryKind) => more || !waits(kind) || kind === shown;
  const hidden = LIBRARY_GROUPS.flatMap(({ kinds }): readonly LibraryKind[] => kinds).filter(waits).length;
  /* a row pressed is that place, whatever was looked for: also the one that is shown */
  const go = (kind: LibraryKind, at = '') => { queryCell.set(''); desk.go({ kind, at }); };
  const lit = plugin ?? (film ? 'film' : shown);
  const list = React.useRef<HTMLElement>(null);
  React.useLayoutEffect(() => { list.current?.querySelector('[aria-current]')?.scrollIntoView({ block: 'nearest' }); }, [lit]);

  const row = (id: string, name: string, mark: React.ReactNode, onPress: () => void, title?: string) => (
    <button key={id} type="button" className={css.row} data-film-kind={id} aria-current={lit === id ? 'page' : undefined} title={title} onClick={onPress}>{mark}<span>{name}</span></button>
  );
  return (
    <nav ref={list} className={css.list} aria-label={t('desktopNavigation.library')} data-film-list="">
      {row('film', t('filmLibrary.film'), <Film size={16} strokeWidth={film ? 2.1 : 1.7} aria-hidden />, () => go('files', filmPlace(projectId)), t('filmLibrary.filmSay'))}
      {LIBRARY_GROUPS.map(({ name }) => {
        const kinds = orderOf(rows, name).filter(seen);
        return kinds.length ? (
          <div key={name} role="group" aria-label={t(`libraryKinds.${name}`)}>
            <div className={css.name}>{t(`libraryKinds.${name}`)}</div>
            {kinds.map((kind) => row(kind, t(kind === 'sound' ? 'filmLibrary.sounds' : `libraryKinds.${kind}`), <KindMark kind={kind} on={kind === shown} />, () => go(kind)))}
          </div>
        ) : null;
      })}
      {tabs.map((tab, i) => (
        <React.Fragment key={tab.id}>
          {i ? null : <hr className={css.rule} />}
          {row(tab.id, nameOf(tab.id), <CategoryMark id={tab.id} tabs={tabs} on={plugin === tab.id} size={16} />, () => { queryCell.set(''); paneCell.set({ as: 'plugin', id: tab.id }); })}
        </React.Fragment>
      ))}
      {hidden || more ? (
        <button type="button" className={`${css.row} ${css.more}`} aria-expanded={more} data-film-more="" title={more ? undefined : t('libraryKinds.moreNote')} onClick={() => moreCell.set(!more)}>
          {more ? <ChevronUp size={16} aria-hidden /> : <Ellipsis size={16} aria-hidden />}<span>{t(more ? 'libraryKinds.less' : 'libraryKinds.more')}</span>
        </button>
      ) : null}
    </nav>
  );
}
