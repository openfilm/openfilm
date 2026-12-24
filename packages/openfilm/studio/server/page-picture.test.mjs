import assert from 'node:assert/strict';
import { execFile } from 'node:child_process';
import { mkdtemp, readFile, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { Readable } from 'node:stream';
import test from 'node:test';
import { promisify } from 'node:util';
import { SIDE, pagePicture } from './page-picture.mjs';

const run = promisify(execFile);
const mac = { skip: process.platform !== 'darwin' };
/* 64 by 32: blue on its left half, red on its right */
const PNG = 'iVBORw0KGgoAAAANSUhEUgAAAEAAAAAgCAIAAAAt/+nTAAAAOUlEQVR4nO3PsQkAAAwCQfdfOiEjpLA7+Vq4JFOt+54bAAAAAAAAAAAAAAAAAAAAAAAAAAAAAMCvBTpL+GoHu57eAAAAAElFTkSuQmCC';
/* a picture written as a HEIC whose camera was turned `orientation` (2 to 8; 1: as it is) */
const AS_HEIC = `ObjC.import('Foundation'); ObjC.import('ImageIO');
function run(a) {
  const s = $.CGImageSourceCreateWithURL($.NSURL.fileURLWithPath(a[0]), $());
  const o = $.CGImageDestinationCreateWithURL($.NSURL.fileURLWithPath(a[1]), $('public.heic'), 1, $());
  $.CGImageDestinationAddImage(o, $.CGImageSourceCreateImageAtIndex(s, 0, $()), $({ Orientation: Number(a[2]) }));
  if (!$.CGImageDestinationFinalize(o)) throw Error('not written');
}`;

/** A JPEG's width and height, from its frame's header. @param {Buffer} jpeg */
function sizeOf(jpeg) {
  assert.deepEqual([...jpeg.subarray(0, 2)], [0xff, 0xd8], 'a JPEG');
  for (let at = 2; at < jpeg.length;) {
    const marker = jpeg[at + 1], length = jpeg.readUInt16BE(at + 2);
    if (marker >= 0xc0 && marker <= 0xc3) return { width: jpeg.readUInt16BE(at + 7), height: jpeg.readUInt16BE(at + 5) };
    at += 2 + length;
  }
  throw Error('no frame');
}
const sent = (/** @type {Buffer} */ bytes) => Readable.from([bytes]);
/** The colour at `x`, `y` of a picture, as red, green and blue: read from the BMP macOS writes of it. @param {string} file */
async function colourAt(file, x, y) {
  const bmp = `${file}.bmp`;
  await run('/usr/bin/sips', ['-s', 'format', 'bmp', file, '--out', bmp]);
  const b = await readFile(bmp);
  const start = b.readUInt32LE(10), width = b.readInt32LE(18), height = b.readInt32LE(22), bits = b.readUInt16LE(28);
  const at = start + (height > 0 ? height - 1 - y : y) * Math.floor((bits * width + 31) / 32) * 4 + x * (bits / 8);
  return [b[at + 2], b[at + 1], b[at]];
}

test('elsewhere than on a Mac nothing reads such a picture, and the page is told so', async () => {
  await assert.rejects(pagePicture(sent(Buffer.from('x')), { platform: 'linux' }), { status: 501, extra: { code: 'cannot-read' } });
});

test('a HEIC photo comes back a JPEG: the right way up, no larger than a page shows it, never made larger', mac, async (t) => {
  const dir = await mkdtemp(join(tmpdir(), 'of-page-picture-'));
  t.after(() => rm(dir, { recursive: true, force: true }));
  const small = join(dir, 'small.png'), wide = join(dir, 'wide.png'), large = join(dir, 'large.png');
  await writeFile(small, Buffer.from(PNG, 'base64'));
  await run('/usr/bin/sips', ['-z', '300', '400', small, '--out', wide]);
  await run('/usr/bin/sips', ['-z', '2400', '3200', small, '--out', large]);
  const heic = async (/** @type {string} */ from, /** @type {number} */ orientation) => {
    const to = join(dir, `${orientation}-${from.split('/').at(-1)}.heic`);
    await run('/usr/bin/osascript', ['-l', 'JavaScript', '-e', AS_HEIC, from, to, String(orientation)]);
    return readFile(to);
  };

  /* as large as a page shows it, and no larger */
  const fromLarge = await pagePicture(sent(await heic(large, 1)));
  assert.deepEqual(sizeOf(fromLarge), { width: SIDE, height: SIDE * 3 / 4 });
  /* one smaller than that stays its size */
  assert.deepEqual(sizeOf(await pagePicture(sent(await heic(wide, 1)))), { width: 400, height: 300 });
  /* taken with the phone held upright: upright, its left half (blue) at the top */
  const upright = await pagePicture(sent(await heic(wide, 6)));
  assert.deepEqual(sizeOf(upright), { width: 300, height: 400 });
  const seen = join(dir, 'upright.jpg');
  await writeFile(seen, upright);
  const [red, , blue] = await colourAt(seen, 150, 60), [under] = await colourAt(seen, 150, 340);
  assert.ok(blue > 200 && red < 60 && under > 200, `blue at the top and red under it, not ${[red, blue, under]}`);
});

test('what is no picture, is empty or is too large is said so', mac, async () => {
  await assert.rejects(pagePicture(sent(Buffer.from('not a picture at all'))), { status: 415, extra: { code: 'not-a-picture' } });
  await assert.rejects(pagePicture(Readable.from([])), { status: 400, extra: { code: 'empty' } });
  await assert.rejects(pagePicture(sent(Buffer.alloc(2048)), { most: 1024 }), { status: 413, extra: { code: 'too-big' } });
});
