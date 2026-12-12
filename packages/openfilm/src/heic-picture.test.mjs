import assert from 'node:assert/strict';
import { execFile } from 'node:child_process';
import { mkdtemp, mkdir, readFile, readdir, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { setTimeout as delay } from 'node:timers/promises';
import test from 'node:test';
import { promisify } from 'node:util';
import { heicPicture } from './heic-picture.mjs';
import { isStill } from './media-kind.mjs';
const run = promisify(execFile);
const mac = { skip: process.platform !== 'darwin' };
const fixture = Buffer.from('iVBORw0KGgoAAAANSUhEUgAAAEAAAAAgCAYAAACinX6EAAAAfElEQVR4nO3QMQ2AUBTFUEAICpiYcfWDIGYUYAIJXwgLiHjDScjt3qTp2OflHQps63FW/KftJf+6e8mfKvIfyAAdoMkAHaDJAB2gyQAdoMkAHaDJAB2gyQAdoMkAHaDJAB2gyQAdoMkAHaDJAB2gyQAdoMkAHaDJAB2g+QAMcAm+QOxn/QAAAABJRU5ErkJggg==', 'base64'); // 64 × 32, four alpha levels

test('a Mac HEIC is a still, preserving the platform boundary and other picture types', () => {
  assert.equal(isStill('shot.HEIC'), process.platform === 'darwin');
  assert.equal(isStill('still.heif'), process.platform === 'darwin');
  assert.equal(isStill('image.png'), true);
  assert.equal(isStill('.heic'), false);
  assert.equal(isStill('file.heics'), false);
});

test('macOS opens a HEIC primary image once, preserves the source and retries a changed or broken source', mac, async (t) => {
  const dir = await mkdtemp(join(tmpdir(), 'openfilm-heic-test-'));
  t.after(() => rm(dir, { recursive: true, force: true }));
  const png = join(dir, 'input.png'), src = join(dir, 'input.heic');
  await writeFile(png, fixture);
  await run('/usr/bin/sips', ['-s', 'format', 'heic', png, '--out', src]);
  const original = await readFile(src);
  const leave = new AbortController();
  const cancelled = heicPicture(dir, src, leave.signal);
  const checked = assert.rejects(cancelled, { name: 'AbortError' });
  const keeper = heicPicture(dir, src);
  leave.abort();
  const picture = await keeper;
  await checked;
  const decoded = await readFile(picture);
  assert.deepEqual([decoded.readUInt32BE(16), decoded.readUInt32BE(20)], [64, 32]);
  assert.deepEqual(await readFile(src), original);
  assert.equal(await heicPicture(dir, src), picture);
  const folder = join(dir, '.openfilm', 'cache', 'heic');
  assert.equal((await readdir(folder)).length, 1);
  await writeFile(src, 'damaged source');
  await assert.rejects(heicPicture(dir, src));
  assert.equal((await readdir(folder)).length, 1);
  await writeFile(src, original);
  assert.notEqual(await heicPicture(dir, src), picture);
});

test('a queued HEIC decode with no remaining reader never publishes a cache picture', mac, async (t) => {
  const dir = await mkdtemp(join(tmpdir(), 'openfilm-heic-cancel-'));
  t.after(() => rm(dir, { recursive: true, force: true }));
  const png = join(dir, 'input.png'), src = join(dir, 'input.heic');
  await writeFile(png, fixture);
  await run('/usr/bin/sips', ['-s', 'format', 'heic', png, '--out', src]);
  const folder = join(dir, '.openfilm', 'cache', 'heic');
  await mkdir(folder, { recursive: true });
  const first = heicPicture(dir, src);
  // Two distinct sources occupy the two decode lanes.
  const second = join(dir, 'second.heic'), third = join(dir, 'third.heic');
  await Promise.all([writeFile(second, await readFile(src)), writeFile(third, await readFile(src))]);
  const working = heicPicture(dir, second);
  const stop = new AbortController();
  const queued = assert.rejects(heicPicture(dir, third, stop.signal), { name: 'AbortError' });
  await delay(5);
  stop.abort();
  await Promise.all([first, working, queued]);
  assert.equal((await readdir(folder)).length, 2);
});
