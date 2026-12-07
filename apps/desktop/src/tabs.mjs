// @ts-check
/**
 * The window's tabs: one per project the person has open. Only what the tabs are, in order, which is in front and what
 * each says (its project's title, an agent working in it, an export, a question waiting); main.mjs gives each a page.
 * Reads no Electron module, so `node --test` can use it.
 *
 * Rules: a project is in one tab at most; a tab is always a project's (a project is picked first, in the projects
 * window, and its tab opens); with none open, the window shows the projects; a tab closed can be opened again, last
 * closed first. A project gone (deleted, its folder gone) takes its tabs with it at once, all of them together, and
 * none of them can be opened again (`closeProjects`). A project is gone when Studio says so (`projectGone`).
 */
import { randomUUID } from 'node:crypto';

/**
 * Whether the project `projectId` is gone, by every project Studio knows (`/api/projects?all=1`, those taken off the
 * projects list too): not there (deleted), or its folder missing. A file of it gone is not the project gone: an agent at
 * work in it may be writing that file again (a tool that deletes it, then adds it whole), and closing its tab would
 * stop that agent for good.
 * @param {Array<{ id: string, missing?: boolean }>} projects @param {string} projectId
 */
export function projectGone(projects, projectId) {
  const found = projects.find((p) => p.id === projectId);
  return !found || Boolean(found.missing);
}

/**
 * @typedef {{ id: string, projectId: string, title: string, working: boolean, asking: boolean,
 *   exporting: number | null, exportStage?: string, generating?: boolean, shown: number }} Tab
 * @typedef {{ tabs: Array<{ projectId: string, title?: string }>, active: number }} SavedTabs
 */

const REOPEN_KEPT = 20;

/**
 * @param {{ saved?: SavedTabs | null, now?: () => number, newId?: () => string }} [opts]
 */
