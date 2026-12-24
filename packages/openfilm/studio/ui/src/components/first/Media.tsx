/** What to begin with: a folder pointed at, a few files, or our sample photos; and where on this computer the Library is kept. */
import * as React from 'react';
import { Files, FolderInput, HardDrive, Images, Loader2 } from 'lucide-react';
import { api } from '@/api';
import { useT } from '@/i18n';
import { firstTime } from '@/lib/first-time';
import { studioHost } from '@/lib/host';
import { folderPlace, showLibrarySpot, type LibrarySpot } from '@/lib/library-kinds';
import { useSaid } from '@/lib/library-undo';
import { useLibraryWall } from '@/lib/library-wall';
import { refreshSaved } from '@/lib/saved';
import { sideHistory } from '@/lib/side-history';
import { ConfirmDialog } from '../ConfirmDialog';
import { useFolders } from '../library-page/folders';
import { chooseFiles } from '../library-page/own-files';
import { fillIn } from '../library-page/words';
import { bringSamples } from './samples';
import css from './first.module.css';

/** The Library's page, at one of its places. */
export function toLibrary(spot: LibrarySpot): void {
  showLibrarySpot(spot, 'page');
  sideHistory.open({ page: 'library', place: spot.kind, at: spot.at });
}

/** A place on this computer as one knows it: from one's own folder on, a step after another. */
function placeWords(path: string, movies: string): string {
  const home = /^(\/Users\/[^/]+|\/home\/[^/]+|[A-Za-z]:\\Users\\[^\\]+)(?=[\\/])/.exec(path)?.[0] ?? '';
  const parts = path.slice(home.length).split(/[\\/]+/).filter(Boolean);
  if (home && parts[0] === 'Movies') parts[0] = movies;
  return parts.join(' › ');
}

function KeptIn() {
  const t = useT();
  const { files } = useLibraryWall();
  const [where, setWhere] = React.useState<{ path: string; fixed?: boolean } | null>(null);
  const [asking, setAsking] = React.useState<string | null>(null);
  const [busy, setBusy] = React.useState(false);
  const [failed, setFailed] = React.useState('');
  React.useEffect(() => { let live = true; void api.locations().then((all) => { if (live) setWhere(all.saved); }, () => {}); return () => { live = false; }; }, []);
  const pick = studioHost?.folders?.pick;
  if (!where) return null;
  const move = async (to: string) => {
    setBusy(true); setFailed('');
    try {
      const done = await api.chooseSaved(to);
      setWhere(done.locations.saved);
      refreshSaved();
      if (done.failed.length) setFailed(fillIn(t('firstTime.elsewhereFailed'), { why: done.failed.map((one) => one.name).join(', ') }));
    } catch (error) { setFailed(fillIn(t('firstTime.elsewhereFailed'), { why: error instanceof Error ? error.message : String(error) })); } finally { setBusy(false); }
  };
  const elsewhere = async () => {
    const to = await pick!({ title: t('firstTime.elsewherePick'), button: t('settings.storage.pickButton'), at: where.path }).catch(() => null);
    if (!to) return;
    /* there is something in it already: asked, as it all goes there */
    if (files.length) setAsking(to); else await move(to);
  };
  return <>
    <div className={css.kept}>
      <span><HardDrive size={14} strokeWidth={1.8} aria-hidden />{t('firstTime.keptIn')}</span>
      <b title={where.path}>{placeWords(where.path, t('firstTime.movies'))}</b>
      {pick && !where.fixed ? <button type="button" className={css.quiet} disabled={busy} data-first-elsewhere="" onClick={() => void elsewhere()}>{busy ? <Loader2 size={13} className={css.spin} aria-hidden /> : null}{t('firstTime.elsewhere')}</button> : null}
    </div>
    {failed ? <p role="alert" className={css.failed}>{failed}</p> : null}
    <ConfirmDialog open={asking !== null} title={t('settings.storage.savedMove')} description={asking ? `${asking}\n${t('settings.storage.savedChangeNote')}` : undefined}
      confirmLabel={t('settings.storage.savedMove')} onCancel={() => setAsking(null)} onConfirm={() => { const to = asking!; setAsking(null); void move(to); }} />
  </>;
}

export function Media() {
  const t = useT();
  const said = useSaid();
  const [busy, setBusy] = React.useState('');
  const [failed, setFailed] = React.useState('');
  const { landing } = useFolders();
  /* through with it as soon as something is there: the Library, with what was just brought in */
  const from = async (what: string, bring: () => Promise<string | null>) => {
    if (busy) return;
    setBusy(what); setFailed('');
    const at = await bring().catch(() => null);
    setBusy('');
    if (at === null) { if (what === 'samples') setFailed(t('firstTime.samplesFailed')); return; }
    firstTime.end();
    toLibrary({ kind: 'files', at });
  };
  const choose = (folder: boolean) => async () => ((await chooseFiles(folder, landing)).length ? '' : null);
  const tile = (what: string, Icon: typeof Files, bring: () => Promise<string | null>) => (
    <button type="button" disabled={Boolean(busy)} aria-busy={busy === what || undefined} data-first-from={what} onClick={() => void from(what, bring)}>
      {busy === what ? <Loader2 size={26} strokeWidth={1.5} className={css.spin} aria-hidden /> : <Icon size={26} strokeWidth={1.5} aria-hidden />}
      <b>{t(`firstTime.${what}`)}</b><small>{t(`firstTime.${what}Say`)}</small>
    </button>
  );
  const wrong = failed || (said?.error ? said.text : '');
  return <>
    <h1>{t('firstTime.media')}</h1>
    <p>{t('firstTime.mediaSay')}</p>
    <div className={css.from}>
      {tile('folder', FolderInput, choose(true))}
      {tile('files', Files, choose(false))}
      {tile('samples', Images, async () => { const folder = await bringSamples(); return folder === null ? null : folderPlace(folder); })}
    </div>
    <KeptIn />
    {wrong ? <p role="alert" className={css.failed}>{wrong}</p> : null}
  </>;
}
