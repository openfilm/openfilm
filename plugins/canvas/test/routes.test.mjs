// The canvas's routes are its plugin's (server.mjs, under /api/plugins/canvas/, answered in the plugin host) and answer
// while it is on, as its workbench shows, its skill is given and its command runs: turned off, the project's board and
// the agent's way to it are not there (404); turned on again, they answer.
import { test, after } from 'node:test';
import assert from 'node:assert/strict';
import { mkdirSync, mkdtempSync, realpathSync, rmSync, writeFileSync } from 'node:fs';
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
});
