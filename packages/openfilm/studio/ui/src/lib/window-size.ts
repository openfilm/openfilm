/**
 * The window's size, followed as it is resized.
 *
 * The app loads a tab's page in a view that is not shown yet, where the window measures 0 × 0; its size comes with one
 * resize event as the view is shown. That event can fall between a component's first render and its effects, so the
 * size is read again once the listener is there (useSyncExternalStore does).
 */
import * as React from 'react';

export interface WindowSize { readonly width: number; readonly height: number }

let size: WindowSize = { width: 0, height: 0 };

/** The size now: the same object until it changes. */
export function windowSize(): WindowSize {
  const { innerWidth: width, innerHeight: height } = window;
  if (size.width !== width || size.height !== height) size = { width, height };
  return size;
}

function subscribe(changed: () => void): () => void {
  window.addEventListener('resize', changed);
  return () => window.removeEventListener('resize', changed);
}

export const useWindowSize = (): WindowSize => React.useSyncExternalStore(subscribe, windowSize);
