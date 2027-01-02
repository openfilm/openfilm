// @ts-check
/**
 * The plan's server code, run in the plugin host as every plugin's is (studio/server/plugin-servers.mjs), answered
 * under `/api/plugins/plan/` while the plugin is on, each request naming its project (`?project=<id or folder>`,
 * or in the body; lib/plan-client.ts calls them):
 *
 *   GET  /doc            the file and how the board is looked at: `{ ok, file, view }` (`file` null when none yet)
 *   POST /apply          steps on the plan, all or none (`applyToFile`), the file written, the open pages told
 *   POST /view           how the board is looked at, kept out of `rev` (`.openfilm/plan-view.json`)
 *   GET  /projects       every project's progress, for the switcher's all-projects list (never a plain folder's)
 *   POST /plan           a plan made or laid over the file, and shown
 *   POST /plan/delete    a plan taken out (the tasks with it)
 *   POST /plan/rename    a plan renamed
 *   POST /show           which plan the board shows (`file.current`), through the `show` step
 *
 * Every route that changes the file reads, changes and writes inside the kernel's cross-process lock
 * (`mutateFile`, or `applyToFile` for steps), so the page, an `openfilm` beside Studio and the runner cannot take
 * each other's writes away.
 *
 * Beside them, what the kernel asks of it: `history.merge`, how `.openfilm/plan.json` merges three ways when an
 * agent's turn is undone (apply.mjs `mergeFile`, by tasks and plans by their id), and `notes`, the one line for an
 * agent working in goal mode (`Plan 12/37 done, 2 in hand, 1 stuck; next t-…`), told once per revision.
 */
import { existsSync } from 'node:fs';
import { resolve } from 'node:path';
import { HttpError, listProjects, projectById, readJson } from 'openfilm/plugin-server';
import { emptyFile, mutateFile, normalizePlan, planOf, readFile, readFileNow, readView, writeView } from './plan-core.mjs';
import { applyToFile, mergeFile } from './apply.mjs';
import { readyOf } from './ready.mjs';

/** The kernel's questions, answered here while the plugin is on (plugin-hooks.mjs reads the shapes). */
/** @type {import('openfilm/plugin-server').HistoryHooks} */
export const history = {
  merge: { '.openfilm/plan.json': (base, now, found) => mergeFile(base, now, found) },
};

/* ── the notes hook: one line for the agent working in goal mode ─────────── */

/** the note handed out, by its id (dropped when told, and when stale) */
const given = new Map();
/** the revision each agent of each project was last told, with when (stale ones dropped, like the notes are) */
const told = new Map();
/** how long a note an agent has not been told waits around */
const NOTE_MS = 60 * 60 * 1000;

/**
 * The line for the agent `agent` working on the project at `root`: its plan's progress and next tasks, when the
 * chat agent works in goal mode (`file.mode`) and the revision changed since it was last told. Null otherwise.
 * Synchronous: the kernel asks without waiting (plugin-hooks.mjs noteFor).
 * @param {string} root @param {string} agent @returns {{ line: string, id: string } | null}
 */
export const notes = {
  for(root, agent) {
    let file;
    try { file = readFileNow(root); } catch { return null; }
    if (!file || file.mode !== 'goal') return null;
    const plan = planOf(file, undefined);
    if (!plan) return null;
    const ready = readyOf(plan);
    const id = `${file.rev}`;
    const key = `${root}\0${agent}`;
    if (told.get(key)?.id === id) return null;
    const next = ready.ready.slice(0, 2).join(', ');
    const line = `Plan ${ready.progress.done}/${ready.progress.total} done, ${ready.counts.doing} in hand, ${ready.counts.stuck} stuck${next ? `; next ${next}` : (ready.counts.review ? `; ${ready.counts.review} waiting for your review` : '')}.`;
    const now = Date.now();
    for (const [one, at] of given) if (now - at.at > NOTE_MS) given.delete(one);
    for (const [one, said] of told) if (now - said.at > NOTE_MS) told.delete(one);
    given.set(id, { root, agent, at: now });
    return { line, id };
  },
  /** The note `id` was passed on to its agent: what it says is known. Whether there was such a note. */
  said(id) {
    const note = given.get(id);
    if (!note) return false;
    given.delete(id);
    told.set(`${note.root}\0${note.agent}`, { id, at: Date.now() });
    return true;
  },
};

/* ── the workbench's routes ──────────────────────────────────────────────── */

/**
 * The plugin's routes. The project named by `?project=` (an id, or a folder) in the query, or `project` in the
 * body; the workbench always sends the id of the project open.
 * @param {import('openfilm/plugin-server').PluginStudio} studio @returns {Record<string, import('openfilm/plugin-server').PluginHandler>}
 */
