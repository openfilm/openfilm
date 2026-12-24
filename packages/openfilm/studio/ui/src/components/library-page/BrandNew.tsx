/**
 * A brand begun: of the address of its web site, where its logo, colors and fonts are read; of a logo; or of a name
 * alone. The same few lines are the page while there is none yet, and a small window for another one.
 */
import * as React from 'react';
import { Globe, LoaderCircle } from 'lucide-react';
import { useT } from '@/i18n';
import { studioHost } from '@/lib/host';
import { BrandError, brandActions } from '@/lib/library-brands';
import { say, sayError } from '@/lib/library-undo';
import { useFileDialog } from '../chat-home/HeldFiles';
import css from './brands.module.css';
import { useDesk } from './desk';
import { newBrandCell, type BrandOf } from './new-brand';
import page from './page.module.css';
import roles from './roles.module.css';
import { fillIn } from './words';
import { Window } from './Window';

export const PICTURES = 'image/*,.svg,.heic,.heif';
/** What went wrong, in the words of what was being done. */
export function brandTrouble(error: unknown, t: (key: string) => string): string {
  if (error instanceof BrandError) {
    if (error.code === 'not-an-address') return t('libraryPage.brandNotSite');
    if (error.code === 'cannot-read') return t('libraryPage.brandUnread');
    if (error.status === 415) return t('libraryPage.brandMarkUnread');
  }
  return t('libraryPage.failed');
}

/** Made, shown, and said with its way back. */
function useKeep() {
  const t = useT();
  const desk = useDesk();
  return async (from: Parameters<typeof brandActions.keep>[0]) => {
    const brand = await brandActions.keep(from);
    desk.go({ kind: 'brand', at: brand.id });
    say(fillIn(t('libraryPage.brandKept'), { name: brand.name }), { undo: async () => { await brandActions.drop(brand.id); desk.go({ kind: 'brand', at: '' }); } });
  };
}

