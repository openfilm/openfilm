import { lazyPage } from '@/lib/lazy-page';
import { PageLoadFailure } from '../PageLoadFailure';

let loading: Promise<typeof import('./PluginsPane')> | undefined;
const failedStyles: HTMLLinkElement[] = [];

// Vite remembers even failed stylesheets as preloaded. Replace just those links
// in place on Retry, keeping their attributes and order in the cascade.
function retryStyle(link: HTMLLinkElement) {
  return new Promise<void>((done) => {
    const next = link.cloneNode(false) as HTMLLinkElement;
    next.onload = () => done();
    next.onerror = () => { failedStyles.push(next); done(); };
    link.replaceWith(next);
  });
}

async function importPane() {
  if (failedStyles.length) {
    await Promise.all(failedStyles.splice(0).map(retryStyle));
    if (failedStyles.length) throw new Error('Could not load Community styles');
  }

  // The build inserts its stylesheet links synchronously at import time.
  const styles = () => document.head.querySelectorAll<HTMLLinkElement>('link[rel="stylesheet"]');
  const before = new Set(styles());
  const pane = import('./PluginsPane');
  for (const link of styles()) {
    if (!before.has(link)) link.addEventListener('error', () => failedStyles.push(link), { once: true });
  }
  return pane;
}

// Search and the page must wait for the same styles, even when opened together.
function loadPane() {
  return loading ??= importPane().catch((error: unknown) => { loading = undefined; throw error; });
}

export const PluginsPane = lazyPage(() => loadPane().then((m) => m.PluginsPane),
  (_, retry) => <PageLoadFailure retry={retry} />);
export const QuickSearch = lazyPage(() => loadPane().then((m) => m.QuickSearch),
  (_, retry) => <PageLoadFailure retry={retry} />);