export default (studio) => {
  /** the project's folder, from the id the request names (or the folder itself) */
  const rootOf = async (/** @type {unknown} */ named) => {
    if (typeof named !== 'string' || !named.trim()) throw new HttpError(400, 'no project named');
    const said = named.trim();
    if (said.includes('/') || said.includes('\\') || existsSync(said)) {
      const at = resolve(said);
      if (!existsSync(at)) throw new HttpError(404, 'no such folder');
      return at;
    }
    const found = await projectById(said).catch(() => null);
    if (!found) throw new HttpError(404, 'no such project');
    return resolve(found.path);
  };
  /** the project of a request: `?project=` in the query, else `project` in the body */
  const asked = (/** @type {URL} */ url, /** @type {Record<string, unknown> | undefined} */ body) =>
    url.searchParams.get('project') ?? (typeof body?.project === 'string' ? body.project : undefined);
  /** the open pages told: what changed on the board is on their screen at once */
  const toldPages = (/** @type {string} */ root, /** @type {{ rev?: number }} */ file) => {
    studio.emit(root, { plan: { changed: true, rev: typeof file.rev === 'number' ? file.rev : 0 } });
  };
  /** a plan mutation on the file (the rev turned here — `apply` turns its own in `applyOps`) */
  const turned = (/** @type {{ rev?: number }} */ file) => ({ ...file, rev: (typeof file.rev === 'number' ? file.rev : 0) + 1 });

  return {
    'GET /doc': async (/** @type {{ url: URL }} */ { url }) => {
      const root = await rootOf(asked(url, undefined));
      return { ok: true, file: await readFile(root), view: await readView(root) };
    },

    'POST /apply': async (/** @type {{ req: import('openfilm/plugin-server').Req, url: URL }} */ { req, url }) => {
      const body = /** @type {{ project?: unknown, ops?: unknown, base?: unknown, by?: unknown, plan?: unknown }} */ (await readJson(req, 4 << 20));
      const root = await rootOf(asked(url, body));
      if (!Array.isArray(body.ops) || !body.ops.length) return { ok: false, reasons: ['ops: a list of steps, all or none'] };
      const result = await applyToFile(root, body.ops, {
        base: typeof body.base === 'string' || typeof body.base === 'number' ? body.base : undefined,
        by: typeof body.by === 'string' && body.by ? body.by : undefined,
        plan: typeof body.plan === 'string' ? body.plan : undefined,
      });
      if (result.ok && !result.noop) toldPages(root, result.file ?? {});
      return result;
    },

    'POST /view': async (/** @type {{ req: import('openfilm/plugin-server').Req, url: URL }} */ { req, url }) => {
      const body = /** @type {{ project?: unknown, view?: unknown }} */ (await readJson(req, 1 << 20));
      const root = await rootOf(asked(url, body));
      if (typeof body.view !== 'object' || body.view === null) throw new HttpError(400, 'view is how the board is looked at');
      await writeView(root, /** @type {Parameters<typeof writeView>[1]} */ (body.view));
      return { ok: true };
    },

    'GET /projects': async (/** @type {{ url: URL }} */ { url }) => {
      await rootOf(asked(url, undefined));
      const projects = (await listProjects()).filter((p) => !p.missing);
      const all = await Promise.all(projects.map(async (p) => {
        const file = await readFile(p.path).catch(() => null);
        return {
          id: p.id,
          name: p.name,
          openedAt: new Date(p.openedAt).toISOString(),
          plans: (file?.plans ?? []).map((plan) => {
            const ready = readyOf(plan);
            return { id: plan.id, title: plan.title, done: ready.progress.done, total: ready.progress.total, stuck: ready.counts.stuck, review: ready.counts.review, next: ready.next };
          }),
        };
      }));
      return { ok: true, projects: all };
    },

    'POST /plan': async (/** @type {{ req: import('openfilm/plugin-server').Req, url: URL }} */ { req, url }) => {
      const body = /** @type {{ project?: unknown, plan?: unknown }} */ (await readJson(req, 8 << 20));
      const root = await rootOf(asked(url, body));
      /** what the body names as the plan to lay down; a body that names no plan is a bad ask, not a server fault */
      let given;
      try { given = normalizePlan(body.plan); }
      catch (/** @type {Error} */ e) { throw new HttpError(400, e.message); }
      const file = await mutateFile(root, (current) => {
        const next = current ?? emptyFile();
        if (next.plans.some((p) => p.id === given.id)) throw new HttpError(409, `there is a plan ${given.id} here already`);
        next.plans.push(given);
        next.current = given.id;
        return turned(next);
      });
      toldPages(root, file ?? {});
      return { ok: true, file };
    },

    'POST /plan/delete': async (/** @type {{ req: import('openfilm/plugin-server').Req, url: URL }} */ { req, url }) => {
      const body = /** @type {{ project?: unknown, id?: unknown }} */ (await readJson(req, 1 << 20));
      const root = await rootOf(asked(url, body));
      const file = await mutateFile(root, (current) => {
        if (!current || typeof body.id !== 'string' || !current.plans.some((p) => p.id === body.id)) throw new HttpError(404, 'no such plan');
        current.plans = current.plans.filter((p) => p.id !== body.id);
        current.current = current.plans[0]?.id ?? '';
        return turned(current);
      });
      toldPages(root, file ?? {});
      return { ok: true, file };
    },

    'POST /plan/rename': async (/** @type {{ req: import('openfilm/plugin-server').Req, url: URL }} */ { req, url }) => {
      const body = /** @type {{ project?: unknown, id?: unknown, title?: unknown }} */ (await readJson(req, 1 << 20));
      const root = await rootOf(asked(url, body));
      const title = typeof body.title === 'string' ? body.title.trim().slice(0, 120) : '';
      const file = await mutateFile(root, (current) => {
        const plan = current && typeof body.id === 'string' ? current.plans.find((p) => p.id === body.id) : undefined;
        if (!current || !plan) throw new HttpError(404, 'no such plan');
        if (!title) throw new HttpError(400, 'a plan needs a name');
        plan.title = title;
        return turned(current);
      });
      toldPages(root, file ?? {});
      return { ok: true, file };
    },

    'POST /show': async (/** @type {{ req: import('openfilm/plugin-server').Req, url: URL }} */ { req, url }) => {
      const body = /** @type {{ project?: unknown, id?: unknown }} */ (await readJson(req, 1 << 20));
      const root = await rootOf(asked(url, body));
      const file = await readFile(root);
      if (!file) throw new HttpError(404, 'no plan here yet');
      const result = await applyToFile(root, [{ op: 'show', plan: body.id }], {});
      if (!result.ok) return result;
      if (!result.noop) toldPages(root, result.file ?? {});
      return { ok: true, file: result.file };
    },
  };
};
