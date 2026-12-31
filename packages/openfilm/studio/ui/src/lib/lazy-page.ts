import { createElement, use, useReducer, useSyncExternalStore, type ComponentType, type ReactNode } from 'react';
import { pageMissing } from './fresh-page.ts';

/** A window loading itself anew (lib/fresh-page) keeps its opening screen this long before it says the page failed. */
const ANEW_MS = 5000;

/**
 * Share one import across all mounted copies of a page. A failed import
 * stays settled until the person asks to try again. Catch only the import:
 * rendering the page still goes through the usual React error handling. A file
 * that is gone because OpenFilm was built anew under the window is no failure:
 * the window loads itself again and comes back to the page.
 */
export function lazyPage<P extends object>(
  load: () => Promise<ComponentType<P>>,
  failed: (props: P, retry: () => void) => ReactNode,
  opening?: () => ReactNode,
) {
  let pending: Promise<ComponentType<P> | null> | undefined;
  const request = () => pending ??= load().catch(async (error: unknown) => {
    console.error('[studio] a page could not be loaded', error);
    if (await pageMissing()) await new Promise((done) => setTimeout(done, ANEW_MS));
    return null;
  });
  // A desktop tab already has its own opening screen. Show the module as soon as it arrives,
  // without waiting for React's Suspense retry delay before the project read can even start.
  if (opening) {
    let page: ComponentType<P> | null | undefined;
    const listeners = new Set<() => void>();
    const notify = () => { for (const listener of listeners) listener(); };
    const start = () => { void request().then((loaded) => { page = loaded; notify(); }); };
    const subscribe = (listener: () => void) => {
      listeners.add(listener);
      if (!pending) start();
      return () => { listeners.delete(listener); };
    };
    const retry = () => {
      if (page !== null) return;
      page = undefined;
      pending = undefined;
      start();
      notify();
    };
    const current = () => page;
    return function OpeningPage(props: P) {
      const Loaded = useSyncExternalStore(subscribe, current, current);
      if (Loaded === undefined) return opening();
      if (Loaded) return createElement(Loaded, props);
      return failed(props, retry);
    };
  }
  return function Page(props: P) {
    const [, redraw] = useReducer((n: number) => n + 1, 0);
    const Loaded = use(request());
    if (Loaded) return createElement(Loaded, props);
    return failed(props, () => { pending = undefined; redraw(); });
  };
}
