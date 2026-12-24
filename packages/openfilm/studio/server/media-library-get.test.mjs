import { test, beforeEach, afterEach } from 'node:test';
import assert from 'node:assert/strict';
import { existsSync, mkdirSync, mkdtempSync, realpathSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { basename, join } from 'node:path';
import { fingerprint } from '../../src/media-fingerprint.mjs';
import { scanProject } from './media-index.mjs';
import { placeOf } from './media-library.mjs';
import { bringIn } from './files.mjs';
import { myMediaGet, myMediaVerb } from './media-library-get.mjs';
import { noteMade } from './media-made.mjs';
import { createProject } from './projects.mjs';
import { changeBrand, keepBrand } from './brands.mjs';
import { changeRole, keepRole } from './roles.mjs';

const KEYS = ['OPENFILM_HOME', 'OPENFILM_SHARED_HOME', 'OPENFILM_LIBRARY'];
let before;
beforeEach(() => {
  before = Object.fromEntries(KEYS.map((k) => [k, process.env[k]]));
  const base = realpathSync(mkdtempSync(join(tmpdir(), 'of-my-media-')));
  process.env.OPENFILM_HOME = join(base, 'home');
  delete process.env.OPENFILM_SHARED_HOME;
  process.env.OPENFILM_LIBRARY = join(base, 'Projects');
});
afterEach(() => {
  for (const k of KEYS) { if (before[k] === undefined) delete process.env[k]; else process.env[k] = before[k]; }
});

function media(path, seed, size = 80_000) {
  const bytes = Buffer.alloc(size);
  for (let i = 0; i < size; i++) bytes[i] = (i * 7 + seed * 13 + (i >> 9)) & 255;
  mkdirSync(join(path, '..'), { recursive: true });
  writeFileSync(path, bytes);
  return path;
}

test('an agent finds the person\'s own media by words, sees what each is, and brings one into the film', async () => {
  const folder = realpathSync(mkdtempSync(join(tmpdir(), 'of-my-media-folder-')));
  media(join(folder, 'beach', 'Sunrise 01.mp4'), 1);
  media(join(folder, 'beach', 'waves.mov'), 2);
  /* a folder of this computer linked into Saved, where it is kept */
  const lib = (await placeOf('saved')).root;
  await bringIn(lib, '', [folder], 'link', { anywhere: true });
  /* a project's own media is the project's: not found */
  const other = await createProject('Seaside');
  media(join(other.path, 'assets', 'image', 'fox.png'), 3);
  await noteMade(other.path, { verb: 'image', args: { out: 'fox', prompt: 'a red fox at dawn' }, paths: [], via: 'fal', by: 'fal.ai', files: ['assets/image/fox.png'] });
  await scanProject(other.path);
  /* what the person kept in Saved to use in every film */
  media(join((await placeOf('saved')).root, 'brand', 'logo.png'), 4);
  const film = await createProject('New film');

  const all = await myMediaGet({}, film.path);
  assert.equal(all.code, 0);
  assert.match(all.lines[0], /^3 in the person's media library, what is kept in Saved first, then the newest:/);
  assert.match(all.lines.join('\n'), /1\. logo\.png[^]*in Saved \/ brand, kept by the person to use in every film/);
  const sunrise = await myMediaGet({ prompt: 'sunrise' }, film.path);
  const id = (await fingerprint(join(folder, 'beach', 'Sunrise 01.mp4'))).slice(3);
  assert.deepEqual(sunrise.lines.slice(2, 6), [
    ` 1. Sunrise 01.mp4   video · 80 KB · ${new Date().toISOString().slice(0, 10)}`,
    `    id ${id}`, `    in Saved / ${basename(folder)} / beach, kept by the person to use in every film`, '    not used in any project yet',
  ]);
  assert.match((await myMediaGet({ prompt: 'dawn' }, film.path)).lines[0], /^Nothing in the person's media library for “dawn”/);
  assert.match((await myMediaGet({ kind: 'video', n: '1' }, film.path)).lines[0], /^1 of 2 in the person's media library \(video\)/);
  assert.match((await myMediaGet({ prompt: 'elephant' }, film.path)).lines[0], /^Nothing in the person's media library for “elephant”/);

  const taken = await myMediaGet({ take: id }, film.path);
  assert.deepEqual(taken, { code: 0, lines: ['In the project as assets/Sunrise 01.mp4: use it by that path.'] });
  assert.ok(existsSync(join(film.path, 'assets', 'Sunrise 01.mp4')));
  assert.match((await myMediaGet({ prompt: 'sunrise' }, film.path)).lines.join('\n'), /used in: New film/);
  assert.equal((await myMediaGet({ take: '0'.repeat(32) }, film.path)).code, 1);
});

test('a wrong option says what it takes; taking needs the film\'s folder', async () => {
  assert.match((await myMediaGet({ colour: 'red' }, null)).lines[0], /there is no --colour; it takes --prompt, --kind, --limit, --take/);
  assert.equal((await myMediaGet({ kind: 'page' }, null)).code, 2);
  assert.equal((await myMediaGet({ limit: '900' }, null)).code, 2);
  assert.equal((await myMediaGet({ liked: true }, null)).code, 2);
  assert.match((await myMediaGet({ take: 'abc' }, null)).lines[0], /run it in the project's folder/);
  assert.equal(myMediaVerb().verb, 'my-media');
});

test('an agent finds whom the person means by a name, and is told how that one is kept the same', async () => {
  const film = await createProject('New film');
  const pictures = realpathSync(mkdtempSync(join(tmpdir(), 'of-my-media-roles-')));
  const face = media(join(pictures, 'face.png'), 5);
  const role = await keepRole({ name: '小满', about: '二十出头，棕色长发', real: true, paths: [face, media(join(pictures, 'b.jpg'), 6)], voice: { key: 'voice:doubao/zh_female_1', name: '邻家女孩' } });
  await keepRole({ name: 'Clay speaker', kind: 'object', about: 'terracotta, like a pebble', paths: [face] });
  const named = await myMediaGet({ prompt: '小满在海边散步' }, film.path);
  assert.match(named.lines.join('\n'), new RegExp(`小满   a person, 2 pictures\n    id role:${role.id}\n    looks: "二十出头，棕色长发"\n    speaks with: 邻家女孩 \\(--voice zh_female_1 --via doubao\\)`));
  assert.doesNotMatch(named.lines.join('\n'), /Clay|Nothing/);
  assert.match((await myMediaGet({ kind: 'role' }, film.path)).lines.join('\n'), /Clay speaker   a thing, 1 picture\n[\s\S]*小满/);
  assert.match((await myMediaGet({ kind: 'role', prompt: 'nobody' }, film.path)).lines[0], /keeps no role for “nobody”/);
  assert.doesNotMatch((await myMediaGet({ kind: 'image', prompt: '小满' }, film.path)).lines.join('\n'), /role:/, 'a picture asked for is a picture');
  const taken = await myMediaGet({ take: `role:${role.id}` }, film.path);
  assert.equal(taken.code, 0);
  assert.equal(taken.lines[0], '小满 (a person) is in the project: assets/characters/小满/小满-face.png, assets/characters/小满/小满-other.jpg');
  assert.ok(existsSync(join(film.path, 'assets/characters/小满/小满-face.png')));
  assert.match(taken.lines.join('\n'), /someone real/);
  assert.match(taken.lines.join('\n'), /openfilm media get tts --voice zh_female_1 --via doubao/);
  /* taken again, it is the same pictures; its own voice is asked for by its name here */
  await changeRole(role.id, { voice: { key: 'my:abc-1', name: 'Mine' }, real: false });
  const again = await myMediaGet({ take: `role:${role.id}` }, film.path);
  assert.equal(again.lines[0], taken.lines[0]);
  assert.match(again.lines.join('\n'), /tts --voice my:abc-1`/);
  assert.doesNotMatch(again.lines.join('\n'), /someone real/);
  assert.equal((await myMediaGet({ take: 'role:../../etc' }, film.path)).code, 1);
});

test('a brand of theirs is put in a film with all that a film of it keeps to', async () => {
  const film = await createProject('Opening day');
  assert.match((await myMediaGet({ kind: 'brand' }, film.path)).lines[0], /keeps no brand yet/);
  const { brand } = await keepBrand({ name: '山野咖啡' });
  await keepBrand({ name: 'Northpeak' });
  await changeBrand(brand.id, { inks: [{ hex: '#1f3b2d' }] });
  const all = (await myMediaGet({ kind: 'brand' }, film.path)).lines.join('\n');
  assert.match(all, new RegExp(`- 山野咖啡   \\(new films wear it, unless they say otherwise\\)\n    id brand:${brand.id}\n  - Northpeak\n`));
  assert.doesNotMatch((await myMediaGet({ kind: 'brand', prompt: '给山野咖啡做一条' }, film.path)).lines.join('\n'), /Northpeak/);
  const taken = await myMediaGet({ take: `brand:${brand.id}` }, film.path);
  assert.equal(taken.code, 0);
  assert.equal(taken.lines[0], 'The brand 山野咖啡 is in the project: assets/brand/山野咖啡/opening.html, assets/brand/山野咖啡/ending.html, assets/brand/山野咖啡/corner.html, assets/brand/山野咖啡/name.html');
  assert.match(taken.lines.join('\n'), /It opens with `assets\/brand\/山野咖啡\/opening\.html` \(2\.5 s\)/);
  assert.ok(existsSync(join(film.path, 'assets/brand/山野咖啡/BRAND.md')));
  assert.equal((await myMediaGet({ take: 'brand:nobody' }, film.path)).code, 1);
});
