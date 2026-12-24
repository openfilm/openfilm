// @ts-check
import { isDeepStrictEqual } from 'node:util';

/** @typedef {ReturnType<ReturnType<typeof import('./browser.mjs').createBrowser>['state']>} State */

/**
 * The order is explicit, so closing or moving a tab cannot associate its
 * favicon with the next tab. A string reuses the whole row. An omitted
 * icon keeps the previous one, while null explicitly clears it.
 * @template {'id' | 'url'} K
 * @template {Record<K, string> & {icon: string | null}} T
 * @param {T[]} before @param {T[]} after @param {K} key
 */
function rows(before, after, key) {
  const previous = new Map(before.map((row) => [row[key], row]));
  return after.map((row) => {
    const old = previous.get(row[key]);
    if (!old || old.icon !== row.icon) return row;
    if (isDeepStrictEqual(old, row)) return row[key];
    const { icon, ...changed } = row;
    return changed;
  });
}

/** @param {State} before @param {State} next */
function changes(before, next) {
  const { projectId, active } = next;
  const tabs = !isDeepStrictEqual(before.tabs, next.tabs);
  const downloads = !isDeepStrictEqual(before.downloads, next.downloads);
  // The host replaces its immutable list when a bookmark or its icon changes.
  const bookmarks = before.bookmarks !== next.bookmarks;
  if (!tabs && !downloads && !bookmarks && before.active === active) return null;
  return {
    partial: true, projectId, active,
    ...(tabs ? { tabs: rows(before.tabs, next.tabs, 'id') } : {}),
    ...(bookmarks ? { bookmarks: rows(before.bookmarks, next.bookmarks, 'url') } : {}),
    ...(downloads ? { downloads: next.downloads } : {}),
  };
}

/**
 * Each editor window starts with its own complete snapshot. Only read
 * Electron's navigation history when a project has a mounted subscriber.
 * @param {(projectId: string) => State} read
 */
export function browserUpdates(read) {
  /** @type {WeakMap<Electron.WebContents, { frame: Electron.WebFrameMain, partial: boolean, state: State }>} */
  const watching = new WeakMap();
  return {
    /** @param {string} projectId @param {Electron.WebContents} page @param {unknown} mode */
    watch(projectId, page, mode) {
      watching.delete(page);
      if (mode !== 'changes' && mode !== 'full') return;
      const state = read(projectId);
      page.send('desktop:browser', state);
      watching.set(page, { frame: page.mainFrame, partial: mode === 'changes', state });
    },
    /** @param {string} projectId @param {Electron.WebContents[]} pages */
    tell(projectId, pages) {
      let next;
      for (const page of pages) {
        const view = watching.get(page);
        if (!view || view.frame !== page.mainFrame || view.state.projectId !== projectId) continue;
        next ??= read(projectId);
        const message = view.partial ? changes(view.state, next) : next;
        if (!message) continue;
        try {
          page.send('desktop:browser', message);
          view.state = next;
        } catch { /* A closed page cannot block other editors of the project. */ }
      }
    },
  };
}
