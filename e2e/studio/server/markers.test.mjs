import { test } from 'node:test';
import assert from 'node:assert/strict';
import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { filmHtml } from '../../../plugins/film/lib/film-doc.mjs';
import { openProject } from '../../../packages/openfilm/studio/server/projects.mjs';
import { startStudio } from '../../../packages/openfilm/studio/server/server.mjs';

test('markers written from two pages keep both, and every page showing the project is told them as kept', { timeout: 60_000 }, async (t) => {
  const root = mkdtempSync(join(tmpdir(), 'of-markers-route-'));
  const variables = { OPENFILM_HOME: join(root, 'home'), OPENFILM_SHARED_HOME: join(root, 'shared'), OPENFILM_LIBRARY: join(root, 'library') };
  const previous = Object.fromEntries(Object.keys(variables).map((key) => [key, process.env[key]]));
  Object.assign(process.env, variables);
  t.after(() => {
    for (const [key, value] of Object.entries(previous)) { if (value === undefined) delete process.env[key]; else process.env[key] = value; }
    rmSync(root, { recursive: true, force: true });
  });
  const folder = join(variables.OPENFILM_LIBRARY, 'Marked');
  mkdirSync(folder, { recursive: true });
  writeFileSync(join(folder, 'film.html'), filmHtml({ tracks: [] }));
  const project = await openProject(folder);
  const studio = await startStudio({ port: 0, openBrowser: () => {} });
  t.after(() => studio.close());
  const markers = `${studio.origin}/api/plugins/film/projects/${project.id}/markers`;
  const put = (body) => fetch(markers, {
    method: 'PUT', headers: { 'x-studio-key': studio.key, 'content-type': 'application/json' }, body: JSON.stringify(body),
  }).then(async (r) => ({ status: r.status, ...(await r.json()) }));

  const stream = new WebSocket(`${studio.origin.replace(/^http/, 'ws')}/api/projects/${project.id}/events`, { headers: { 'x-studio-key': studio.key } });
  t.after(() => stream.close());
  const told = [];
  const waiting = new Set();
  stream.onmessage = (e) => {
    const event = JSON.parse(String(e.data));
    if (event.type === 'plugin' && event.plugin === 'film' && event.data?.type === 'markers') told.push(event.data.markers);
    for (const check of [...waiting]) check();
  };
  await new Promise((r) => { stream.onopen = r; });
  const nextTold = () => new Promise((done) => {
    const check = () => { if (told.length) { waiting.delete(check); done(told.shift()); } };
    waiting.add(check);
    check();
  });

  const a = { id: 'm1', t: 1, color: 'blue' };
  /* the editor marks one; then a workbench, from the empty list it read before, marks another under the same id */
  assert.deepEqual((await put({ markers: [a], base: [] })).markers, [a]);
  assert.deepEqual(await nextTold(), [a]);
  const b = { id: 'm1', t: 4, color: 'red', name: 'Line 2' };
  const both = (await put({ markers: [b], base: [] })).markers;
  assert.deepEqual(both, [a, { ...b, id: 'm2' }], 'the editor\'s marker stays; the other takes an id of its own');
  assert.deepEqual(await nextTold(), both);
  /* the editor, still showing [a] alone, presses M again: the workbench's marker stays */
  const c = { id: 'm2', t: 7, color: 'blue' };
  const three = (await put({ markers: [a, c], base: [a] })).markers;
  assert.deepEqual(three.map((m) => m.t), [1, 4, 7]);
  assert.deepEqual(await nextTold(), three);
  /* a whole list, without the one it was made from, is written as it is (a plugin's page as before) */
  assert.deepEqual((await put({ markers: [a] })).markers, [a]);
  assert.deepEqual(await nextTold(), [a]);
  assert.equal((await put({ markers: [a], base: 'old' })).status, 400);
});
