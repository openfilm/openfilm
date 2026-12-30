/* What the app does for keeping something of a page (browser-keep.mjs): functions called in a page of a headless Chromium,
   a long page put together out of its screens, and what the person chose kept in a file. */
import assert from 'node:assert/strict';
import { mkdtemp, readFile, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { EventEmitter } from 'node:events';
import test from 'node:test';
import { chromium } from 'playwright-core';
import { cutOut, inPage, keepSettings } from './browser-keep.mjs';

test('a function is sent to a page once, then called by its name; a page that is gone answers nothing', async () => {
  const browser = await chromium.launch({ headless: true });
  try {
    const tab = await browser.newPage(), sent = [];
    const page = Object.assign(new EventEmitter(), { isDestroyed: () => tab.isClosed(), executeJavaScriptInIsolatedWorld: (_world, [{ code }]) => { sent.push(code.length); return tab.evaluate(code); } });
    const run = inPage(page);
    async function twice(n, more) {
      /* a function of some length, so that one can tell whether it was sent along */
      const numbers = [n, n].map((one) => Number(one)).filter((one) => Number.isFinite(one));
      let sum = 0;
      for (const one of numbers) sum += one;
      return { n: sum, ...(more ? { more } : {}) };
    }
    assert.deepEqual(await run(twice, 4, { said: 'a "quoted" word' }), { n: 8, more: { said: 'a "quoted" word' } });
    assert.equal(sent.length, 3);
    assert.deepEqual(await run(twice, 5), { n: 10 });
    assert.equal(sent.length, 4);
    assert.ok(sent[3] < String(twice).length, 'without the function itself');
    assert.equal(await run(() => 1 + 1), 2);
    /* one that is waited for when the page goes elsewhere */
    function never() { return new Promise(() => {}); }
    const waited = run(never);
    await new Promise((go) => { setTimeout(go, 100); });
    page.emit('did-navigate');
    assert.equal(await waited, null);
    await tab.goto('about:blank');
    assert.deepEqual(await run(twice, 1), { n: 2 }, 'sent again to another page');
    await tab.close();
    assert.equal(await run(twice, 1), null);
  } finally { await browser.close(); }
});

/** A picture as the app's are, each row of one colour: what is on it by its number. */
function picture(width, height, rowOf) {
  const dots = Buffer.alloc(width * height * 4);
  for (let y = 0; y < height; y++) dots.fill(rowOf(y), y * width * 4, (y + 1) * width * 4);
  const of = (w, h, data) => ({
    getSize: () => ({ width: w, height: h }), toBitmap: () => data, toPNG: () => Buffer.from(`png ${w}x${h} ${data[0]}`), toJPEG: () => Object.assign(Buffer.from('jpeg'), { of: { w, h, data } }),
    crop: ({ x, y, width: cw, height: ch }) => { const cut = Buffer.alloc(cw * ch * 4); for (let r = 0; r < ch; r++) data.copy(cut, r * cw * 4, ((y + r) * w + x) * 4, ((y + r) * w + x + cw) * 4); return of(cw, ch, cut); },
    resize: ({ width: rw }) => { const rh = Math.round((h * rw) / w), made = Buffer.alloc(rw * rh * 4); for (let r = 0; r < rh; r++) made.fill(data[Math.min(h - 1, Math.floor((r * h) / rh)) * w * 4], r * rw * 4, (r + 1) * rw * 4); return of(rw, rh, made); },
  });
  return of(width, height, dots);
}
const images = { createFromBitmap: (data, { width, height }) => ({ toJPEG: () => Object.assign(Buffer.from('jpeg'), { of: { w: width, h: height, data } }) }) };

test('a part of what is seen is cut out as sharp as it is', async () => {
  const shot = picture(200, 100, (y) => y);
  const cut = await cutOut(images, [{ at: 0, shot }], { x: 10, y: 20, w: 50, h: 25, wide: 100, long: 25 });
  assert.equal(String(cut.bytes), 'png 100x50 40');
  assert.match(cut.small, /^data:image\/jpeg;base64,/);
  /* a frame drawn to the edge does not go beyond it */
  assert.equal(String((await cutOut(images, [{ at: 0, shot }], { x: 60, y: 30, w: 50, h: 40, wide: 100, long: 40 })).bytes), 'png 80x40 60');
  assert.equal(await cutOut(images, [], { x: 0, y: 0, w: 1, h: 1, wide: 1, long: 1 }), null);
});

test('a page seen a screen at a time is one picture, each of its rows once, the last screen overlapping', async () => {
  /* a page of 25 rows, 10 at a time, two pixels each; 3 rows of the window are above it */
  const seen = (at) => picture(40, 26, (row) => { const line = Math.floor(row / 2) - 3; return line < 0 ? 250 : at + line + 1; });
  const { bytes } = await cutOut(images, [{ at: 0, shot: seen(0) }, { at: 10, shot: seen(10) }, { at: 15, shot: seen(15) }], { x: 5, y: 3, w: 10, h: 10, wide: 20, long: 25 });
  assert.deepEqual([bytes.of.w, bytes.of.h], [20, 50]);
  assert.deepEqual(Array.from({ length: 50 }, (_, row) => bytes.of.data[row * 20 * 4]), Array.from({ length: 50 }, (_, row) => Math.floor(row / 2) + 1));
});

test('a very long page is made smaller, not cut off', async () => {
  const shots = Array.from({ length: 30 }, (_, i) => ({ at: i * 800, shot: picture(2400, 1600, () => i + 1) }));
  const { bytes } = await cutOut(images, shots, { x: 0, y: 0, w: 1200, h: 800, wide: 1200, long: 24_000 });
  const { w, h, data } = bytes.of;
  assert.ok(w * h <= 30e6 && w * h > 29e6 && Math.abs(w / h - 1200 / 24_000) < 0.001);
  assert.deepEqual([data[0], data[(h - 1) * w * 4]], [1, 30]);
});

test('what the person chose stays, and nothing else is taken from the file', async () => {
  const dir = await mkdtemp(join(tmpdir(), 'openfilm-keep-'));
  try {
    const file = join(dir, 'browser', 'keep.json');
    const settings = keepSettings(file);
    assert.deepEqual(settings.get(), {});
    settings.set({ into: 'saved/My files/Kyoto' });
    settings.set({ marks: false });
    assert.deepEqual(JSON.parse(await readFile(file, 'utf8')), { into: 'saved/My files/Kyoto', marks: false });
    await writeFile(file, '{ "into": "/etc", "marks": "no", "more": 1 }');
    assert.deepEqual(keepSettings(file).get(), {});
    settings.set({ into: undefined, marks: undefined });
    assert.deepEqual(settings.get(), { into: 'saved/My files/Kyoto', marks: false });
    settings.set({ into: 'board:coast-3', late: ['board:coast-3', 'board:../other', 'saved/My files/Kyoto'] });
    assert.deepEqual(keepSettings(file).get(), { into: 'board:coast-3', late: ['board:coast-3', 'saved/My files/Kyoto'], marks: false });
  } finally { await rm(dir, { recursive: true, force: true, maxRetries: 10, retryDelay: 100 }); }
});
