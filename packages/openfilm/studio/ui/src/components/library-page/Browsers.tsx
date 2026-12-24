/**
 * The person's own browsers that keep things in the Library (the desktop app's extension for them): each a row among the
 * services in use, where it is cut off again. There is nothing to connect from here: it is asked for in the browser.
 */
import * as React from 'react';
import { Globe } from 'lucide-react';
import { useT } from '@/i18n';
import { studioHost } from '@/lib/host';
import css from './connectors.module.css';
import page from './page.module.css';

type Joined = { id: string; name: string; since: number };
const NONE: readonly Joined[] = [];

/** Those let in now. */
export function useBrowsers(): readonly Joined[] {
  const [joined, setJoined] = React.useState(NONE);
  React.useEffect(() => {
    const told = studioHost?.extension;
    if (!told) return undefined;
    let here = true;
    const read = () => void told.list().then((list) => { if (here) setJoined(list); }, () => {});
    read();
    const stop = told.onChange(read);
    return () => { here = false; stop(); };
  }, []);
  return joined;
}

export function BrowserRow({ browser: { id, name } }: { browser: Joined }) {
  const t = useT();
  const [parting, setParting] = React.useState(false);
  return (
    <div className={css.service} data-library-browser={name}>
      <span className={`${css.mark} ${css.globe}`} aria-hidden><Globe size={19} strokeWidth={1.7} /></span>
      <span className={css.words}><b>{name}</b><small title={t('libraryPage.conBrowser')}>{t('libraryPage.conBrowser')}</small></span>
      <span className={css.act}><button type="button" className={`${page.button} ${page.soft} ${page.small}`} disabled={parting} data-browser-part="" aria-label={`${t('assetDrawer.connectorDisconnect')} ${name}`}
        onClick={() => { setParting(true); void studioHost?.extension?.part(id).catch(() => setParting(false)); }}>{t('assetDrawer.connectorDisconnect')}</button></span>
    </div>
  );
}
