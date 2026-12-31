// @ts-check
/**
 * `openfilm film export` and `openfilm film history`: Studio's own Export and Version history, asked for by an agent or
 * a script. Nothing is worked out here: an export is asked as its page asks it (server/exports.mjs says what one may ask
 * and refuses what it may not), waited for, and its files said; a version is kept, listed and put back by the kernel's
 * history, which keeps what was there first.
 */
import { realpathSync } from 'node:fs';
import { dirname, join, resolve, sep } from 'node:path';
import { outerProject } from 'openfilm/kernel/project-folder';

/** @typedef {{ project: string | null, say: (line: string) => void, signal?: AbortSignal }} Context `signal`: aborted, the export stops */
/** @typedef {{ ok: boolean, lines: string[], data?: unknown, usage?: boolean, pictures?: string[] }} Answer */
/** @typedef {{ origin: string, key: string }} Running */

/** The most files said one by one. */
const SAID_FILES = 40;
/** How often a running export is asked how far it is. */
const ASK_MS = 400;

/** An answer of Studio's, or why there is none. @param {any} body @returns {any} */
const answered = (body) => {
  if (body?.error) throw new Error(body.error);
  return body;
};

/** @param {Running} run @param {string} path @param {RequestInit} [init] */
async function ask(run, path, init = {}) {
  const res = await fetch(`${run.origin}${path}`, { ...init, headers: { 'x-studio-key': run.key } }).catch(() => { throw new Error('Studio stopped before it was done; ask for it again'); });
  const body = await res.json().catch(() => null);
  if (!res.ok) throw new Error(body?.error ?? `Studio answered ${res.status}`);
  return body;
}

/**
 * The project's address in the Studio running (started when none is), without turning any window to it.
 * @param {string} root @param {(line: string) => void} say
 */
async function projectOf(root, say) {
  const { ensureStudio, post } = await import('openfilm/plugin-command');
  const run = await ensureStudio(say);
  const { project } = answered(await post(run, '/api/projects', { path: realpathSync(resolve(root)), create: false }));
  return { run, post, id: encodeURIComponent(project.id) };
}

/** What only an export of these kinds takes as true or false, said as a word by a command. */
const SAID = { true: true, false: false };

/**
 * Export the film as Studio's Export does.
 * @param {Record<string, any>} input `kind`, `format` and the rest of the ask, and `folder`
 * @param {Context} context @returns {Promise<Answer>}
 */
export async function exportFilm({ folder, ...ask_ }, { project, say, signal }) {
  if (!project) return { ok: false, usage: true, lines: ['film export: not in a project; `openfilm open` makes one'] };
  const job = { ...ask_ };
  if (job.encoderMode !== undefined && job.kind !== 'video') return { ok: false, usage: true, lines: ['--encoder-mode applies to video exports only.'] };
  if (job.encoderMode === 'apple-only' && (!['h264', 'hevc'].includes(job.codec ?? 'h264') || job.hdr || job.maxrate != null || job.cover)) {
    return { ok: false, usage: true, lines: ['apple-only requires SDR H.264 or HEVC on Apple silicon. Use quality or average --bitrate without --maxrate, a file size limit or a cover frame.'] };
  }
  if (job.kind === 'video' && typeof job.audio === 'string') job.audio = SAID[/** @type {'true'} */ (job.audio)] ?? job.audio;
  if (job.kind === 'poster' && Array.isArray(job.at)) [job.at] = job.at;
  /** @type {(() => void) | undefined} */
  let stop;
  try {
    const { run, post, id } = await projectOf(project, say);
    const at = `/api/plugins/film/projects/${id}/exports`;
    const { exports: [asked] } = answered(await post(run, at, { jobs: [job], ...(folder ? { folder: folder.startsWith('~') ? folder : resolve(folder) } : {}) }));
    /* the command stopped, or whoever asked for it: so is its export, which would go on in Studio with no one waiting for it */
    const drop = () => ask(run, `${at}/${asked.id}`, { method: 'DELETE' }).catch(() => {});
    stop = () => { void drop().then(() => process.exit(130)); };
    process.once('SIGINT', stop);
    process.once('SIGTERM', stop);
    let said = -1;
    let encoding = '';
    for (;;) {
      if (signal?.aborted) { await drop(); return { ok: false, lines: ['film export: stopped'] }; }
      const now = (await ask(run, `${at}?view=queue`)).exports.find((/** @type {any} */ e) => e.id === asked.id);
      if (!now) return { ok: false, lines: ['film export: Studio stopped before it was done; ask for it again'] };
      if (now.status === 'done') return finished(now);
      if (now.status === 'failed') return { ok: false, lines: [`film export: ${now.error ?? 'it failed'}`, ...encodingLines(now)] };
      if (now.status === 'cancelled') return { ok: false, lines: ['film export: the person stopped it in Studio'] };
      const report = encodingLines(now).join('\n');
      if (report && report !== encoding) { say(report); encoding = report; }
      const tenth = Math.floor((now.progress ?? 0) * 10);
      if (now.status === 'running' && tenth > said) {
        said = tenth;
        say(`  ${Math.round((now.progress ?? 0) * 100)} %${now.phase ? ` · ${now.phase}` : ''}`);
      }
      await new Promise((done) => setTimeout(done, ASK_MS));
    }
  } catch (e) {
    return { ok: false, lines: [`film export: ${e instanceof Error ? e.message : String(e)}`] };
  } finally {
    if (stop) { process.off('SIGINT', stop); process.off('SIGTERM', stop); }
  }
}

