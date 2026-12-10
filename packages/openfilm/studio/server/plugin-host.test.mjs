// The plugin host (plugin-host.mjs, plugin-host-main.mjs): one process for every plugin's server code, each loaded when
// first asked, let only while the person lets it run, started anew when a plugin's code changed, and stopped with all a
// plugin started when Studio closes. A small server stands for Studio's helpers here.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { createServer } from 'node:http';
import { existsSync, mkdirSync, mkdtempSync, readFileSync, realpathSync, rmSync, statSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { programBin, startPluginHost } from './plugin-host.mjs';

const skip = process.platform === 'win32';
const until = async (/** @type {() => boolean | Promise<boolean>} */ what, ms = 8000) => {
  for (const end = Date.now() + ms; Date.now() < end;) { if (await what()) return true; await new Promise((r) => setTimeout(r, 50)); }
  return false;
};
const alive = (/** @type {number} */ pid) => { try { process.kill(pid, 0); return true; } catch { return false; } };

/** A host with plugins in a folder of their own, and what stands for Studio: what it was asked, by helper. */
async function setUp(t, { mayRun = () => true, secrets = () => [] } = {}) {
  const root = realpathSync(mkdtempSync(join(tmpdir(), 'of-plugin-host-')));
  /** @type {{ path: string, token: string | undefined, body: any }[]} */
  const asked = [];
  /** @type {any[]} */
  const stuck = [];
  /** @type {ReturnType<typeof startPluginHost>} */
  let host;
  const studio = createServer(async (req, res) => {
    const chunks = [];
    for await (const chunk of req) chunks.push(chunk);
    const text = Buffer.concat(chunks).toString();
    const url = new URL(req.url ?? '/', 'http://localhost');
    if (url.pathname === '/api/plugin-host/stuck') {
      if (!host.isHost(req.headers['x-openfilm-host'])) { res.writeHead(403).end(); return; }
      host.stuck(JSON.parse(text));
      res.end('{}');
      return;
    }
    asked.push({ path: `${url.pathname}${url.search}`, token: /** @type {string | undefined} */ (req.headers['x-openfilm-token']), body: text });
    res.setHeader('content-type', 'application/json');
    res.end(JSON.stringify(url.pathname.endsWith('/wrote') ? { told: true } : {}));
  });
  await new Promise((done) => studio.listen(0, '127.0.0.1', () => done(undefined)));
  const origin = `http://127.0.0.1:${/** @type {import('node:net').AddressInfo} */ (studio.address()).port}`;
  host = startPluginHost({ bin: join(root, 'bin'), studio: origin, mayRun, secrets, onStuck: (s) => stuck.push(s) });
  t.after(async () => { await host.close(); studio.close(); rmSync(root, { recursive: true, force: true }); });
  const plugin = (/** @type {string} */ name, /** @type {string} */ server, source = 'mine') => {
    const folder = join(root, 'plugins', name);
    mkdirSync(folder, { recursive: true });
    writeFileSync(join(folder, 'server.mjs'), server);
    return { uid: `local/${name}`, source, folder };
  };
  const project = { id: 'p1', path: join(root, 'film') };
  mkdirSync(project.path, { recursive: true });
  /** A route's answer as JSON. */
  const get = async (/** @type {any} */ p, /** @type {string} */ path, proj = /** @type {any} */ (project)) => {
    const answer = await host.fetch(p, proj, `r/${path}`);
    return { status: answer.status, body: await answer.json() };
  };
  return { root, host, plugin, project, asked, stuck, get };
}

test('every plugin\'s code runs in one host, loaded when first asked and only while the person lets it run', { skip }, async (t) => {
  let allowed = false;
  process.env.OF_TEST_SERVICE_KEY = 'sk-not-for-plugins';
  t.after(() => { delete process.env.OF_TEST_SERVICE_KEY; });
  const { host, plugin, project, get } = await setUp(t, { mayRun: () => allowed, secrets: () => ['OF_TEST_SERVICE_KEY'] });
  const grade = plugin('grade', `export default (studio) => ({
    'GET /hello': ({ req }) => ({ pid: process.pid, project: studio.projectOf(req), folder: studio.folder, id: studio.id,
      path: process.env.PATH.split(':')[0], run: process.env.OPENFILM_RUN, secret: process.env.OPENFILM_HOST_SECRET ?? null,
      key: process.env.OF_TEST_SERVICE_KEY ?? null }),
  });`);
  const never = plugin('never', `import { writeFileSync } from 'node:fs'; writeFileSync(new URL('./loaded', import.meta.url), ''); export default () => ({});`);
  const notes = plugin('notes', `export default () => ({ 'GET /pid': () => ({ pid: process.pid }) });`);
  /* not until the person lets it: the host is not even started */
  await assert.rejects(host.fetch(grade, project, 'r/hello'), (e) => e.status === 403);
  assert.equal(host.pid, null);
  allowed = true;
  const { status, body } = await get(grade, 'hello');
  assert.equal(status, 200);
  assert.deepEqual(body, { pid: host.pid, project: project.path, folder: grade.folder, id: 'local/grade', path: join(grade.folder, '..', '..', 'bin'),
    run: `'${join(grade.folder, '..', '..', 'bin', 'openfilm')}'`, secret: null, key: null });
  /* another plugin is in the same process; one never asked is never loaded */
  assert.equal((await get(notes, 'pid')).body.pid, body.pid);
  assert.equal(existsSync(join(never.folder, 'loaded')), false);
  /* a route that is not there */
  assert.equal((await get(grade, 'nothing')).status, 404);
  /* node and openfilm for what a plugin starts are files that run */
  assert.ok(statSync(join(grade.folder, '..', '..', 'bin', 'node')).mode & 0o100);
});

test('the kernel\'s questions, Studio\'s helpers and the writes a plugin makes, each with the plugin\'s own token and the request\'s project', { skip }, async (t) => {
  const { host, plugin, project, asked } = await setUp(t);
  const board = plugin('board', `import { writeAtomic } from 'openfilm/plugin-server';
  import { join } from 'node:path';
  export default (studio) => ({
    'POST /write': async ({ req }) => { const root = studio.projectOf(req); await writeAtomic(join(root, 'board.json'), '{"a":1}'); studio.emit(root, { changed: true }); return { ok: true }; },
    'GET /door': () => ({ url: studio.door('https://api.example.com/v1/x?y=1') }),
  });
  export const made = (root) => [{ path: 'assets/a.png', make: 'image', at: 1, root }];
  export const history = { merge: { 'board.json': (base, ours, theirs, path) => ({ text: ours + '|' + path, clash: false }) } };`);
  const made = await (await host.fetch(board, project, 'h/made', { method: 'POST', body: '{}' })).json();
  assert.deepEqual(made, [{ path: 'assets/a.png', make: 'image', at: 1, root: project.path }]);
  const merged = await (await host.fetch(board, project, 'h/merge', { method: 'POST', body: JSON.stringify({ path: 'board.json', base: 'b', ours: 'o', theirs: 't' }) })).json();
  assert.deepEqual(merged, { text: 'o|board.json', clash: false });
  /* a write is told before it is in place, then that it is; what the pages are told: all with its token, for its project */
  assert.equal((await host.fetch(board, project, 'r/write', { method: 'POST', session: 'chat-1' })).status, 200);
  assert.equal(readFileSync(join(project.path, 'board.json'), 'utf8'), '{"a":1}');
  assert.ok(await until(() => asked.some((a) => a.path.startsWith('/api/plugin-events'))));
  const token = asked[0].token;
  assert.match(String(token), /^[0-9a-f]{48}$/);
  assert.ok(asked.every((a) => a.token === token));
  const file = encodeURIComponent(join(project.path, 'board.json')), root = encodeURIComponent(project.path);
  assert.deepEqual(asked.map((a) => a.path), [
    `/api/plugin-studio/wrote?path=${file}&project=${root}&session=chat-1`,
    `/api/plugin-studio/placed?path=${file}&project=${root}`,
    `/api/plugin-events?project=${root}`,
  ]);
  assert.equal(asked[0].body, '{"a":1}');
  assert.deepEqual(host.told(token), { uid: 'local/board', source: 'mine', project: null });
  /* the door, by its token */
  const { url } = await (await host.fetch(board, project, 'r/door')).json();
  assert.match(url, new RegExp(`^http://127\\.0\\.0\\.1:\\d+/door/${token}/https/api\\.example\\.com/v1/x\\?y=1$`));
  /* turned off: its close is called, its token stands for nothing, and it is asked nothing until asked anew */
  host.stop('local/board');
  assert.equal(host.told(token), null);
  assert.equal(host.running('local/board', project.id), false);
});

test('a write asked from a part of a project (a timeline\'s tab) anywhere in the project it is part of is told: a timeline copied there is the person\'s', { skip }, async (t) => {
  const { root, host, plugin, project, asked } = await setUp(t);
  /* the plugins installed say what a project is and which of its folders are parts of it: here one of the test's own */
  const before = process.env.OPENFILM_PLUGINS;
  process.env.OPENFILM_PLUGINS = join(root, 'plugins');
  t.after(() => { if (before === undefined) delete process.env.OPENFILM_PLUGINS; else process.env.OPENFILM_PLUGINS = before; });
  writeFileSync(join(project.path, 'page.html'), '<main></main>');
  const part = join(project.path, 'pieces', 'a');
  mkdirSync(part, { recursive: true });
  writeFileSync(join(part, 'page.html'), '<main></main>');
  const tabs = plugin('tabs', `import { writeAtomic } from 'openfilm/plugin-server';
  import { mkdir } from 'node:fs/promises';
  import { join } from 'node:path';
  export default (studio) => ({
    'POST /copy': async ({ req }) => { const at = join(studio.projectOf(req), '..', 'b'); await mkdir(at, { recursive: true }); await writeAtomic(join(at, 'page.html'), 'copy'); return { ok: true }; },
    'POST /away': async ({ req }) => { const at = join(studio.projectOf(req), '..', '..', '..', 'elsewhere.txt'); await writeAtomic(at, 'x'); return { ok: true }; },
  });`);
  writeFileSync(join(tabs.folder, 'plugin.json'), JSON.stringify({ $schema: 'https://agent-plugins.org/schemas/1.0.0/plugin.schema.json', name: 'tabs',
    extensions: { 'dev.openfilm': { opens: ['page.html'], parts: ['pieces/*'] } } }));
  const asPart = { id: 'p1-a', path: part };
  assert.equal((await host.fetch(tabs, asPart, 'r/copy', { method: 'POST' })).status, 200);
  const copy = encodeURIComponent(join(project.path, 'pieces', 'b', 'page.html'));
  assert.ok(asked.some((a) => a.path.startsWith(`/api/plugin-studio/wrote?path=${copy}&project=`)));
  /* outside the project: nothing told */
  assert.equal((await host.fetch(tabs, asPart, 'r/away', { method: 'POST' })).status, 200);
  assert.ok(!asked.some((a) => a.path.includes(encodeURIComponent('elsewhere.txt'))));
});

test('a plugin a project brings is that project\'s alone', { skip }, async (t) => {
  const { host, plugin, project, get } = await setUp(t);
  const own = plugin('own', `let n = 0; export default () => ({ 'GET /n': () => ({ n: ++n }) });`, 'project');
  await assert.rejects(host.fetch(own, null, 'r/n'), (e) => e.status === 400);
  assert.equal((await get(own, 'n')).body.n, 1);
  assert.equal((await get(own, 'n')).body.n, 2);
  /* another project's is loaded apart (the same file here: one module, so one count) and has a token of its own */
  const other = { id: 'p2', path: project.path };
  assert.equal((await get(own, 'n', other)).status, 200);
  assert.equal(host.running('local/own', 'p1'), true);
  assert.equal(host.running('local/own', 'p3'), false);
});

test('a plugin whose code changed starts the host anew; one that throws does not end it; one that ends it is started again', { skip }, async (t) => {
  const { host, plugin, get } = await setUp(t);
  const grade = plugin('grade', `export default () => ({ 'GET /v': () => ({ v: 1, pid: process.pid }), 'GET /throw': () => { setTimeout(() => { throw new Error('boom'); }); return {}; }, 'GET /exit': () => process.exit(1) });`);
  const first = (await get(grade, 'v')).body;
  assert.equal(first.v, 1);
  /* an error nothing caught is said, not the end of the host */
  await get(grade, 'throw');
  await new Promise((r) => setTimeout(r, 100));
  assert.equal((await get(grade, 'v')).body.pid, first.pid);
  /* its server.mjs updated: the host starts anew, and the new code answers */
  writeFileSync(join(grade.folder, 'server.mjs'), `export default () => ({ 'GET /v': () => ({ v: 2, pid: process.pid }), 'GET /exit': () => process.exit(1) });`);
  const second = (await get(grade, 'v')).body;
  assert.equal(second.v, 2);
  assert.notEqual(second.pid, first.pid);
  assert.ok(await until(() => !alive(first.pid)), 'the host before stopped');
  /* the host ends: the next request starts it again */
  await host.fetch(grade, null, 'r/exit').catch(() => {});
  assert.ok(await until(() => !alive(second.pid)));
  const third = (await get(grade, 'v')).body;
  assert.notEqual(third.pid, second.pid);
});

test('the watchdog says which plugin held the host', { skip, timeout: 30_000 }, async (t) => {
  const { stuck, plugin, get } = await setUp(t);
  const spin = plugin('spin', `function spinFor(ms) { const end = Date.now() + ms; while (Date.now() < end); }
  export default () => ({ 'GET /spin': () => { spinFor(7500); return { ok: true }; } });`);
  assert.equal((await get(spin, 'spin')).status, 200);
  assert.ok(await until(() => stuck.length > 0, 5000), 'told');
  assert.equal(stuck[0].plugin, 'local/spin');
  assert.ok(stuck[0].ms >= 5000);
  assert.ok(stuck[0].share > 0.5);
  /* the plugin's function it was in (V8 may have put spinFor inside its route) */
  assert.ok(['spinFor', 'GET /spin'].includes(stuck[0].where.name), stuck[0].where.name);
  assert.match(stuck[0].where.url, /\/spin\/server\.mjs$/);
  assert.ok(stuck[0].top.length > 0);
});

test('Studio closing stops the host, every plugin\'s close, and what a plugin started', { skip }, async (t) => {
  const { host, plugin, get, root } = await setUp(t);
  const runs = plugin('runs', `import { spawn } from 'node:child_process';
  import { writeFileSync } from 'node:fs';
  export default () => ({ 'GET /start': () => ({ pid: spawn('sleep', ['60'], { stdio: 'ignore' }).pid, host: process.pid }) });
  export const close = () => writeFileSync(${JSON.stringify(join(root, 'closed'))}, '');`);
  const { pid, host: hostPid } = (await get(runs, 'start')).body;
  assert.ok(alive(pid) && alive(hostPid));
  await host.close();
  assert.ok(await until(() => !alive(pid) && !alive(hostPid)), 'all stopped');
  assert.ok(existsSync(join(root, 'closed')), 'its close was called');
});

test('node and openfilm for what a plugin starts: this Node, as Node when it is Electron, with OpenFilm\'s names', () => {
  const root = mkdtempSync(join(tmpdir(), 'of-program-bin-'));
  const posix = programBin(join(root, 'a'), { node: '/App/Helper', cli: '/App/bin/openfilm.mjs', names: 'file:///App/src/kernel-names.mjs', electron: true, platform: 'darwin' });
  assert.equal(readFileSync(join(posix, 'node'), 'utf8').split('\n').at(-2), `ELECTRON_RUN_AS_NODE=1 exec '/App/Helper' --import 'file:///App/src/kernel-names.mjs' "$@"`);
  assert.equal(readFileSync(join(posix, 'openfilm'), 'utf8').split('\n').at(-2), `ELECTRON_RUN_AS_NODE=1 exec '/App/Helper' '/App/bin/openfilm.mjs' "$@"`);
  const win = programBin(join(root, 'b'), { node: 'C:\\App\\node.exe', cli: 'C:\\App\\bin\\openfilm.mjs', names: 'file:///C:/App/src/kernel-names.mjs', electron: false, platform: 'win32' });
  assert.equal(readFileSync(join(win, 'node.cmd'), 'utf8'), '@echo off\r\n"C:\\App\\node.exe" --import "file:///C:/App/src/kernel-names.mjs" %*\r\n');
  assert.equal(readFileSync(join(win, 'openfilm.cmd'), 'utf8'), '@echo off\r\n"C:\\App\\node.exe" "C:\\App\\bin\\openfilm.mjs" %*\r\n');
  rmSync(root, { recursive: true, force: true });
});
