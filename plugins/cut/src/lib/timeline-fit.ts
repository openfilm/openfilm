/**
 * The timeline pane's height until the person drags it, one for a project's timelines: each fits its tracks (not
 * taller than they need), and a project's timelines are pages kept in the window together (openfilm/studio
 * keepPages), each with its own editor. A new timeline, two tracks where the one before had five, came up with a
 * shorter pane: the picture, the toolbar and the tracks all moved as it was shown, and moved back at the next tab.
 * Now the pages of one project's timelines take the tallest of their fits, so the editor keeps its place from one
 * to the other; a page let go no longer counts.
 */
import * as React from 'react';

/* each kept page's own fit, by its project's (the outer one's) id, then by the page's project id */
const fits = new Map<string, Map<string, number>>();
const told = new Set<() => void>();
let version = 0;

function tell() {
  version += 1;
  for (const listener of [...told]) listener();
}

function subscribe(listener: () => void): () => void {
  told.add(listener);
  return () => { told.delete(listener); };
}

/** The tallest fit of the project's pages but `page`'s own (0: none). */
function othersFit(project: string, page: string): number {
  let tallest = 0;
  for (const [id, fit] of fits.get(project) ?? []) if (id !== page) tallest = Math.max(tallest, fit);
  return tallest;
}

/**
 * The pane's height for the page of `page` (one of `project`'s timelines) whose tracks fit in `fit`: the tallest of
 * the project's pages kept. Told again when another of them changes its fit.
 */
export function useProjectTimelineFit(project: string, page: string, fit: number): number {
  React.useSyncExternalStore(subscribe, () => version);
  React.useLayoutEffect(() => {
    let mine = fits.get(project);
    if (!mine) fits.set(project, mine = new Map());
    if (mine.get(page) === fit) return;
    mine.set(page, fit);
    tell();
  }, [project, page, fit]);
  React.useLayoutEffect(() => () => {
    const mine = fits.get(project);
    if (!mine?.delete(page)) return;
    if (!mine.size) fits.delete(project);
    tell();
  }, [project, page]);
  return Math.max(fit, othersFit(project, page));
}
