// A plugin someone made with server code (its server.mjs), through Studio and its plugin host (internal/plugin-spec.md
// §17.6): its routes under /api/plugins/<uid>/… for the project each request names (or none, the person's own), a
// project Studio never listed by its folder, a file's ranges both ways with nothing of Studio's origin let through;
// Studio's helpers by its own token, what may spend only for one that says it may, nothing outside its project; what
// it tells its pages; the kernel's hooks; what it writes told to Studio as Studio's own writes are; not let run, 403;
// turned off, 404.
import { test, after } from 'node:test';
import assert from 'node:assert/strict';
import { mkdirSync, mkdtempSync, realpathSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';

const scratch = realpathSync(mkdtempSync(join(tmpdir(), 'of-plugin-host-studio-')));
process.env.OPENFILM_HOME = join(scratch, 'home');
process.env.OPENFILM_SHARED_HOME = join(scratch, 'shared');
process.env.OPENFILM_LIBRARY = join(scratch, 'library');
process.env.OPENFILM_SKILLS = join(scratch, 'Skills');
process.env.OPENFILM_NO_UPDATE_CHECK = '1';
after(() => rmSync(scratch, { recursive: true, force: true }));

const SERVER = `import { mkdir } from 'node:fs/promises';
import { dirname } from 'node:path';
import { writeAtomic } from 'openfilm/plugin-server';
const tried = async (f) => { try { return { ok: await f() }; } catch (e) { return { status: e.status } } };
export default (studio) => ({
  'GET /mine': ({ req }) => ({ project: studio.projectOf(req) }),
  'GET /pid': () => ({ pid: process.pid }),
  'GET /projects/:project/where': async ({ req, params }) => ({ path: (await studio.project(params.project)).path, project: studio.projectOf(req) }),
  'GET /projects/:project/clip': ({ req, res }) => {
    const all = Buffer.from('0123456789');
    const m = /bytes=(\\d+)-(\\d+)/.exec(req.headers.range ?? '');
    if (!m) { res.writeHead(200, { 'content-type': 'video/mp4' }); return res.end(all); }
    res.writeHead(206, { 'content-type': 'video/mp4', 'content-range': \`bytes \${m[1]}-\${m[2]}/10\`, 'accept-ranges': 'bytes', 'set-cookie': 'studio=x' });
    res.end(all.subarray(Number(m[1]), Number(m[2]) + 1));
  },
  'PUT /projects/:project/notes/:name': async ({ req, params }) => {
    const { path } = await studio.project(params.project);
    let text = '';
    for await (const chunk of req) text += chunk;
    const file = studio.inside(path, \`notes/\${params.name}.txt\`);
    await mkdir(dirname(file), { recursive: true });
    await writeAtomic(file, text);
    studio.emit(path, { wrote: params.name });
    return { wrote: true };
  },
  'GET /try': async ({ req }) => {
    const root = studio.projectOf(req);
    return {
      prefs: await tried(async () => typeof (await studio.prefs()).proxies),
      folder: await tried(async () => typeof await studio.folderOf({ id: req.headers['x-openfilm-project'] })),
      translate: await tried(async () => (await studio.translator(root))({ lines: ['hello'], language: 'zh-CN' })),
      transcribe: await tried(async () => (await studio.transcriber())(root, 'voice.wav')),
      outside: await tried(() => studio.open(root + '/../elsewhere.txt')),
    };
  },
});
export const made = () => [{ path: 'notes/a.txt', make: 'text', at: 1 }];
export const history = { merge: { 'notes/*.txt': (base, ours, theirs) => ({ text: \`\${ours}+\${theirs}\`, clash: false }) } };
`;
/** @param {string} name @param {Record<string, unknown>} more */
const plugin = (name, more = {}) => {
  const folder = join(process.env.OPENFILM_SKILLS, name);
  mkdirSync(join(folder, 'skills', name), { recursive: true });
  writeFileSync(join(folder, 'plugin.json'), JSON.stringify({
    $schema: 'https://agent-plugins.org/schemas/1.0.0/plugin.schema.json', name, version: '1.0.0',
    extensions: { 'dev.openfilm': { title: { en: name }, summary: { en: `The ${name} plugin.` },
      permissions: { files: { patterns: ['notes/*.txt'], why: { en: 'Its notes.' } } }, hooks: { merge: ['notes/*.txt'], made: ['notes/*.txt'] }, ...more } },
  }));
  writeFileSync(join(folder, 'skills', name, 'SKILL.md'), `---\nname: ${name}\ndescription: The ${name} plugin.\n---\n`);
  writeFileSync(join(folder, 'package.json'), JSON.stringify({ name, browser: 'ui.js' }));
  writeFileSync(join(folder, 'ui.js'), 'export default class extends HTMLElement {}\n');
  writeFileSync(join(folder, 'server.mjs'), SERVER);
};
plugin('boards');
plugin('subs', { permissions: { files: { patterns: ['notes/*.txt'], why: { en: 'Its notes.' } }, spend: { why: { en: 'Translates subtitles with your service.' } } } });
plugin('waits');
/* one that says it is a library: only OpenFilm's own are, so its code runs in the host as any plugin's */
plugin('engine', { library: true });

const film = join(process.env.OPENFILM_LIBRARY, 'Film');
mkdirSync(film, { recursive: true });
writeFileSync(join(film, 'film.html'), '<!doctype html><html><head></head><body></body></html>\n');
writeFileSync(join(film, 'voice.wav'), 'RIFF');
/* a project Studio never opened: named by its folder, as a command run in it names it */
const elsewhere = join(scratch, 'Elsewhere');
mkdirSync(elsewhere, { recursive: true });
writeFileSync(join(elsewhere, 'film.html'), '<!doctype html><html><head></head><body></body></html>\n');

const { setPluginRuns, setPluginWrites, setSkillOn } = await import('../../../packages/openfilm/src/skills.mjs');
for (const uid of ['local/boards', 'local/subs', 'local/engine']) {
  setPluginRuns({ uid, source: 'mine' }, null, true);
  setPluginWrites({ uid, source: 'mine' }, null, true);
}
const { startStudio } = await import('../../../packages/openfilm/studio/server/server.mjs');
const { tellWrites } = await import('../../../packages/openfilm/studio/server/atomic.mjs');
const { madeByPrograms, programHistoryHooks } = await import('../../../packages/openfilm/studio/server/program-hooks.mjs');

test('a plugin\'s server code answers through Studio in the plugin host, as OpenFilm\'s own does', { skip: process.platform === 'win32', timeout: 90_000 }, async (t) => {
  const studio = await startStudio({ port: 0, openBrowser: () => {} });
  t.after(() => studio.close());
  const call = (/** @type {string} */ uid, /** @type {string} */ path, /** @type {RequestInit} */ init = {}) =>
    fetch(`${studio.origin}/api/plugins/${encodeURIComponent(uid)}/${path}`, { ...init, headers: { 'x-studio-key': studio.key, .../** @type {any} */ (init.headers) } });
  const { projects } = await (await fetch(`${studio.origin}/api/projects`, { headers: { 'x-studio-key': studio.key } })).json();
  const project = projects.find((/** @type {any} */ p) => p.path === film);

  /* what names no project: the person's own */
  assert.deepEqual(await (await call('local/boards', 'mine')).json(), { project: null });
  /* a route under projects/<id>/, or one naming it by its header: that project */
  assert.deepEqual(await (await call('local/boards', `projects/${project.id}/where`)).json(), { path: film, project: film });
  assert.deepEqual(await (await call('local/boards', 'mine', { headers: { 'x-openfilm-project': project.id } })).json(), { project: film });
  /* a project by its folder, one Studio never listed: named so, and still not listed */
  assert.deepEqual(await (await call('local/boards', `mine?project=${encodeURIComponent(elsewhere)}`)).json(), { project: elsewhere });
  const listed = await (await fetch(`${studio.origin}/api/projects`, { headers: { 'x-studio-key': studio.key } })).json();
  assert.ok(!listed.projects.some((/** @type {any} */ p) => p.path === elsewhere));
  /* an error as Studio's own: its status and words */
  const missing = await call('local/boards', 'projects/nothing-here/where');
  assert.equal(missing.status, 404);
  assert.match((await missing.json()).error, /no such project/);

  /* a part of a file, as a video asks: the range through, the answer's part back, nothing of Studio's origin set */
  const part = await call('local/boards', `projects/${project.id}/clip`, { headers: { range: 'bytes=2-4' } });
  assert.equal(part.status, 206);
  assert.equal(part.headers.get('content-range'), 'bytes 2-4/10');
  assert.equal(part.headers.get('set-cookie'), null);
  assert.equal(await part.text(), '234');

  /* what it writes is told to Studio before it is in place: the person's, or the agent's conversation the request came from */
  /** @type {{ path: string, text: string | null, session?: string }[]} */
  const told = [];
  /** @type {string[]} */
  const placed = [];
  tellWrites({ wants: (path) => path.startsWith(film), wrote: (path, bytes, o) => { told.push({ path, text: bytes ? bytes.toString() : null, ...(o.session ? { session: o.session } : {}) }); }, placed: (path) => { placed.push(path); } });
  t.after(() => tellWrites(null));
  assert.equal((await call('local/boards', `projects/${project.id}/notes/a`, { method: 'PUT', body: 'by hand' })).status, 200);
  assert.equal((await call('local/boards', `projects/${project.id}/notes/b`, { method: 'PUT', body: 'by an agent', headers: { 'x-openfilm-session': 'local:chat-1' } })).status, 200);
  assert.deepEqual(told, [
    { path: join(film, 'notes', 'a.txt'), text: 'by hand' },
    { path: join(film, 'notes', 'b.txt'), text: 'by an agent', session: 'local:chat-1' },
  ]);
  assert.deepEqual(placed, [join(film, 'notes', 'a.txt'), join(film, 'notes', 'b.txt')]);

  /* Studio's helpers by its token: what may spend, only for one that says it may; nothing outside its project */
  const tries = await (await call('local/boards', 'try', { headers: { 'x-openfilm-project': project.id } })).json();
  assert.deepEqual(tries, { prefs: { ok: 'object' }, folder: { ok: 'string' }, translate: { status: 403 }, transcribe: { status: 403 }, outside: { status: 400 } });
  /* one that says it may: let, and here nothing translates (no agent, no service) */
  const subs = await (await call('local/subs', 'try', { headers: { 'x-openfilm-project': project.id } })).json();
  assert.equal(subs.translate.status, 409);
  assert.equal(subs.transcribe.status, 409);
  /* none of it, nor the pages' events, without a plugin's token */
  assert.equal((await fetch(`${studio.origin}/api/plugin-studio/prefs`)).status, 403);
  assert.equal((await fetch(`${studio.origin}/api/plugin-studio/prefs`, { headers: { 'x-openfilm-token': '0'.repeat(48) } })).status, 403);
  assert.equal((await fetch(`${studio.origin}/api/plugin-events`, { method: 'POST', headers: { 'x-openfilm-token': '0'.repeat(48), 'content-type': 'application/json' }, body: '{}' })).status, 403);
  assert.equal((await fetch(`${studio.origin}/api/plugin-host/stuck`, { method: 'POST', headers: { 'x-openfilm-host': 'nope', 'content-type': 'application/json' }, body: '{}' })).status, 403);

  /* the kernel's questions, answered by its server code's exports */
  /* each plugin let run says it made notes/a.txt (boards, subs, engine) */
  assert.deepEqual((await madeByPrograms(film)).filter((m) => m.path === 'notes/a.txt').length, 3);
  const hooks = (await programHistoryHooks(film)).find((h) => h.id === 'local/boards');
  assert.deepEqual(await hooks?.merge?.['notes/*.txt']('base', 'ours', 'theirs', 'notes/a.txt'), { text: 'ours+theirs', clash: false });

  /* Studio's process runs none of anyone's code: a plugin that says it is a library is answered by the host */
  const { pid } = await (await call('local/engine', 'pid')).json();
  assert.equal(typeof pid, 'number');
  assert.notEqual(pid, process.pid);

  /* one the person has not let run: refused, its code never asked */
  assert.equal((await call('local/waits', 'mine')).status, 403);
  /* turned off, its routes are not there */
  setSkillOn('local/boards', false);
  assert.equal((await call('local/boards', 'mine')).status, 404);
});