export function createTabs({ saved = null, now = Date.now, newId = randomUUID } = {}) {
  /** @type {Tab[]} */
  let tabs = [];
  /** @type {string | null} */
  let active = null;
  /** @type {Array<{ projectId: string, title: string, at: number }>} */
  const closed = [];

  const make = (/** @type {string} */ projectId, title = '') => ({ id: newId(), projectId, title, working: false, asking: false, exporting: null, shown: now() });
  const indexOf = (/** @type {string} */ id) => tabs.findIndex((t) => t.id === id);

  /* the tabs as last left; a project in two of them (an older save) once */
  if (saved && Array.isArray(saved.tabs)) {
    const seen = new Set();
    for (const t of saved.tabs) {
      const projectId = typeof t?.projectId === 'string' && t.projectId ? t.projectId : null;
      if (!projectId || seen.has(projectId)) continue;
      seen.add(projectId);
      tabs.push(make(projectId, typeof t?.title === 'string' ? t.title : ''));
    }
    active = saved.active === -1 ? null : tabs[Math.min(Math.max(0, Number(saved.active) || 0), tabs.length - 1)]?.id ?? null;
  }

  const api = {
    /** The tabs in order, as the pages draw them. */
    list: () => tabs.map((t) => ({ id: t.id, projectId: t.projectId, title: t.title, active: t.id === active, working: t.working,
      asking: t.asking, exporting: t.exporting, ...(t.exportStage ? { exportStage: t.exportStage } : {}) })),
    activeId: () => active,
    /** @param {string} id */
    get: (id) => tabs.find((t) => t.id === id) ?? null,
    /** @param {string} projectId */
    byProject: (projectId) => tabs.find((t) => t.projectId === projectId) ?? null,
    /**
     * A project's tab, right of the one in front (the one it is in, if it is open already). → the tab
     * @param {{ projectId: string, title?: string }} opts
     */
    open({ projectId, title = '' }) {
      const there = api.byProject(projectId);
      if (there) { api.activate(there.id); return there; }
      const tab = make(projectId, title);
      const at = active ? indexOf(active) + 1 : tabs.length;
      tabs.splice(at, 0, tab);
      api.activate(tab.id);
      return tab;
    },
    /** @param {string | null} id */
    activate(id) {
      if (id === null) { active = null; return true; }
      const tab = api.get(id);
      if (!tab) return false;
      active = id;
      tab.shown = now();
      return true;
    },
    /**
     * Close a tab: the one to its right comes to the front (else its left). → the tab in front now (null: none left)
     * @param {string} id
     */
    close(id) {
      const i = indexOf(id);
      if (i < 0) return api.get(active ?? '');
      const [gone] = tabs.splice(i, 1);
      closed.push({ projectId: gone.projectId, title: gone.title, at: i });
      if (closed.length > REOPEN_KEPT) closed.shift();
      if (!tabs.length) active = null;
      else if (active === id) api.activate(tabs[Math.min(i, tabs.length - 1)].id);
      return api.get(active ?? '');
    },
    /**
     * Projects gone: their tabs close together, without being kept to open again (nor any closed before), and the
     * front goes to the nearest tab that stays (right, else left); `toProjects` (deleted from the projects page): to
     * none, so the projects stay in front (#570). → { closed: the tabs closed, front: the tab in front now (null: none) }
     * @param {Iterable<string>} projectIds @param {{ toProjects?: boolean }} [opts]
     */
    closeProjects(projectIds, { toProjects = false } = {}) {
      const gone = new Set(projectIds);
      for (let i = closed.length - 1; i >= 0; i--) if (gone.has(closed[i].projectId)) closed.splice(i, 1);
      const order = tabs.map((t) => t.id);
      const leaving = new Set(tabs.filter((t) => gone.has(t.projectId)).map((t) => t.id));
      if (!leaving.size) return { closed: [], front: api.get(active ?? '') };
      tabs = tabs.filter((t) => !leaving.has(t.id));
      if (!tabs.length || toProjects && active && leaving.has(active)) active = null;
      else if (active && leaving.has(active)) {
        const at = order.indexOf(active);
        const next = order.slice(at + 1).find((id) => !leaving.has(id)) ?? order.slice(0, at).reverse().find((id) => !leaving.has(id));
        active = null;
        if (next) api.activate(next);
      }
      return { closed: [...leaving], front: api.get(active ?? '') };
    },
    /** The tab closed last, open again where it was (its project in front if it is open already). → the tab, or null */
    reopen() {
      while (closed.length) {
        const last = closed.pop();
        if (!last) break;
        const there = api.byProject(last.projectId);
        if (there) { api.activate(there.id); return there; }
        const tab = make(last.projectId, last.title);
        tabs.splice(Math.min(last.at, tabs.length), 0, tab);
        api.activate(tab.id);
        return tab;
      }
      return null;
    },
    /** @param {string} id @param {number} index */
    move(id, index) {
      const i = indexOf(id);
      if (i < 0) return false;
      const [tab] = tabs.splice(i, 1);
      tabs.splice(Math.max(0, Math.min(index, tabs.length)), 0, tab);
      return true;
    },
    /**
     * What a tab's page says it shows now: its project's title, an export's progress.
     * @param {string} id @param {{ title?: string, exporting?: number | null, exportStage?: string | null, generating?: boolean }} state → whether there was such a tab
     */
    report(id, { title, exporting, exportStage, generating }) {
      const tab = api.get(id);
      if (!tab) return false;
      if (typeof title === 'string') tab.title = title;
      if (exporting !== undefined) tab.exporting = typeof exporting === 'number' ? Math.max(0, Math.min(1, exporting)) : null;
      if (tab.exporting == null || exportStage === null) delete tab.exportStage;
      else if (exportStage !== undefined) tab.exportStage = exportStage;
      if (generating !== undefined) tab.generating = generating;
      return true;
    },
    /**
     * The projects an agent is working in, and those where one waits for an answer. → whether a tab changed
     * @param {Iterable<string>} working @param {Iterable<string>} [asking]
     */
    setAgents(working, asking = []) {
      const w = new Set(working); const a = new Set(asking);
      let changed = false;
      for (const t of tabs) {
        const nw = w.has(t.projectId); const na = a.has(t.projectId);
        if (nw !== t.working || na !== t.asking) { t.working = nw; t.asking = na; changed = true; }
      }
      return changed;
    },
    /**
     * Tabs behind for `ms` or more whose pages may be let go (they come back when shown): none with an agent working
     * or an export or generation running, nor the `keep` shown most lately behind the one in front (going back to one
     * of them is never a page loaded again).
     * @param {number} ms @param {number} [keep]
     */
    idle(ms, keep = 0) {
      const t0 = now();
      const kept = new Set(tabs.filter((t) => t.id !== active).sort((a, b) => b.shown - a.shown).slice(0, Math.max(0, keep)).map((t) => t.id));
      return tabs.filter((t) => t.id !== active && !kept.has(t.id) && t0 - t.shown >= ms && !t.working && !t.generating && t.exporting == null).map((t) => t.id);
    },
    /** As kept for next time. @returns {SavedTabs} */
    saved: () => ({ tabs: tabs.map((t) => ({ projectId: t.projectId, title: t.title })), active: tabs.length ? indexOf(active ?? '') : 0 }),
  };
  return api;
}
