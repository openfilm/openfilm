import { createElement, use, useReducer, type ComponentType, type ReactNode } from 'react';

/**
 * Share one import across all mounted copies of a page. A failed import
 * stays settled until the person asks to try again. Catch only the import:
 * rendering the page still goes through the usual React error handling.
 */
export function lazyPage<P extends object>(
  load: () => Promise<ComponentType<P>>,
  failed: (props: P, retry: () => void) => ReactNode,
) {
  let pending: Promise<ComponentType<P> | null> | undefined;
  return function Page(props: P) {
    const [, redraw] = useReducer((n: number) => n + 1, 0);
    const Loaded = use(pending ??= load().catch((error: unknown) => {
      console.error('[studio] a page could not be loaded', error);
      return null;
    }));
    if (Loaded) return createElement(Loaded, props);
    return failed(props, () => { pending = undefined; redraw(); });
  };
}
