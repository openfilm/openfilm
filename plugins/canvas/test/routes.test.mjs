// The canvas's routes are its plugin's (server.mjs, under /api/plugins/canvas/, answered in the plugin host) and answer
// while it is on, as its workbench shows, its skill is given and its command runs: turned off, the project's board and
// the agent's way to it are not there (404); turned on again, they answer.
import { test, after } from 'node:test';
import assert from 'node:assert/strict';
import { existsSync, mkdirSync, mkdtempSync, realpathSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';

const scratch = realpathSync(mkdtempSync(join(tmpdir(), 'of-canvas-routes-')));
process.env.OPENFILM_HOME = join(scratch, 'home');
process.env.OPENFILM_SHARED_HOME = join(scratch, 'shared');
process.env.OPENFILM_LIBRARY = join(scratch, 'library');
process.env.OPENFILM_SKILLS = join(scratch, 'Skills');
process.env.OPENFILM_NO_UPDATE_CHECK = '1';
after(() => rmSync(scratch, { recursive: true, force: true }));

const film = join(process.env.OPENFILM_LIBRARY, 'Board');
mkdirSync(film, { recursive: true });
writeFileSync(join(film, 'film.html'), '<!doctype html><html><head></head><body></body></html>\n');
const { builtInTemplates } = await import('../src/lib/canvas-templates.ts');
const { setPluginOn } = await import('openfilm/plugins');
const { startStudio } = await import('openfilm/server');

test('the canvas\'s routes answer while its plugin is on', { timeout: 60_000 }, async (t) => {
  const studio = await startStudio({ port: 0, openBrowser: () => {} });
  t.after(() => studio.close());
  const call = (path, { method = 'GET', body } = {}) => fetch(`${studio.origin}/api/${path}`, {
    method, headers: { 'x-studio-key': studio.key, ...(body ? { 'content-type': 'application/json' } : {}) }, ...(body ? { body: JSON.stringify(body) } : {}),
  });
  const { projects } = await (await call('projects')).json();
  const project = projects.find((p) => p.path === film);
  assert.ok(project);
  const board = `plugins/canvas/projects/${project.id}/boards/main`;
  assert.equal((await call(board)).status, 200, 'on, as OpenFilm comes');
  setPluginOn('canvas', false);
  for (const path of [board, `plugins/canvas/projects/${project.id}/boards`, `plugins/canvas/projects/${project.id}/made`]) {
    assert.equal((await call(path)).status, 404, path);
  }
  assert.equal((await call(`plugins/canvas/agent?project=${encodeURIComponent(film)}`, { method: 'POST', body: { folder: film, ops: [] } })).status, 404, 'nor the agent\'s way to it');
  assert.equal((await call('plugins/canvas/templates')).status, 404);
  /* the project's other routes answer as ever */
  assert.equal((await call(`projects/${project.id}`)).status, 200);
  setPluginOn('canvas', true);
  assert.equal((await call(board)).status, 200);
  /* an agent's steps, through the plugin's route, as `openfilm canvas` sends them */
  const { rev } = await (await call(board)).json();
  const steps = await (await call(`plugins/canvas/agent?project=${encodeURIComponent(film)}`, { method: 'POST', body: { folder: film, base: rev, ops: [{ op: 'add', kind: 'note', text: 'dawn' }] } })).json();
  assert.equal(steps.ok, true);
  assert.equal((await (await call(board)).json()).nodes[0].text, 'dawn');

  /* open-page registration and ack routes: a non-answering page refuses the write within its bound timeout and is pruned */
  const pagesUrl = `plugins/canvas/projects/${project.id}/board-page`;
  assert.equal((await (await call(pagesUrl, { method: 'POST', body: { token: 'nope', board: 'main', viewerId: 'http-test-page', ok: true } })).json()).ok, false, 'unknown flush ack is ignored');
  assert.equal((await (await call(pagesUrl, { method: 'POST', body: { board: 'main', viewerId: 'http-test-page' } })).json()).ok, true, 'page registered');
  const busyBoard = await (await call(board)).json();
  const blocked = await (await call(`plugins/canvas/agent?project=${encodeURIComponent(film)}`, { method: 'POST', body: { folder: film, base: busyBoard.rev, ops: [{ op: 'add', kind: 'note', text: 'must not land' }] } })).json();
  assert.equal(blocked.ok, false, 'an open page that never acks refuses the agent write rather than writing over its unsaved edit');
  assert.equal(blocked.code, 'flush-failed');
  assert.deepEqual((await (await call(board)).json()).nodes.map((n) => n.text), ['dawn'], 'nothing written while flush refused');
  /* the unresponsive viewer was pruned by the timeout: a fresh agent write now goes straight through without unregister needed */
  const afterTimeout = await (await call(`plugins/canvas/agent?project=${encodeURIComponent(film)}`, { method: 'POST', body: { folder: film, base: busyBoard.rev, ops: [{ op: 'add', kind: 'note', text: 'after timeout' }] } })).json();
  assert.equal(afterTimeout.ok, true, 'next write after timeout is not held up by the dead viewer');
  assert.equal((await (await call(pagesUrl, { method: 'POST', body: { board: 'main', viewerId: 'http-test-page', leave: true } })).json()).ok, true);
});

test('a finished template is laid down with its files in the project, and nothing else can be asked for with it', { timeout: 60_000 }, async (t) => {
  const studio = await startStudio({ port: 0, openBrowser: () => {} });
  t.after(() => studio.close());
  const headers = { 'x-studio-key': studio.key, 'content-type': 'application/json' };
  const { projects } = await (await fetch(`${studio.origin}/api/projects`, { headers })).json();
  const { id } = projects.find((p) => p.path === film);
  const lay = async (board) => (await fetch(`${studio.origin}/api/plugins/canvas/projects/${id}/samples`, { method: 'POST', headers, body: JSON.stringify(board) })).json();
  const { doc } = builtInTemplates((key) => key).find((one) => one.id === 'builtin:clip');
  const laid = await lay(doc);
  assert.equal(laid.nodes.length, doc.nodes.length);
  assert.equal(laid.edges.length, doc.edges.length);
  const paths = laid.nodes.flatMap((n) => n.versions ?? []);
  assert.equal(paths.length, doc.nodes.flatMap((n) => n.versions ?? []).length);
  for (const path of paths) assert.ok(path.startsWith('assets/samples/') && existsSync(join(film, path)), path);
  const other = await lay({ nodes: ['../plugin.json', '../screen.jpg', 'README.md', 'nothing.webp'].map((path, i) => ({ id: `n${i}`, x: 0, y: i, path })), edges: [] });
  assert.deepEqual(other.nodes, []);
});
