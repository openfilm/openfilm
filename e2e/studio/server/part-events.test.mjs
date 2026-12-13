// What the pages of a timeline hear: a timeline lists its project's media (part-files.test.mjs), and what is imported
// or made there lands in the project's assets/, outside the timeline's own folder. A timeline is a part of its project
// as the film library declares (plugins/film/plugin.json `parts`), so this is the product's test.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { mkdirSync, mkdtempSync, realpathSync, rmSync, statSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { filmHtml } from '../../../plugins/film/lib/film-doc.mjs';
import { openProject } from '../../../packages/openfilm/studio/server/projects.mjs';
import { partFilesEvent, startStudio } from '../../../packages/openfilm/studio/server/server.mjs';

test('a change of the project\'s files reaches a part as it names them; its own folder\'s and the film\'s do not', () => {
  const folder = 'timelines/Vertical';
  assert.deepEqual(partFilesEvent({ type: 'files', paths: ['assets/a.mp4', 'timelines/Vertical/film.html', 'assets/New'] }, folder),
    { type: 'files', paths: ['../../assets/a.mp4', '../../assets/New'] });
  assert.equal(partFilesEvent({ type: 'files', paths: ['timelines/Vertical/still.png'] }, folder), null, 'its own watch tells that');
  assert.deepEqual(partFilesEvent({ type: 'files' }, folder), { type: 'files' }, 'a change that could not say which file');
  assert.deepEqual(partFilesEvent({ type: 'files', made: true }, folder), { type: 'files', made: true });
  assert.equal(partFilesEvent({ type: 'followed', file: 'film.html', rev: 'x' }, folder), null, 'the project\'s own film is not the part\'s');
  assert.equal(partFilesEvent({ type: 'history' }, folder), null);
});

test('a file imported and a folder made in a second timeline are told to its pages, so they stay listed', { timeout: 60_000 }, async (t) => {
  const root = realpathSync(mkdtempSync(join(tmpdir(), 'of-part-events-')));
  const variables = { OPENFILM_HOME: join(root, 'home'), OPENFILM_SHARED_HOME: join(root, 'shared'), OPENFILM_LIBRARY: join(root, 'library') };
  const previous = Object.fromEntries(Object.keys(variables).map((key) => [key, process.env[key]]));
  Object.assign(process.env, variables);
  t.after(() => {
    for (const [key, value] of Object.entries(previous)) { if (value === undefined) delete process.env[key]; else process.env[key] = value; }
    rmSync(root, { recursive: true, force: true });
  });
  const folder = join(variables.OPENFILM_LIBRARY, 'Two timelines');
  const part = join(folder, 'timelines', 'Timeline 02');
  mkdirSync(join(folder, 'assets'), { recursive: true });
  mkdirSync(part, { recursive: true });
  writeFileSync(join(folder, 'film.html'), filmHtml({ tracks: [] }));
  writeFileSync(join(part, 'film.html'), filmHtml({ tracks: [] }));
  await openProject(folder);
  const timeline = await openProject(part);
  const studio = await startStudio({ port: 0, openBrowser: () => {} });
  t.after(() => studio.close());
  const api = `${studio.origin}/api/projects/${encodeURIComponent(timeline.id)}`;
  const headers = { 'x-studio-key': studio.key };

  const stream = new WebSocket(`${studio.origin.replace(/^http/, 'ws')}/api/projects/${encodeURIComponent(timeline.id)}/events`, { headers });
  t.after(() => stream.close());
  /** @type {string[]} */
  const told = [];
  let unnamed = 0;
  stream.onmessage = (e) => {
    const event = JSON.parse(String(e.data));
    if (event.type !== 'files') return;
    if (event.paths) told.push(...event.paths); else unnamed += 1;
  };
  await new Promise((r) => { stream.onopen = r; });
  /* the watch of the project's folder starts a moment after the page connects (macOS starts its native watch late) */
  await new Promise((r) => setTimeout(r, 600));
  const heard = async (path) => {
    for (const end = Date.now() + 8000; Date.now() < end; await new Promise((r) => setTimeout(r, 50))) if (told.includes(path) || unnamed) return true;
    return false;
  };

  /* the media pane's Upload, in the second timeline */
  const put = await fetch(`${api}/files?path=${encodeURIComponent('../../assets/clip.txt')}`, { method: 'PUT', headers, body: 'twelve bytes' });
  assert.equal(put.status, 200);
  assert.equal((await put.json()).path, '../../assets/clip.txt');
  assert.equal(statSync(join(folder, 'assets', 'clip.txt')).size, 12, 'it lands in the project\'s media');
  assert.ok(await heard('../../assets/clip.txt'), 'the timeline\'s pages hear of the file it imported');
  const listed = await (await fetch(`${api}/files`, { headers })).json();
  assert.ok(listed.files.some((f) => f.path === '../../assets/clip.txt'), 'and its listing has it');

  /* the media pane's New folder, in the second timeline */
  told.length = 0; unnamed = 0;
  const made = await fetch(`${api}/folders`, { method: 'POST', headers: { ...headers, 'content-type': 'application/json' }, body: JSON.stringify({ path: '../../assets/Picks' }) });
  assert.equal(made.status, 200);
  assert.ok(await heard('../../assets/Picks'), 'the timeline\'s pages hear of the folder made');
  assert.ok((await (await fetch(`${api}/files`, { headers })).json()).folders.includes('../../assets/Picks'));
});
