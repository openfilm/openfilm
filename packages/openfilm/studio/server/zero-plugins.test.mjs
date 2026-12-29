// The kernel with no plugin at all (internal/plugin-system.md §12): `OPENFILM_PLUGINS` names an empty folder, so
// OpenFilm has no plugin of its own, and Studio is still the place a person and an agent work in one folder: it makes
// and lists projects, keeps their versions, keeps an agent's turn and takes it back, and gives agents none of
// OpenFilm's skills.
import { test, after } from 'node:test';
import assert from 'node:assert/strict';
import { mkdirSync, mkdtempSync, readFileSync, realpathSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';

const scratch = realpathSync(mkdtempSync(join(tmpdir(), 'of-zero-plugins-')));
const places = { HOME: 'home', SHARED_HOME: 'shared', LIBRARY: 'library', SKILLS: 'Skills', TRASH_DIR: 'trash', PLUGINS: 'no-plugins' };
for (const [name, folder] of Object.entries(places)) process.env[`OPENFILM_${name}`] = join(scratch, folder);
mkdirSync(/** @type {string} */ (process.env.OPENFILM_PLUGINS), { recursive: true });
process.env.OPENFILM_NO_UPDATE_CHECK = '1';
after(() => rmSync(scratch, { recursive: true, force: true }));

const { PLUGINS } = await import('../../src/plugins.mjs');
const { startStudio } = await import('./server.mjs');

test('Studio serves only the public license text from the selected editor build', async t => {
  const editorDir = join(scratch, 'editor');
  mkdirSync(editorDir);
  writeFileSync(join(editorDir, 'index.html'), '<p>Editor</p>');
  writeFileSync(join(editorDir, 'private.txt'), 'unrelated');
  const studio = await startStudio({ port: 0, editorDir, openBrowser: () => {} });
  t.after(() => studio.close());
  const url = studio.origin + '/THIRD_PARTY_LICENSES.txt';
  assert.equal((await fetch(url)).status, 404);
  const notice = 'Copyright © contributors\n<license>\n';
  writeFileSync(join(editorDir, 'THIRD_PARTY_LICENSES.txt'), notice);
  const response = await fetch(url, { redirect: 'error' });
  assert.equal(response.status, 200);
  assert.equal(response.headers.get('content-type'), 'text/plain; charset=utf-8');
  assert.equal(response.headers.get('cache-control'), 'no-store');
  assert.equal(response.headers.get('set-cookie'), null);
  assert.equal(await response.text(), notice);
  const head = await fetch(url, { method: 'HEAD' });
  assert.equal(head.status, 200);
  assert.equal(await head.text(), '');
  assert.equal((await fetch(url, { method: 'POST' })).status, 405);
  assert.equal(await (await fetch(studio.origin + '/private.txt')).text(), '<p>Editor</p>');
});

test('with no plugin, Studio keeps a folder: projects made and listed, versions kept, an agent\'s turn taken back', { timeout: 60_000 }, async (t) => {
  assert.deepEqual(PLUGINS, [], 'OpenFilm has no plugin of its own here');
  const studio = await startStudio({ port: 0, openBrowser: () => {} });
  t.after(() => studio.close());
  const call = async (/** @type {string} */ path, { method = 'GET', body = /** @type {unknown} */ (undefined) } = {}) => {
    const res = await fetch(`${studio.origin}/api/${path}`, {
      method, headers: { 'x-studio-key': studio.key, ...(body ? { 'content-type': 'application/json' } : {}) }, ...(body ? { body: JSON.stringify(body) } : {}),
    });
    return { status: res.status, json: await res.json().catch(() => null) };
  };

  /* a project: made, with no film, and listed */
  const made = await call('projects', { method: 'POST', body: { path: join(/** @type {string} */ (process.env.OPENFILM_LIBRARY), 'Notes') } });
  assert.equal(made.status, 200, JSON.stringify(made.json));
  const project = made.json.project;
  assert.ok((await call('projects')).json.projects.some((/** @type {{ id: string }} */ p) => p.id === project.id));
  assert.equal((await call('plugins')).json.plugins.length, 0, 'no plugin to show');

  /* its versions */
  writeFileSync(join(project.path, 'notes.md'), 'first');
  assert.equal((await call(`projects/${project.id}/history/save`, { method: 'POST', body: { message: 'First' } })).status, 200);
  const history = await call(`projects/${project.id}/history`);
  assert.equal(history.status, 200);
  assert.deepEqual(history.json.versions.map((/** @type {{ name: string }} */ v) => v.name), ['First']);
  assert.equal(history.json.status.changes, null, 'all of it kept');

  /* an agent's turn: kept as it settles, and taken back */
  const hold = join(project.path, '.openfilm', 'cache', 'turn-files', 'local-z1');
  mkdirSync(hold, { recursive: true });
  writeFileSync(join(hold, 'notes.md'), 'first');
  writeFileSync(join(project.path, 'notes.md'), 'the agent\'s');
  writeFileSync(join(project.path, 'plan.md'), 'a plan');
  const kept = await call(`projects/${project.id}/history/turns/local%3Az1`, { method: 'POST', body: { files: [{ path: 'notes.md', before: { kind: 'text' } }, { path: 'plan.md', before: null }] } });
  assert.deepEqual(kept.json, { files: 2 });
  const undone = await call(`projects/${project.id}/history/turns/local%3Az1/undo`, { method: 'POST' });
  assert.deepEqual(undone.json, { ok: true, restored: 2, missed: [], kept: [], state: [] });
  assert.equal(readFileSync(join(project.path, 'notes.md'), 'utf8'), 'first');

  /* none of OpenFilm's skills */
  const skills = await call('skills');
  assert.equal(skills.status, 200);
  assert.ok(!JSON.stringify(skills.json).includes('"openfilm/film"'), 'no film skill to give');
});
