import { lazyPage } from '@/lib/lazy-page';
import { PageLoadFailure } from '../PageLoadFailure';

/** The Library and Community share each load and can retry without closing their page. */
export const PluginsPane = lazyPage(() => import('./PluginsPane').then((m) => m.PluginsPane),
  (_, retry) => <PageLoadFailure retry={retry} />);
export const QuickSearch = lazyPage(() => import('./PluginsPane').then((m) => m.QuickSearch),
  (_, retry) => <PageLoadFailure retry={retry} />);
