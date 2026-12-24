/** Whose a thing from elsewhere is, and under what: as the site it is of says it, with the way there. */
import * as React from 'react';
import { Check, Copy, ExternalLink } from 'lucide-react';
import { useT } from '@/i18n';
import css from './info.module.css';

/** One thing that is known, by its name; none, when there is nothing to say of it. */
export const Line = ({ name, children }: { name: string; children: React.ReactNode }) => (children ? <><dt>{name}</dt><dd>{children}</dd></> : null);

/** What is asked of who uses a thing, by the licence it is under: its name, and in a few words what it lets one do. */
const LICENCES: readonly (readonly [RegExp, string, string])[] = [
  [/publicdomain\/zero|^cc0/i, 'CC0', 'libraryPage.licenseFree'],
  [/licenses\/by-sa\/([\d.]+)|^cc[ -]by-sa[ -]([\d.]+)/i, 'CC BY-SA', 'libraryPage.licenseAlike'],
  [/licenses\/by\/([\d.]+)|^cc[ -]by[ -]([\d.]+)/i, 'CC BY', 'libraryPage.licenseBy'],
  [/public\s?domain/i, '', 'libraryPage.licenseFree'],
  [/^https:\/\/www\.nasa\.gov\//i, 'NASA', 'libraryPage.licenseNasa'],
];
export function Whose({ from }: { from: { credit: string; license?: string | undefined; page?: string | undefined; by?: string | undefined; note?: string | undefined } }) {
  const t = useT();
  const [copied, setCopied] = React.useState(false);
  const license = from.license ?? '';
  const known = LICENCES.flatMap(([is, name, says]) => { const found = is.exec(license); return found ? [{ name: name ? [name, found[1] ?? found[2]].filter(Boolean).join(' ') : t('libraryPage.publicDomain'), says }] : []; })[0];
  const name = known?.name ?? (/^https?:/.test(license) ? t('libraryPage.terms') : license);
  const copy = () => { void navigator.clipboard.writeText(from.credit).then(() => { setCopied(true); setTimeout(() => setCopied(false), 1600); }, () => {}); };
  return <>
    <Line name={t('libraryPage.source')}>{from.page ? <a className={css.link} href={from.page} target="_blank" rel="noreferrer">{from.by ?? new URL(from.page).hostname}<ExternalLink size={12} strokeWidth={1.8} /></a> : null}</Line>
    <Line name={t('libraryPage.credit')}>{from.credit ? <>{from.credit}<button type="button" className={css.copy} aria-label={t('libraryPage.copyCredit')} title={t('libraryPage.copyCredit')} onClick={copy}>{copied ? <Check size={13} strokeWidth={2.2} /> : <Copy size={13} strokeWidth={1.8} />}</button></> : null}</Line>
    <Line name={t('libraryPage.license')}>{name ? <>
      {/^https?:/.test(license) ? <a className={css.link} href={license} target="_blank" rel="noreferrer">{name}<ExternalLink size={12} strokeWidth={1.8} /></a> : name}
      {known ? <p>{t(known.says)}</p> : null}
    </> : null}</Line>
    <Line name={t('libraryPage.mind')}>{from.note}</Line>
  </>;
}
