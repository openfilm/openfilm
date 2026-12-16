import assert from 'node:assert/strict';
import { execFile } from 'node:child_process';
import { mkdtemp, mkdir, readFile, readdir, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { setTimeout as delay } from 'node:timers/promises';
import test from 'node:test';
import { fileURLToPath } from 'node:url';
import { promisify } from 'node:util';
import { heicPicture, heicScript } from './heic-picture.mjs';
import { folderServer } from './folder-server.mjs';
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

test('Mac HEIC refreshes a truncated PNG without changing the original', mac, async (t) => {
  const root = await mkdtemp(join(tmpdir(), 'of-heic-cache-'));
  t.after(() => rm(root, { recursive: true, force: true }));
  const png = join(root, 'source.png'), src = join(root, 'input.heic');
  await writeFile(png, fixture);
  await run('/usr/bin/sips', ['-s', 'format', 'heic', png, '--out', src]);
  const original = await readFile(src), picture = await heicPicture(root, src);
  const intact = await readFile(picture);
  for (const part of [intact.subarray(0, 13), intact.subarray(0, -12)]) {
    await writeFile(picture, part);
    assert.equal(await heicPicture(root, src), picture);
    assert.deepEqual(await readFile(picture), intact);
  }
  assert.deepEqual(await readFile(src), original);
});

test('Mac HEIC preparation distinguishes a full cache volume from an invalid source', mac, async (t) => {
  const root = await mkdtemp(join(tmpdir(), 'of-heic-space-'));
  t.after(() => rm(root, { recursive: true, force: true }));
  for (const [name, code, expected] of [['test.HEIC', 'ENOSPC', 507], ['test.heif', 'EIO', 500], ['test.mov', 'ENOSPC', 500]]) {
    await writeFile(join(root, name), 'test');
    const serve = folderServer(root, { prepare: async () => { throw Object.assign(new Error('test'), { code }); } });
    const status = await new Promise((resolve) => {
      assert.ok(serve({ method: 'HEAD' }, { writeHead: (status) => ({ end: () => resolve(status) }) }, '/' + name));
    });
    assert.equal(status, expected);
  }
});

test('Mac HEIC preserves color edges when mirroring and rotating a portrait into place', mac, async (t) => {
  const root = await mkdtemp(join(tmpdir(), 'of-portrait-'));
  t.after(() => rm(root, { recursive: true, force: true }));
  // Synthetic 160 x 96 red/blue halves with a green corner, EXIF 7. A misplaced chroma sample changes the seam.
  const input = join(root, 'photo.heic');
  await writeFile(input, Buffer.from('AAAAJGZ0eXBoZWljAAAAAG1pZjFNaVBybWlhZk1pSEJoZWljAAABjW1ldGEAAAAAAAAAIWhkbHIAAAAAAAAAAHBpY3QAAAAAAAAAAAAAAAAAAAAAJGRpbmYAAAAcZHJlZgAAAAAAAAABAAAADHVybCAAAAABAAAADnBpdG0AAAAAAAEAAAAjaWluZgAAAAAAAQAAABVpbmZlAgAAAAABAABodmMxAAAAAO1pcHJwAAAAy2lwY28AAAATY29scm5jbHgAAgACAAaAAAAADGNsbGkAywBAAAAAFGlzcGUAAAAAAAAAoAAAAGAAAAAJaXJvdAEAAAAJaW1pcgEAAAAQcGl4aQAAAAADCAgIAAAAbmh2Y0MBA3AAAACwAAAAAAAe8AD8/fj4AAALA6AAAQAXQAEMAf//A3AAAAMAsAAAAwAAAwAecCShAAEAIEIBAQNwAAADALAAAAMAAAMAHqAUIGFiHuRZVNwICBgCogABAAlEAcBhcshEU2QAAAAaaXBtYQAAAAAAAAABAAEHgQIDBoeEhQAAAB5pbG9jAAAAAEQAAAEAAQAAAAEAAAHBAAAAWQAAAAFtZGF0AAAAAAAAAGkAAABVKAGvs1rMRoF8xfqpX//tlP//xNX9X//JYfI+YgZ/84VXftFP/zmeQ+T9i/3h8dr5AkI/QCD5w//nu8w5bE7+vSgi9hX4K2nHtSKZgbWoSlMp+imRXA==', 'base64'));
  const actual = await heicPicture(root, input);
  // sips applies orientation when writing BMP. Read its rows directly, ignoring alpha and row padding.
  async function rgb(name, path) {
    const out = join(root, name + '.bmp');
    await run('/usr/bin/sips', ['-s', 'format', 'bmp', path, '--out', out]);
    const data = await readFile(out);
    const w = data.readInt32LE(18), h = data.readInt32LE(22), channels = data.readUInt16LE(28) / 8;
    assert.deepEqual([w, Math.abs(h)], [96, 160]);
    assert.ok(channels === 3 || channels === 4);
    const start = data.readUInt32LE(10), stride = Math.ceil(w * channels / 4) * 4;
    const colors = Buffer.alloc(96 * 160 * 3);
    for (let y = 0; y < 160; y++) {
      const row = start + (h < 0 ? y : 159 - y) * stride;
      for (let x = 0; x < w; x++) {
        const offset = row + x * channels;
        data.copy(colors, (y * w + x) * 3, offset, offset + 3);
      }
    }
    return colors;
  }
  const reference = await rgb('reference', input), picture = await rgb('result', actual);
  assert.ok(picture.every((value, i) => Math.abs(value - reference[i]) <= 8), 'color change along a mirrored edge');
});

test('inside the desktop app osascript is handed the copy of the script unpacked beside app.asar', mac, () => {
  const inApp = 'file:///Applications/OpenFilm.app/Contents/Resources/app.asar/node_modules/openfilm/src/heic-picture.mjs';
  assert.equal(heicScript(inApp), '/Applications/OpenFilm.app/Contents/Resources/app.asar.unpacked/node_modules/openfilm/src/heic-picture.jxa');
  assert.equal(heicScript(), fileURLToPath(new URL('./heic-picture.jxa', import.meta.url)));   // from source: the file itself
});
