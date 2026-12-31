// Media brought into a timeline goes in its project's assets/. A timeline is a part of its project as the film library
// declares (plugins/film/plugin.json `parts`), so this is the product's test (Studio with the plugins it comes with);
// how bringIn takes media in otherwise is the kernel's (packages/openfilm/studio/server/bring-auto.test.mjs), which
// knows no plugin (packages/openfilm/scripts/plugin-boundary.test.mjs).
import { test, beforeEach, afterEach } from 'node:test';
import assert from 'node:assert/strict';
import { lstatSync, mkdirSync, mkdtempSync, realpathSync, rmSync, statSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { Readable } from 'node:stream';
import { bringIn, collect, importFile, listFiles } from '../../../packages/openfilm/studio/server/files.mjs';

let before;
beforeEach(() => {
  before = process.env.OPENFILM_HOME;
  process.env.OPENFILM_HOME = join(realpathSync(mkdtempSync(join(tmpdir(), 'of-bring-home-'))), 'home');
});
afterEach(() => { if (before === undefined) delete process.env.OPENFILM_HOME; else process.env.OPENFILM_HOME = before; });

const project = () => { const root = realpathSync(mkdtempSync(join(tmpdir(), 'of-bring-'))); mkdirSync(join(root, 'assets')); return root; };
/* where it really is: on Windows the temp folder may be named in its short form, which the native call spells out */
const outside = () => realpathSync.native(mkdtempSync(join(tmpdir(), 'of-bring-from-')));
const file = (path, size) => { writeFileSync(path, Buffer.alloc(size, 7)); return path; };

test('media brought into a timeline goes in its project\'s assets/, which its films share, named from the timeline', async () => {
  const root = project();
  mkdirSync(join(root, '.openfilm'));
  writeFileSync(join(root, '.openfilm', 'id'), 'p1\n');
  writeFileSync(join(root, 'film.html'), '<!doctype html><body></body>');
  const part = join(root, 'timelines', 'Vertical');
  mkdirSync(part, { recursive: true });
  writeFileSync(join(part, 'film.html'), '<!doctype html><body></body>');
  const from = file(join(outside(), 'ding.mp3'), 300);
  assert.deepEqual(await bringIn(part, 'assets', [from], 'copy'), ['../../assets/ding.mp3']);
  assert.equal(statSync(join(root, 'assets', 'ding.mp3')).size, 300);
  /* asked as the timeline names the project's media: the same place */
  assert.deepEqual(await bringIn(part, '../../assets', [file(join(outside(), 'pop.mp3'), 200)], 'copy'), ['../../assets/pop.mp3']);
  assert.equal((await importFile(part, 'assets/chime.mp3', Readable.from([Buffer.alloc(100, 1)]))).path, '../../assets/chime.mp3');
  assert.deepEqual((await listFiles(root)).files.map((f) => f.path).sort(), ['assets/chime.mp3', 'assets/ding.mp3', 'assets/pop.mp3']);
  /* ordinary imports leave the timeline's own assets/ untouched */
  assert.equal(statSync(join(part, 'assets'), { throwIfNoEntry: false }), undefined);
});

test('a timeline can collect its project’s linked media under the path shown in Media', async (t) => {
  const root = project(), disk = outside();
  t.after(() => { for (const dir of [root, disk]) rmSync(dir, { recursive: true, force: true }); });
  mkdirSync(join(root, '.openfilm'));
  writeFileSync(join(root, '.openfilm', 'id'), 'project');
  const part = join(root, 'timelines', 'Short');
  mkdirSync(part, { recursive: true });
  const sounds = join(disk, '音效库');
  mkdirSync(sounds);
  const original = file(join(sounds, 'Click.wav'), 100);
  const [folder] = await bringIn(part, 'assets', [sounds], 'link');
  assert.equal(folder, '../../assets/音效库');
  assert.equal(await collect(part, folder), folder);
  assert.ok(lstatSync(join(part, folder)).isDirectory());
  assert.equal(statSync(join(part, folder, 'Click.wav')).size, 100);
  assert.equal(statSync(original).size, 100);

  const refused = { platform: 'win32', makeLink: async () => { throw Object.assign(new Error(), { code: 'EPERM' }); } };
  const [alias] = await bringIn(part, 'assets', [original], 'link', refused);
  assert.equal(alias, '../../assets/Click.wav');
  assert.equal(await collect(part, alias), alias);
  assert.ok(lstatSync(join(part, alias)).isFile());
  assert.equal(statSync(join(part, alias)).size, 100);
});
