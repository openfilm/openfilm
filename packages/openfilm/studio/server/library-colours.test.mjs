// @ts-check
/* What colours one's pictures are made of (library-colours.mjs): what each is called, what a picture is of, and found by
   its colour in the search. */
import { test, after } from 'node:test';
import assert from 'node:assert/strict';
import { execFileSync, spawnSync } from 'node:child_process';
import { mkdirSync, mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';

const home = mkdtempSync(join(tmpdir(), 'of-colours-'));
for (const name of ['HOME', 'SHARED_HOME', 'LIBRARY', 'SAVED', 'TRASH_DIR', 'LIBRARY_CACHE']) process.env[`OPENFILM_${name}`] = join(home, name.toLowerCase());
const { coloursOfFile, libraryColours, tonesOf, toneOf } = await import('./library-colours.mjs');
const { libraryFacts } = await import('./library-facts.mjs');
const { librarySays } = await import('./library-words.mjs');
const { catalogListing } = await import('./asset-library.mjs');
after(() => rmSync(home, { recursive: true, force: true, maxRetries: 5, retryDelay: 100 }));
const skip = spawnSync('ffmpeg', ['-version']).status === 0 ? false : 'no ffmpeg';

test('a colour is called what people call it', () => {
  const called = {
    red: ['#c81414', '#8c1020', '#e23b2e'], orange: ['#f08a24', '#d9813a'], yellow: ['#f5d21f', '#f2e35a'], green: ['#3f7a2c', '#8fa03a', '#1d3d1a'], teal: ['#2fa8a0'],
    blue: ['#1f5fbf', '#9db4d2', '#17307a'], purple: ['#7a2fb0'], pink: ['#e79ab8', '#e0288a'], brown: ['#6b4426', '#b9a37e'], black: ['#0c0c0e', '#1b1a1e'], grey: ['#8a8a8c', '#5b5e60'], white: ['#ffffff', '#f1efe9'],
  };
  for (const [name, all] of Object.entries(called)) for (const hex of all) assert.equal(toneOf(hex), name, hex);
});

test('a picture is of a colour there is a good part of; of what is in nearly every picture, once it is nearly all', () => {
  assert.deepEqual(tonesOf([['#1f5fbf', 12, 'blue'], ['#9db4d2', 11, 'blue'], ['#8a8a8c', 40, 'grey'], ['#c81414', 9, 'red']]), ['blue']);
  assert.deepEqual(tonesOf([['#0c0c0e', 62, 'black'], ['#c81414', 24, 'red']]), ['black', 'red']);
  assert.deepEqual(tonesOf([['#6b4426', 30, 'brown'], ['#8a8a8c', 30, 'grey']]), []);
});

test('each is told once, behind the page, and found by its colour as it is called in each language', { skip, timeout: 60_000 }, async () => {
  const saved = join(home, 'saved');
  mkdirSync(join(saved, 'Trip'), { recursive: true });
  const draw = (/** @type {string} */ name, /** @type {string[]} */ from) => execFileSync('ffmpeg', ['-v', 'error', ...from, '-frames:v', '1', '-update', '1', join(saved, 'Trip', name)]);
  draw('one.jpg', ['-f', 'lavfi', '-i', 'color=c=0x2a62c8:size=320x240']);
  draw('two.jpg', ['-f', 'lavfi', '-i', 'color=c=0xc81414:size=320x240', '-vf', 'drawbox=0:0:120:240:white:fill']);
  /* a mark on nothing: what is clear is of no colour */
  draw('mark.png', ['-f', 'lavfi', '-i', 'color=c=0x3f7a2c:size=320x240,format=rgba', '-vf', "geq=r='r(X,Y)':g='g(X,Y)':b='b(X,Y)':a='if(lt(X,60),255,0)'"]);
  execFileSync('ffmpeg', ['-v', 'error', '-f', 'lavfi', '-i', 'color=c=0x2a62c8:size=320x180:rate=10:duration=3', '-pix_fmt', 'yuv420p', join(saved, 'Trip', 'sea.mp4')]);
  const files = (await catalogListing('saved', 'all')).files;
  await libraryFacts(files, 10_000);
  /* one of them is told at once, before the others */
  assert.deepEqual((await coloursOfFile(files.find((file) => file.path.endsWith('two.jpg'))))?.is, ['red']);
  let now = await libraryColours(files);
  assert.equal(now.left, 3);
  for (const end = Date.now() + 40_000; now.left && Date.now() < end;) { await new Promise((done) => setTimeout(done, 60)); now = await libraryColours(files); }
  assert.equal(now.left, 0);
  assert.deepEqual(Object.fromEntries(Object.entries(now.files).map(([path, one]) => [path.split('/').at(-1), one.is])), { 'one.jpg': ['blue'], 'two.jpg': ['red'], 'mark.png': ['green'], 'sea.mp4': ['blue'] });
  assert.equal(now.files['saved/Trip/one.jpg'].made.length, 1);
  assert.equal(now.files['saved/Trip/one.jpg'].made[0][1], 100);
  const found = async (/** @type {string} */ q, /** @type {string} */ lang) => (await librarySays(q, lang)).shown.map((one) => one.path.split('/').at(-1)).sort();
  assert.deepEqual(await found('蓝色', 'zh-CN'), ['one.jpg', 'sea.mp4']);
  assert.deepEqual(await found('红色的', 'zh-CN'), ['two.jpg']);
  assert.deepEqual(await found('green', 'en'), ['mark.png']);
  assert.deepEqual(await found('青い', 'ja'), ['one.jpg', 'sea.mp4']);
  assert.deepEqual(await found('파란색', 'ko'), ['one.jpg', 'sea.mp4']);
  assert.deepEqual(await found('rojo', 'es'), ['two.jpg']);
  assert.deepEqual(await found('color', 'en'), []);
  /* a clip is of its colour all along: no moment of it is meant */
  assert.deepEqual((await librarySays('蓝色', 'zh-CN')).shown.find((one) => one.path.endsWith('sea.mp4')), { path: 'saved/Trip/sea.mp4' });
});
