/** Of the websites: how they are used; of the one that is open, what it is, what is kept from it already, and what can be done with it. */
import * as React from 'react';
import { ExternalLink } from 'lucide-react';
import { useT } from '@/i18n';
import { studioHost } from '@/lib/host';
import { useLibraryWall, type OwnFile } from '@/lib/library-wall';
import { Small } from './FileCell';
import css from './info.module.css';
import { Fact, Part } from './InfoFile';
import { showInFolder } from './reveal';
import { hostOf, useOpenSite, useSiteOf, useSites } from './site-list';
import { SiteMark } from './SiteMark';
import { useSpaceText } from '@/i18n/library-files';

/** So many of what is kept from it are shown: three lines of three. */
const SHOWN = 9;
const plain = (host: string) => host.split('.').slice(-2).join('.');

export function InfoSite() {
  const words = useSpaceText();
  const open = useOpenSite();
  const of = useSiteOf(open);
  const count = useSites()?.length ?? 0;
  if (!open) return <>
    <h3 className={css.title} data-boxed="">{words('sites')}</h3>
    <Part name={words('facts')}><dl className={css.kv}><Fact name={words('items')}>{count.toLocaleString()}</Fact></dl></Part>
    <p className={`${css.none} ${css.apart}`}>{words('siteHow')}</p>
  </>;
  const site = of ?? { url: open.address, name: open.host.replace(/^www\./, ''), ...(open.icon ? { icon: open.icon } : {}) };
  return <>
    <div className={css.siteHead}><SiteMark site={site} size={44} /><div><b>{site.name}</b><small>{hostOf(site.url)}</small></div></div>
    <Part name={words('facts')}>
      <dl className={css.kv}>
        <Fact name={words('sitePage')} says>{open.title || (open.loading ? '' : open.host)}</Fact>
        <Fact name={words('siteAddress')} says><button type="button" className={css.kept} title={open.address} aria-label={words('copyAddress')} onClick={() => { void navigator.clipboard.writeText(open.address); }}><span>{open.address.replace(/^https?:\/\/(www\.)?/, '')}</span></button></Fact>
      </dl>
    </Part>
    <Kept host={plain(site.url ? hostOf(site.url) : open.host)} />
    <button type="button" className={css.out} onClick={() => void studioHost?.sites?.act('outside')}><ExternalLink size={14} strokeWidth={1.7} aria-hidden />{words('siteOutside')}</button>
  </>;
}

/** What is in the library from there, the newest first. */
function Kept({ host }: { host: string }) {
  const t = useT();
  const words = useSpaceText();
  const wall = useLibraryWall();
  const its = React.useMemo(() => {
    const from = (file: OwnFile) => { try { return plain(new URL(file.from?.page ?? file.from?.file ?? '').hostname) === host; } catch { return false; } };
    return wall.files.filter(from).sort((a, b) => b.mtimeMs - a.mtimeMs);
  }, [wall.files, host]);
  return (
    <Part name={its.length ? `${words('siteKept')} (${its.length.toLocaleString()})` : words('siteKept')}>
      {its.length ? <div className={css.keptOf}>{its.slice(0, SHOWN).map((file) => <button key={file.path} type="button" title={file.name} aria-label={`${t('libraryPage.enlarge')} ${file.name}`} onClick={() => showInFolder(file.path)}><Small file={file} /></button>)}</div>
        : <p className={css.none}>{words('siteHowKeep')}</p>}
    </Part>
  );
}