/** Where a draft went, as its app opens only those in its own folder. @param {any} job @returns {string[]} */
function draftSaid(job) {
  const app = job.ask?.format === 'capcut' ? 'CapCut' : 'Jianying';
  if (job.draftsRefused) return [`! ${app}'s own drafts folder could not be written (${job.draftsRefused}): move the draft there.`];
  if (job.inDrafts === undefined) return [];
  return [job.inDrafts ? `  among ${app}'s own drafts: it opens from the app's home screen` : `! ${app} was not found on this computer: where it is, put the draft's folder in the app's own drafts folder to open it.`];
}

// Show only values reported by the job, including any change after a retry.
/** @param {any} job */
function encodingLines(job) {
  return [
    ...(job.encoder ? [`  Encoder: ${job.encoder}`] : []),
    ...(job.composition ? [`  Composition: ${job.composition}`] : []),
    ...(job.encoderReason ? [`  Encoder reason: ${job.encoderReason}`] : []),
  ];
}

/** @param {any} job @returns {Answer} */
export function finished(job) {
  const pictures = job.kind === 'poster' || job.kind === 'stills' ? job.outputs.filter((/** @type {string} */ f) => /\.(png|jpe?g)$/i.test(f)).slice(0, 8) : [];
  /* an editing project is a folder of its own: its media said once, not file by file; a note or a script beside it, each */
  const media = job.kind === 'nle' ? join(dirname(job.outputs[0]), 'media') : null;
  const isMedia = (/** @type {string} */ f) => media !== null && f.startsWith(media + sep);
  const files = [...job.outputs.filter((/** @type {string} */ f) => !isMedia(f)).map((/** @type {string} */ f) => `→ ${f}`),
    ...(job.outputs.some(isMedia) ? [`  its media: ${media}${sep}`] : [])];
  return {
    ok: true,
    lines: [...files.slice(0, SAID_FILES), ...(files.length > SAID_FILES ? [`  and ${files.length - SAID_FILES} more beside it`] : []), ...draftSaid(job), ...encodingLines(job)],
    data: { files: job.outputs, ...(job.encoder && { encoder: job.encoder }),
      ...(job.composition && { composition: job.composition }), ...(job.encoderReason && { encoderReason: job.encoderReason }) },
    ...(pictures.length ? { pictures } : {}),
  };
}

/** A version as a line: its id, when, its name. @param {any} v */
const line = (v) => `${v.commit.slice(0, 10)}  ${new Date(v.at).toLocaleString('sv-SE').slice(0, 16)}  ${v.name || `(${v.kind})`}`;

/**
 * The project's versions: listed, one kept now, or one put back.
 * @param {{ do?: 'list' | 'save' | 'restore', version?: string, files?: string[] }} input
 * @param {Context} context @returns {Promise<Answer>}
 */
export async function history({ do: what = 'list', version, files }, { project, say }) {
  if (!project) return { ok: false, usage: true, lines: ['film history: not in a project; `openfilm open` makes one'] };
  if (what === 'restore' && !version) return { ok: false, usage: true, lines: ['film history restore: which version? `openfilm film history` lists them'] };
  try {
    /* a version is the whole project's, asked for in one of its timelines too */
    const { run, post, id } = await projectOf(outerProject(project), say);
    const at = `/api/projects/${id}/history`;
    if (what === 'save') {
      const { commit, unkept = [] } = answered(await post(run, `${at}/save`, { message: version ?? '' }));
      return { ok: true, lines: [`Kept as version ${commit.slice(0, 10)}.`, ...unkept.map((/** @type {string} */ f) => `! not in it: ${f}`)], data: { commit } };
    }
    const { versions } = await ask(run, `${at}?limit=100`);
    if (what === 'list') return { ok: true, lines: versions.length ? versions.map(line) : ['No versions kept yet.'], data: versions };
    const found = versions.filter((/** @type {any} */ v) => v.commit.startsWith(String(version)));
    if (found.length !== 1) return { ok: false, usage: true, lines: [`film history restore: ${found.length ? 'more than one version starts' : 'no version starts'} with ${version}`] };
    const { commit } = found[0];
    const done = answered(await (files?.length ? post(run, `${at}/files`, { commit, paths: files }) : post(run, `${at}/checkout`, { commit })));
    return {
      ok: true,
      lines: [`Put back ${files?.length ? `${files.join(', ')} ` : ''}as version ${commit.slice(0, 10)} has ${files?.length ? 'them' : 'it'}.`,
        ...(done.before ? [`What was there is version ${done.before.slice(0, 10)}.`] : []),
        ...(done.missing ?? []).map((/** @type {any} */ f) => `! gone from this computer: ${f.path ?? f}`),
        ...(done.failed ?? []).map((/** @type {any} */ f) => `! could not be written: ${f.path ?? f}`)],
      data: { commit, before: done.before },
    };
  } catch (e) {
    return { ok: false, lines: [`film history: ${e instanceof Error ? e.message : String(e)}`] };
  }
}
