// @ts-check
/**
 * The window's tabs: one per project the person has open. Only what the tabs are, in order, which is in front and what
 * each says (its project's title, an agent working in it, an export, a question waiting); main.mjs gives each a page.
 * Reads no Electron module, so `node --test` can use it.
 *
 * Rules: a project is in one tab at most; a tab is always a project's (a project is picked first, in the projects
 * window, and its tab opens); with none open, the window shows the projects; a tab closed can be opened again, last
 * closed first. A project gone (deleted, its folder gone) takes its tabs with it at once, all of them together, and
 * none of them can be opened again (`closeProjects`); the one in front among them, the window shows the projects, not
 * another project. A project is gone when Studio says so (`projectGone`).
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
 *   exporting: number | null, exportStage?: string, generating?: boolean, shown: number,
 *   presented: boolean, wasOffSidebar?: boolean, reopenedFrom?: { projectId: string, title: string, at: number } }} Tab
 * @typedef {{ tabs: Array<{ projectId: string, title?: string }>, active: number, offSidebar?: string[] }} SavedTabs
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
  /* A project removed from the sidebar stays in Projects. Keep this choice independently of the
     short history of tabs that can be reopened, including projects with no tab at all. */
  const offSidebar = new Set(saved?.offSidebar ?? []);

  const make = (
    /** @type {string} */ projectId,
    title = '',
    /** @type {{ presented?: boolean, wasOffSidebar?: boolean, reopenedFrom?: { projectId: string, title: string, at: number } }} */ extra = {},
  ) => ({ id: newId(), projectId, title, working: false, asking: false, exporting: null, shown: now(), presented: false, ...extra });
  const indexOf = (/** @type {string} */ id) => tabs.findIndex((t) => t.id === id);

  /* the tabs as last left; a project in two of them (an older save) once */
  if (saved && Array.isArray(saved.tabs)) {
    const seen = new Set();
    for (const t of saved.tabs) {
      const projectId = typeof t?.projectId === 'string' && t.projectId ? t.projectId : null;
      if (!projectId || seen.has(projectId)) continue;
      seen.add(projectId);
      offSidebar.delete(projectId);
      tabs.push(make(projectId, typeof t?.title === 'string' ? t.title : '', { presented: true }));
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
    offSidebar: () => [...offSidebar],
    /** @param {string} projectId A project without a tab can also be removed from the sidebar. */
    hideFromSidebar(projectId) {
      if (!api.byProject(projectId)) offSidebar.add(projectId);
    },
    /**
     * A project's tab, right of the one in front (the one it is in, if it is open already). → the tab
     * @param {{ projectId: string, title?: string }} opts
     */
    open({ projectId, title = '' }) {
      const there = api.byProject(projectId);
      if (there) { api.activate(there.id); return there; }
      const wasOffSidebar = offSidebar.has(projectId);
      const tab = make(projectId, title, { wasOffSidebar });
      const at = active ? indexOf(active) + 1 : tabs.length;
      tabs.splice(at, 0, tab);
      api.activate(tab.id);
      return tab;
    },
    /** @param {string} id Mark a tab whose page was shown at least once. */
    markPresented(id) {
      const tab = api.get(id);
      if (!tab) return false;
      tab.presented = true;
      delete tab.wasOffSidebar;
      delete tab.reopenedFrom;
      return true;
    },
    /**
     * Drop an idle tab whose initial open never succeeded, restoring prior sidebar and reopen state.
     * @param {string} id
     */
    abandon(id) {
      const i = indexOf(id);
      if (i < 0) return false;
      const tab = tabs[i];
      if (tab.presented || tab.working || tab.asking || tab.generating || tab.exporting != null) return false;
      tabs.splice(i, 1);
      if (tab.wasOffSidebar) offSidebar.add(tab.projectId);
      if (tab.reopenedFrom) {
        closed.push(tab.reopenedFrom);
        if (closed.length > REOPEN_KEPT) closed.shift();
      }
      if (active === id) active = null;
      return true;
    },
    /** @param {string | null} id */
    activate(id) {
      if (id === null) { active = null; return true; }
      const tab = api.get(id);
      if (!tab) return false;
      offSidebar.delete(tab.projectId);
      active = id;
      tab.shown = now();
      return true;
    },
    /**
     * Close a tab: the one to its right comes to the front (else its left). → the tab in front now (null: none left)
     * @param {string} id
     * @param {{ keepOnSidebar?: boolean }} [options] At startup the app parks the previous tabs in the
     * reopen history without removing their projects from the sidebar.
     */
    close(id, { keepOnSidebar = false } = {}) {
      const i = indexOf(id);
      if (i < 0) return api.get(active ?? '');
      const [gone] = tabs.splice(i, 1);
      if (!keepOnSidebar) offSidebar.add(gone.projectId);
      closed.push({ projectId: gone.projectId, title: gone.title, at: i });
      if (closed.length > REOPEN_KEPT) closed.shift();
      if (!tabs.length) active = null;
      else if (active === id) api.activate(tabs[Math.min(i, tabs.length - 1)].id);
      return api.get(active ?? '');
    },
    /**
     * Projects gone: their tabs close together, without being kept to open again (nor any closed before). The one in
     * front among them, none is in front after (the window shows the projects): the person was at that project, most
     * often deleting it from its projects page, and another project's page, its chat, brought forward in its place was
     * none of their doing (River, 2026-12-06: after a delete the window jumped to a chat, which felt strange). Not a tab closed by the
     * person (`close`), whose neighbour comes forward. → { closed: the tabs closed, front: the tab in front now (null:
     * none) }
     * @param {Iterable<string>} projectIds
     */
    closeProjects(projectIds) {
      const gone = new Set(projectIds);
      for (const projectId of gone) offSidebar.delete(projectId);
      for (let i = closed.length - 1; i >= 0; i--) if (gone.has(closed[i].projectId)) closed.splice(i, 1);
      const leaving = new Set(tabs.filter((t) => gone.has(t.projectId)).map((t) => t.id));
      if (!leaving.size) return { closed: [], front: api.get(active ?? '') };
      tabs = tabs.filter((t) => !leaving.has(t.id));
      if (active && leaving.has(active)) active = null;
      return { closed: [...leaving], front: api.get(active ?? '') };
    },
    /**
     * A sidebar can still have a tab for a folder removed while its page was asleep. Confirm with Studio
     * again before retiring the same idle tab. A failed listing, a busy tab or a reopened project must stay.
     * @param {Set<string>} requested
     * @param {Parameters<typeof projectGone>[0]} projects all registrations, including unlisted projects
     * @param {() => Promise<Parameters<typeof projectGone>[0]>} recheck
     * @param {(tab: Tab) => boolean} inUse
     */
    async forgetGoneSidebarTabs(requested, projects, recheck, inUse) {
      const missing = (/** @type {Tab} */ tab, /** @type {typeof projects} */ all) =>
        tab.id !== active && !tab.working && !tab.asking && !tab.generating && tab.exporting == null && projectGone(all, tab.projectId) && !inUse(tab);
      const candidates = tabs.filter(tab => requested.has(tab.projectId) && missing(tab, projects));
      if (!candidates.length) return false;
      const confirmed = await recheck();
      const gone = candidates.filter(tab => api.get(tab.id) === tab && missing(tab, confirmed)).map(tab => tab.projectId);
      return gone.length > 0 && api.closeProjects(gone).closed.length > 0;
    },
    /** The tab closed last, open again where it was (its project in front if it is open already). → the tab, or null */
    reopen() {
      while (closed.length) {
        const last = closed.pop();
        if (!last) break;
        const there = api.byProject(last.projectId);
        if (there) { api.activate(there.id); return there; }
        const wasOffSidebar = offSidebar.has(last.projectId);
        const tab = make(last.projectId, last.title, { wasOffSidebar, reopenedFrom: last });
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
    saved: () => ({
      tabs: tabs.map((t) => ({ projectId: t.projectId, title: t.title })),
      active: tabs.length ? indexOf(active ?? '') : 0,
      ...(offSidebar.size ? { offSidebar: [...offSidebar] } : {}),
    }),
  };
  return api;
}