/** The address of its site, and the two other ways to begin. */
function Begin({ onDone, onMark, focused, site: given = '' }: { onDone?: () => void; onMark: (logo?: File) => void; focused?: boolean; site?: string | undefined }) {
  const t = useT();
  const keep = useKeep();
  const [typed, setTyped] = React.useState(given);
  const [busy, setBusy] = React.useState(false);
  const [wrong, setWrong] = React.useState('');
  const picker = useFileDialog(([logo]) => { if (logo) onMark(logo); });
  const go = async () => {
    const site = typed.trim();
    if (!site || busy) return;
    setBusy(true);
    setWrong('');
    try { await keep({ site }); onDone?.(); } catch (error) { setWrong(brandTrouble(error, t)); setBusy(false); }
  };
  /* the address was given with it: it is read at once */
  React.useEffect(() => { if (given) void go(); }, []); // eslint-disable-line react-hooks/exhaustive-deps
  return (
    <form className={css.begin} data-library-brand-begin="" onSubmit={(event) => { event.preventDefault(); void go(); }}>
      <label className={css.site}>
        {busy ? <LoaderCircle size={16} strokeWidth={1.8} className={css.spin} /> : <Globe size={16} strokeWidth={1.7} />}
        {busy ? <span role="status">{fillIn(t('libraryPage.brandReading'), { site: typed.trim().replace(/^https?:\/\//, '').replace(/\/$/, '') })}</span>
          : <input value={typed} autoFocus={focused} placeholder={t('libraryPage.brandSite')} aria-label={t('libraryPage.brandSite')} spellCheck={false} autoCapitalize="off" autoCorrect="off" data-library-brand-site="" onChange={(event) => { setTyped(event.target.value); setWrong(''); }} />}
        <button type="submit" className={`${page.button} ${page.full}`} disabled={busy || !typed.trim()} data-library-brand-read="">{t('libraryPage.brandRead')}</button>
      </label>
      {wrong ? <p role="alert" className={css.wrong}>{wrong}</p> : null}
      <div className={css.others}>
        <span>{t('libraryPage.brandOr')}</span>
        <button type="button" className={`${page.button} ${page.quietButton}`} disabled={busy} data-library-brand-logo="" onClick={() => picker.open({ accept: PICTURES, many: false })}>{t('libraryPage.brandFromMark')}</button>
        <button type="button" className={`${page.button} ${page.quietButton}`} disabled={busy} data-library-brand-name="" onClick={() => onMark()}>{t('libraryPage.brandFromName')}</button>
      </div>
      {picker.input}
    </form>
  );
}

/** While there is none: what a brand is good for, and how it is begun. */
export function FirstBrand() {
  const t = useT();
  return (
    <div className={page.blank} data-library-blank="">
      <b>{t('libraryPage.brandNone')}</b>
      <p style={{ whiteSpace: 'pre-line' }}>{t('libraryPage.brandNoneNote')}</p>
      <div style={{ width: '100%', marginTop: 16 }}><Begin onMark={(logo) => newBrandCell.set({ ...(logo ? { logo } : {}), named: true })} /></div>
    </div>
  );
}

export function BrandNew() {
  const asked = newBrandCell.use();
  return asked ? <Opened key={asked.logo ? `${asked.logo.name}:${asked.logo.size}` : asked.own?.file ?? asked.site ?? 'begin'} {...asked} /> : null;
}

function Opened({ logo, own, site, named }: BrandOf & { named?: boolean }) {
  const t = useT();
  const close = () => newBrandCell.set(null);
  const [step, setStep] = React.useState<Pick<BrandOf, 'logo' | 'own'> | null>(logo || own || named ? { logo, ...(own ? { own } : {}) } : null);
  return (
    <Window label={t('libraryPage.brandNew')} width={400} onClose={close} data-library-brand-new="">
      <h2>{t('libraryPage.brandNew')}</h2>
      {step ? <Named {...step} onClose={close} /> : <Begin focused site={site} onDone={close} onMark={(file) => setStep(file ? { logo: file } : {})} />}
    </Window>
  );
}

/** What it is called, with the logo it is begun with. */
function Named({ logo, own, onClose }: Pick<BrandOf, 'logo' | 'own'> & { onClose: () => void }) {
  const t = useT();
  const keep = useKeep();
  const [name, setName] = React.useState('');
  const [busy, setBusy] = React.useState(false);
  const [shown, setShown] = React.useState(own ? `/api/saved/file?path=${encodeURIComponent(own.file)}` : '');
  React.useEffect(() => {
    if (!logo) return undefined;
    const url = URL.createObjectURL(logo);
    setShown(url);
    return () => URL.revokeObjectURL(url);
  }, [logo]);
  const go = async () => {
    if (!name.trim() || busy) return;
    const path = own?.path ?? (logo ? studioHost?.folders?.pathOf(logo) : undefined);
    setBusy(true);
    try { await keep({ name: name.trim(), ...(path ? { path } : {}) }); onClose(); } catch (error) { setBusy(false); sayError(brandTrouble(error, t)); }
  };
  return <>
    {shown ? <div className={css.given}><img src={shown} alt="" onError={() => setShown('')} /></div> : null}
    <input autoFocus value={name} maxLength={60} placeholder={t('libraryPage.brandNamed')} aria-label={t('libraryPage.brandNamed')} data-library-brand-named="" onChange={(event) => setName(event.target.value)}
      onKeyDown={(event) => { if (event.key === 'Enter' && !event.nativeEvent.isComposing) { event.preventDefault(); void go(); } }} />
    <div className={roles.foot}>
      <span />
      <button type="button" className={`${page.button} ${page.quietButton}`} onClick={onClose}>{t('libraryPage.cancel')}</button>
      <button type="button" className={`${page.button} ${page.full}`} disabled={busy || !name.trim()} data-library-brand-make="" onClick={() => void go()}>{t('libraryPage.brandMake')}</button>
    </div>
  </>;
}
