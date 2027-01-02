import { useLanguage, useT, type Language } from '@/i18n';
import { spaceWord } from '@/i18n/library-files';
import { studioHost, type HostConnector } from '@/lib/host';
import { SITES } from '@/lib/library-kinds';
import { sideHistory } from '@/lib/side-history';
import { MOST_TABS, openSite } from '../library-page/site-list';
import { UNSPLASH } from '../library-page/site-offers';
import { fillIn } from '../library-page/words';

type Failure = Pick<HostConnector, 'error' | 'unavailableStatus' | 'away' | 'turnedAway'>;
type T = (path: string) => string;

export function connectorFailure(t: T, name: string, failure: Failure): string {
  if (failure.unavailableStatus) return fillIn(t('assetDrawer.connectorUnavailable'), { name, status: failure.unavailableStatus });
  if (failure.away || failure.turnedAway) return fillIn(t(failure.away ? 'assetDrawer.connectorAway' : 'assetDrawer.connectorTurnedAway'), { name });
  return t('assetDrawer.connectorFailed').replace('{why}', failure.error ?? '');
}

/** A separate, manual route. Opening a website never grants access to an agent. */
export function connectorWebsite(id: string, failure: Failure, t: T, lang: Language) {
  if (id !== 'unsplash' || !failure.unavailableStatus) return undefined;
  return {
    label: t('assetDrawer.connectorUnsplashWeb'),
    run: () => {
      if (studioHost?.sites) sideHistory.open({ page: 'library', place: 'files', at: SITES });
      openSite(UNSPLASH, fillIn(spaceWord(lang, 'tabsFull'), { n: MOST_TABS }));
    },
  };
}

export function ConnectorWebsite({ id, failure }: { id: string; failure: Failure }) {
  const action = connectorWebsite(id, failure, useT(), useLanguage());
  return action ? <button type="button" data-connector-website="" onClick={action.run}
    className="ml-2 font-medium text-[var(--accent)] hover:underline">{action.label}</button> : null;
}
