/**
 * The library's own folder is not where it was: its disk is away, or it was moved or renamed. The page says which, and
 * has everything back by itself as soon as it is there again (lib/library-wall looks every little while). Kept in
 * another place now, it is pointed at; and where no library is found, an empty one can begin.
 */
import * as React from 'react';
import { useT } from '@/i18n';
import { api, ApiError } from '@/api';
import { diskOf, placeOf } from '@/lib/library-away';
import { say, sayError } from '@/lib/library-undo';
import { pickFromComputer, refreshSaved } from '@/lib/saved';
import { Blank } from './Frame';
import page from './page.module.css';
import { awaySaid, fillIn } from './words';

export function Away({ at }: { at: string }) {
  const t = useT();
  const [busy, setBusy] = React.useState(false);
  const nameOf = (path: string) => path.split(/[\\/]/).filter(Boolean).at(-1) ?? path;
  const use = async (path: string, how: 'find' | 'fresh') => {
    try {
      await api.replaceSaved(path, how);
      say(how === 'find' ? t('libraryPage.libraryBack') : fillIn(t('libraryPage.libraryBegun'), { name: nameOf(path) }));
      refreshSaved();
    } catch (error) {
      if (error instanceof ApiError && error.status === 404) say(fillIn(t('libraryPage.noLibrary'), { name: nameOf(path) }), { also: { label: t('libraryPage.beginHere'), run: () => void use(path, 'fresh') } });
      else sayError(t('libraryPage.failed'));
    }
  };
  const point = async () => {
    const to = await pickFromComputer(t('libraryPage.whereNow'), true).catch(() => []);
    if (to === 'no-dialog') sayError(t('media.noDialog'));
    else if (to[0]) await use(to[0], 'find');
  };
  return (
    <Blank title={awaySaid(t, at)} actions={
      <button type="button" className={`${page.button} ${page.outlined}`} disabled={busy} data-library-point="" onClick={() => { setBusy(true); void point().finally(() => setBusy(false)); }}>{t('libraryPage.elsewhere')}</button>
    }>{diskOf(at) ? t('libraryPage.diskAwayNote') : fillIn(t('libraryPage.libraryLostNote'), { place: placeOf(at) })}</Blank>
  );
}
