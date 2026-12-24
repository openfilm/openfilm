// @ts-check
/* What there is to learn from a clip one liked: its cuts found where they are, its colours, the page it is from. */
import test from 'node:test';
import assert from 'node:assert/strict';
import { execFileSync } from 'node:child_process';
import { mkdir, mkdtemp, readFile, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';

const home = await mkdtemp(join(tmpdir(), 'openfilm-liked-'));
delete process.env.OPENFILM_LIBRARY;
process.env.OPENFILM_HOME = join(home, 'home');
process.env.OPENFILM_SHARED_HOME = join(home, 'shared');
process.env.OPENFILM_SAVED = join(home, 'saved');
await mkdir(join(home, 'saved', 'OpenFilm Inspiration'), { recursive: true });
const { coloursOf, cutsOf, tinyFrames } = await import('./picture-cuts.mjs');
const { cameFrom, carrySource, takenApart, whereFroms } = await import('./library-liked.mjs');
test.after(() => rm(home, { recursive: true, force: true }));

const ffmpeg = (/** @type {string[]} */ ...args) => execFileSync('ffmpeg', ['-v', 'error', '-y', ...args]);
/** A clip of these pieces one after the other, each a moving picture of its own. @param {string} to @param {[source: string, seconds: number][]} pieces @param {string} [after] */
const clip = (to, pieces, after = 'null') => ffmpeg(...pieces.flatMap(([source, s]) => ['-f', 'lavfi', '-t', String(s), '-i', source]),
  '-filter_complex', `${pieces.map((_, i) => `[${i}:v]scale=320:180,setsar=1,fps=25,format=yuv420p[p${i}]`).join(';')};${pieces.map((_, i) => `[p${i}]`).join('')}concat=n=${pieces.length}:v=1:a=0,${after}[out]`, '-map', '[out]', '-c:v', 'libx264', '-preset', 'ultrafast', to);
const MOVES = ['mandelbrot=s=320x180:r=25', 'testsrc2=s=320x180:r=25', 'gradients=s=320x180:r=25:c0=orange:c1=navy:x0=0:y0=0:x1=319:y1=179:speed=0.02:seed=1', 'life=s=320x180:r=25:mold=10:ratio=0.1:death_color=#203040:life_color=#e0c080'];

test('the shots of a clip begin where it was cut', async () => {
  const lengths = [1.2, 0.6, 2, 0.8, 1.4];
  const file = join(home, 'cut.mp4');
  clip(file, lengths.map((s, i) => [MOVES[[0, 1, 2, 0, 1][i]], s]));
  const cuts = cutsOf(await tinyFrames(file));
  assert.equal(cuts.length, lengths.length - 1, `found ${cuts}`);
  let at = 0;
  lengths.slice(0, -1).forEach((s, i) => { at += s * 1000; assert.ok(Math.abs(cuts[i] - at) <= 80, `${cuts[i]} for ${at}`); });
});

test('one take has none, moving or flickering', async () => {
  const moving = join(home, 'one.mp4');
  clip(moving, [[MOVES[0], 4]]);
  assert.deepEqual(cutsOf(await tinyFrames(moving)), []);
  const flash = join(home, 'flash.mp4');
  /* light twice over it, as from a lamp; so much that it burns the picture out; the light gone for a moment */
  for (const light of ["0.35*(between(t,1,1.08)+between(t,2.4,2.48))", "0.8*(between(t,1,1.08)+between(t,2.4,2.48))", "-0.4*(between(t,1,1.12)+between(t,2.4,2.44))"]) {
    for (const ends of ['x0=0:y0=0:x1=319:y1=179', 'x0=126:y0=17:x1=223:y1=106', 'x0=237:y0=94:x1=64:y1=19']) {
      clip(flash, [[`gradients=s=320x180:r=25:c0=orange:c1=navy:${ends}:speed=0.02:seed=1`, 3]], `eq=brightness='${light}':eval=frame`);
      assert.deepEqual(cutsOf(await tinyFrames(flash)), [], `${light} over ${ends}`);
    }
  }
});

test('its colours: the ones there is most of, a colour before a grey, near ones as one', () => {
  const rgb = [...Array(60).fill([20, 60, 200]), ...Array(12).fill([24, 62, 205]), ...Array(50).fill([128, 128, 128]), ...Array(30).fill([230, 120, 20])].flat();
  const colours = coloursOf(Uint8Array.from(rgb));
  assert.deepEqual(colours.map((one) => one.slice(0, 2)), ['#1', '#e', '#8'], colours.join());
  assert.equal(coloursOf(new Uint8Array(0)).length, 0);
});

/** A binary property list that is a list of these words, as macOS writes one. @param {string[]} words */
function plist(words) {
  const parts = [Buffer.from('bplist00', 'latin1')];
  const offsets = [8];
  let at = 8;
  const push = (/** @type {Buffer} */ part) => { parts.push(part); at += part.length; };
  push(Buffer.from([0xa0 | words.length, ...words.map((_, i) => i + 1)]));
  for (const word of words) {
    offsets.push(at);
    const plain = /^[\x20-\x7e]*$/.test(word);
    const body = plain ? Buffer.from(word, 'latin1') : Buffer.from(word, 'utf16le').swap16();
    const kind = plain ? 0x50 : 0x60;
    push(word.length < 15 ? Buffer.from([kind | word.length]) : Buffer.from([kind | 15, 0x10, word.length]));
    push(body);
  }
  const table = at;
  push(Buffer.from(offsets));
  const tail = Buffer.alloc(32);
  tail[6] = 1; tail[7] = 1;
  tail.writeBigUInt64BE(BigInt(offsets.length), 8); tail.writeBigUInt64BE(0n, 16); tail.writeBigUInt64BE(BigInt(table), 24);
  push(tail);
  return Buffer.concat(parts);
}

test('where a browser saved it from is read as macOS keeps it', () => {
  const words = ['https://cdn.example.com/a.mp4', 'https://www.example.com/watch?v=1', '雨夜'];
  assert.deepEqual(whereFroms(plist(words)), words);
  assert.deepEqual(whereFroms(Buffer.from('no list')), []);
  assert.deepEqual(whereFroms(Buffer.concat([Buffer.from('bplist00'), Buffer.alloc(60, 0xff)])), []);
});

test('a copy that lost where it was saved from gets it again', { skip: process.platform !== 'darwin' }, async () => {
  const [from, to] = [join(home, 'saved from.txt'), join(home, 'a copy.txt')];
  await writeFile(from, 'x');
  execFileSync('xattr', ['-wx', 'com.apple.metadata:kMDItemWhereFroms', plist(['https://www.example.com/a.jpg', 'https://www.example.com/a']).toString('hex'), from]);
  await writeFile(to, 'x');
  await carrySource(from, to);
  assert.equal(await cameFrom(to), 'https://www.example.com/a');
});

test('a clip of the library is taken apart once, and what was found is kept', async () => {
  const path = 'saved/OpenFilm Inspiration/one.mp4';
  const file = join(home, path);
  clip(file, [[MOVES[1], 1], [MOVES[2], 1.5]]);
  if (process.platform === 'darwin') execFileSync('xattr', ['-wx', 'com.apple.metadata:kMDItemWhereFroms', plist(['https://cdn.example.com/a.mp4', 'https://www.example.com/watch?v=1']).toString('hex'), file]);
  const look = await takenApart(path);
  assert.equal(look.shots?.length, 2, JSON.stringify(look));
  assert.equal(look.shots?.[0], 0);
  assert.ok(Math.abs((look.length ?? 0) - 2500) < 120, `${look.length}`);
  assert.ok(look.colors.length >= 3 && look.colors.every((one) => /^#[0-9a-f]{6}$/.test(one)), look.colors.join());
  if (process.platform === 'darwin') assert.equal(look.from, 'https://www.example.com/watch?v=1');
  assert.deepEqual(await takenApart(path), look);
  await new Promise((done) => setTimeout(done, 1800));
  const kept = JSON.parse(await readFile(join(home, 'saved', '.openfilm-facts.json'), 'utf8'));
  assert.deepEqual(kept.files[path].p, look.colors);
  assert.deepEqual([0, ...kept.files[path].c], look.shots);
});

test('a picture has colours and no shots; one that came from nowhere says nothing of it', async () => {
  const path = 'saved/OpenFilm Inspiration/red.png';
  ffmpeg('-f', 'lavfi', '-i', 'color=c=#c02020:s=640x400', '-frames:v', '1', join(home, path));
  const look = await takenApart(path);
  assert.equal(look.shots, undefined);
  assert.equal(look.colors.length, 1);
  assert.match(look.colors[0], /^#[bc][0-9a-f][12]/);
  assert.equal(await cameFrom(join(home, path)), undefined);
});
