// @ts-check
import test from 'node:test';
import assert from 'node:assert/strict';
import { execFileSync } from 'node:child_process';
import { mkdtemp, mkdir, rename, rm, stat, utimes, writeFile, readFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';

const home = await mkdtemp(join(tmpdir(), 'openfilm-facts-'));
process.env.OPENFILM_SHARED_HOME = join(home, 'shared');
process.env.OPENFILM_SAVED = join(home, 'saved');
await mkdir(join(home, 'saved'), { recursive: true });
const { mediaFacts, readExif } = await import('./media-facts.mjs');
const { keepFact, keptFacts, libraryFacts } = await import('./library-facts.mjs');
/* what is kept beside the files may be written a moment longer */
test.after(() => rm(home, { recursive: true, force: true, maxRetries: 10, retryDelay: 100 }));

const ffmpeg = (/** @type {string[]} */ ...args) => execFileSync('ffmpeg', ['-v', 'error', '-y', ...args]);
const at = (/** @type {string} */ name) => join(home, 'saved', name);

/** A JPEG with an Exif: which way up, when, with what. */
function withExif(/** @type {Buffer} */ jpeg, /** @type {number} */ turn, /** @type {string} */ taken, /** @type {string} */ zone) {
  const strings = [['Apple\0', 0x010f], ['Apple iPhone 17 Pro\0', 0x0110]];
  const tiff = Buffer.alloc(400);
  tiff.write('MM', 0, 'latin1'); tiff.writeUInt16BE(42, 2); tiff.writeUInt32BE(8, 4);
  let data = 200;
  const text = (/** @type {number} */ entry, /** @type {number} */ tag, /** @type {string} */ words) => {
    tiff.writeUInt16BE(tag, entry); tiff.writeUInt16BE(2, entry + 2); tiff.writeUInt32BE(words.length, entry + 4);
    tiff.writeUInt32BE(data, entry + 8); tiff.write(words, data, 'latin1'); data += words.length + 1;
  };
  tiff.writeUInt16BE(4, 8);
  text(10, 0x010f, strings[0][0]); text(22, 0x0110, strings[1][0]);
  tiff.writeUInt16BE(0x0112, 34); tiff.writeUInt16BE(3, 36); tiff.writeUInt32BE(1, 38); tiff.writeUInt16BE(turn, 42);
  tiff.writeUInt16BE(0x8769, 46); tiff.writeUInt16BE(4, 48); tiff.writeUInt32BE(1, 50); tiff.writeUInt32BE(100, 54);
  tiff.writeUInt16BE(2, 100);
  text(102, 0x9003, `${taken}\0`); text(114, 0x9011, `${zone}\0`);
  const body = Buffer.concat([Buffer.from('Exif\0\0', 'latin1'), tiff]);
  const head = Buffer.from([0xff, 0xe1, 0, 0]);
  head.writeUInt16BE(body.length + 2, 2);
  return Buffer.concat([jpeg.subarray(0, 2), head, body, jpeg.subarray(2)]);
}

test('a photograph says its size as it is shown, when it was taken and with what', async () => {
  ffmpeg('-f', 'lavfi', '-i', 'color=red:s=64x48', '-frames:v', '1', at('flat.jpg'));
  assert.deepEqual(await mediaFacts(at('flat.jpg')), { w: 64, h: 48 });
  await writeFile(at('upright.jpg'), withExif(await readFile(at('flat.jpg')), 6, '2026:12:20 09:41:07', '+08:00'));
  assert.deepEqual(await mediaFacts(at('upright.jpg')), { w: 48, h: 64, t: Date.UTC(2026, 11, 20, 1, 41, 7), by: 'Apple iPhone 17 Pro' });
  assert.deepEqual(readExif(Buffer.from('nothing of the kind')), { turn: 1 });
});

test('a PNG, a WebP, a GIF and a WAV by their headers', async () => {
  /* a WebP's header by hand: not every ffmpeg writes one */
  const webp = Buffer.alloc(40);
  webp.write('RIFF', 0, 'latin1'); webp.writeUInt32LE(32, 4); webp.write('WEBPVP8X', 8, 'latin1'); webp.writeUInt32LE(10, 16);
  webp.writeUIntLE(79, 24, 3); webp.writeUIntLE(49, 27, 3);
  await writeFile(at('w.webp'), webp);
  for (const name of ['p.png', 'w.webp', 'g.gif']) {
    if (name !== 'w.webp') ffmpeg('-f', 'lavfi', '-i', 'color=blue:s=80x50', '-frames:v', '1', at(name));
    const { w, h } = /** @type {{ w: number, h: number }} */ (await mediaFacts(at(name)));
    assert.deepEqual([name, w, h], [name, 80, 50]);
  }
  ffmpeg('-f', 'lavfi', '-i', 'sine=d=1.5:r=8000', at('s.wav'));
  assert.deepEqual(await mediaFacts(at('s.wav')), { d: 1500 });
});

test('an iPhone\'s photograph (HEIC), by its first picture and its Exif', { skip: process.platform !== 'darwin' }, async () => {
  execFileSync('sips', ['-s', 'format', 'heic', at('upright.jpg'), '--out', at('phone.heic')], { stdio: 'ignore' });
  const facts = await mediaFacts(at('phone.heic'));
  assert.deepEqual([facts?.w, facts?.h, facts?.t, facts?.by], [48, 64, Date.UTC(2026, 11, 20, 1, 41, 7), 'Apple iPhone 17 Pro']);
});

test('a film by its header, wherever that is in the file, and turned as its track says', async () => {
  for (const [name, more] of /** @type {[string, string[]][]} */ ([['end.mp4', []], ['start.mov', ['-movflags', '+faststart']]])) {
    ffmpeg('-f', 'lavfi', '-i', 'color=green:s=96x54:d=2:r=10', '-metadata', 'creation_time=2026-12-16T02:00:00Z', ...more, at(name));
    assert.deepEqual(await mediaFacts(at(name)), { w: 96, h: 54, d: 2000, t: Date.UTC(2026, 11, 16, 2), utc: true });
  }
  ffmpeg('-display_rotation', '90', '-i', at('end.mp4'), '-c', 'copy', at('turned.mp4'));
  const { w, h } = /** @type {{ w: number, h: number }} */ (await mediaFacts(at('turned.mp4')));
  assert.deepEqual([w, h], [54, 96]);
});

test('what is no picture, film or sound says nothing, and does not throw', async () => {
  await writeFile(at('words.txt'), 'a plan for the day, longer than a header');
  assert.equal(await mediaFacts(at('words.txt')), null);
  await writeFile(at('cut.jpg'), (await readFile(at('flat.jpg'))).subarray(0, 40));
  assert.equal(await mediaFacts(at('cut.jpg')), null);
  await writeFile(at('tiny.jpg'), 'x');
  assert.deepEqual(await mediaFacts(at('tiny.jpg')), {});
});

const listed = async (/** @type {string} */ name, /** @type {string} */ kind) => { const info = await stat(at(name)); return { path: `saved/${name}`, kind, size: info.size, mtime: Math.round(info.mtimeMs) }; };

test('the library knows its files at once, reads a changed one again and forgets nothing it was not asked', async () => {
  const taken = new Date('2026-12-16T10:00:00+08:00');
  /* written in the camera's own time and called universal: the file's own time is the true one */
  ffmpeg('-f', 'lavfi', '-i', 'color=green:s=96x54:d=2:r=10', '-metadata', 'creation_time=2026-12-16T10:00:00Z', at('camera.mp4'));
  await utimes(at('camera.mp4'), taken, taken);
  const files = [await listed('flat.jpg', 'image'), await listed('camera.mp4', 'video'), await listed('s.wav', 'audio'), await listed('words.txt', 'other')];
  const first = await libraryFacts(files, 4000);
  assert.equal(first.left, 0);
  assert.deepEqual(first.facts, { 'saved/flat.jpg': [64, 48], 'saved/camera.mp4': [96, 54, 2000, taken.getTime()], 'saved/s.wav': [null, null, 1500] });
  ffmpeg('-f', 'lavfi', '-i', 'color=red:s=100x40', '-frames:v', '1', at('flat.jpg'));
  const again = await libraryFacts([await listed('flat.jpg', 'image')], 4000);
  assert.deepEqual(again, { facts: { 'saved/flat.jpg': [100, 40] }, left: 0 });
  await new Promise((done) => setTimeout(done, 1900));
  const kept = JSON.parse(await readFile(at('.openfilm-facts.json'), 'utf8'));
  assert.deepEqual(Object.keys(kept.files).sort(), ['saved/camera.mp4', 'saved/flat.jpg', 'saved/s.wav']);
});

test('what is known of a file goes with it when it is moved or named anew: it is not read again', async () => {
  await mkdir(at('Trip'), { recursive: true });
  ffmpeg('-f', 'lavfi', '-i', 'color=green:s=96x54', '-frames:v', '1', at('IMG_0001.jpg'));
  await utimes(at('IMG_0001.jpg'), new Date(2026, 0, 2), new Date(2026, 0, 2));
  const file = async (/** @type {string} */ name) => { const { size, mtimeMs } = await stat(at(name)); return { path: `saved/${name}`, kind: 'image', size, mtime: mtimeMs }; };
  const first = await file('IMG_0001.jpg');
  await libraryFacts([first], 5000);
  keepFact(first, { t: 1234, f: 'its print' });
  await rename(at('IMG_0001.jpg'), at('Trip/Meadow.jpg'));
  const now = await file('Trip/Meadow.jpg');
  assert.deepEqual(await libraryFacts([now]), { facts: { 'saved/Trip/Meadow.jpg': [96, 54, null, 1234] }, left: 0 });
  assert.equal((await keptFacts([now])).get('saved/Trip/Meadow.jpg')?.f, 'its print');
  /* another file where it was is read for itself */
  ffmpeg('-f', 'lavfi', '-i', 'color=red:s=32x32', '-frames:v', '1', at('IMG_0001.jpg'));
  const other = await file('IMG_0001.jpg');
  assert.equal((await libraryFacts([now, other])).left, 1);
  assert.deepEqual((await libraryFacts([now, other], 5000)).facts['saved/IMG_0001.jpg'], [32, 32]);
});
