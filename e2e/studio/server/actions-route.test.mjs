import { test } from 'node:test';
import assert from 'node:assert/strict';
import { mkdirSync, mkdtempSync, readFileSync, realpathSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { filmHtml } from '../../../plugins/film/lib/film-doc.mjs';
import { agentKeyOf } from '../../../packages/openfilm/studio/server/projects.mjs';
import { startStudio } from '../../../packages/openfilm/studio/server/server.mjs';

test('a page, plugin or desktop agent can list and run project actions in a separate process', { timeout: 60_000 }, async (t) => {
  const root = realpathSync(mkdtempSync(join(tmpdir(), 'of-actions-route-')));
  const variables = { OPENFILM_HOME: join(root, 'home'), OPENFILM_SHARED_HOME: join(root, 'home'), OPENFILM_LIBRARY: join(root, 'library'), OPENFILM_NO_STATS: '1' };
  const previous = Object.fromEntries(Object.keys(variables).map((key) => [key, process.env[key]]));
  Object.assign(process.env, variables);
  t.after(() => {
    for (const [key, value] of Object.entries(previous)) { if (value === undefined) delete process.env[key]; else process.env[key] = value; }
    rmSync(root, { recursive: true, force: true });
  });
  const studio = await startStudio({ port: 0, openBrowser: () => {} });
  t.after(() => studio.close());
  const api = (path, { method = 'GET', body, key = studio.key } = {}) => fetch(studio.origin + path, {
    method, headers: { 'x-studio-key': key, ...(body ? { 'content-type': 'application/json' } : {}) }, body: body ? JSON.stringify(body) : undefined,
  });
  const project = (await (await api('/api/projects', { method: 'POST', body: { path: join(root, 'film') } })).json()).project;
  mkdirSync(join(project.path, 'assets'), { recursive: true });
  writeFileSync(join(project.path, 'assets', 'card.svg'), '<svg xmlns="http://www.w3.org/2000/svg" width="32" height="18"/>');
  writeFileSync(join(project.path, 'film.html'), filmHtml({ stage: { w: 320, h: 180 }, tracks: [] }));
  const listed = (await (await api(`/api/actions?project=${project.id}`)).json()).actions;
  assert.deepEqual(listed.map((a) => a.id), ['film.look', 'film.render', 'film.export', 'film.history', 'film.track', 'film.captions', 'film.markers',
    'cut.add', 'cut.color-get', 'cut.color-preset-list', 'cut.color-preset-save', 'cut.color-preset-delete',
    'cut.color-set', 'cut.color-filter-apply', 'cut.color-measure',
    'media.get', 'canvas.read', 'canvas.apply', 'canvas.add', 'canvas.save-library', 'sound.mix', 'sound.analyze', 'sound.repair', 'sound.restore']);
  assert.deepEqual(listed.find((a) => a.id === 'cut.add').input.required, ['files']);
  /* run as a command runs it: its files named from the project's folder */
  const run = await (await api(`/api/actions/cut/add?project=${project.id}`, { method: 'POST', body: { input: { files: ['assets/card.svg'] } } })).json();
  assert.deepEqual([run.ok, run.lines], [true, ['film.html#card  assets/card.svg, 4 s from 0 s on track 1']]);
  assert.match(readFileSync(join(project.path, 'film.html'), 'utf8'), /assets\/card\.svg/);
  const wrong = await (await api(`/api/actions/cut/add?project=${project.id}`, { method: 'POST', body: { input: {} } })).json();
  assert.deepEqual([wrong.ok, wrong.usage], [false, true]);
  assert.equal((await api(`/api/actions/cut/nope?project=${project.id}`, { method: 'POST', body: {} })).status, 404);
  assert.equal((await api('/api/actions?project=nope')).status, 404);
  const asAgent = await api(`/api/actions/cut/add?project=${project.id}`, { method: 'POST', body: { input: { files: ['assets/card.svg'] } }, key: agentKeyOf(studio.key) });
  assert.deepEqual([asAgent.status, (await asAgent.json()).ok], [200, true]);
});
