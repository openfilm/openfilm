import { after, before, test } from 'node:test';
import assert from 'node:assert/strict';
import { copyFileSync, existsSync, mkdirSync, mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { basename, join } from 'node:path';
import { tmpdir } from 'node:os';
import { fileURLToPath } from 'node:url';
import { studioHomeDir } from 'openfilm/kernel/locations';
import { serve, launch } from './host.mjs';
import { squaresOf } from './vision-find.mjs';

/* Faces far away: somebody standing, seen to the waist, one of two in a wide picture. */

test('the squares of a picture leave no gap a small face could be missed in', () => {
  for (const [w, h] of [[1920, 1080], [1080, 1920], [1000, 1000], [1440, 1080], [1920, 804], [4000, 700], [90, 60]]) {
    const squares = squaresOf(w, h), small = .12 * Math.max(w, h);
    assert.ok(squares.length <= 18, `${w} × ${h}: ${squares.length} squares`);
    for (const { x, y, side } of squares) assert.ok(x >= 0 && y >= 0 && x + side <= w + 1e-6 && y + side <= h + 1e-6, `${w} × ${h}: inside`);
    if (small > h) continue;
    for (let i = 0; i <= 40; i++) for (let j = 0; j <= 40; j++) {
      const x = (i / 40) * (w - small), y = (j / 40) * (h - small);
      assert.ok(squares.some((q) => x >= q.x - 1e-6 && y >= q.y - 1e-6 && x + small <= q.x + q.side + 1e-6 && y + small <= q.y + q.side + 1e-6), `${w} × ${h}: a face at ${x}, ${y}`);
    }
  }
});

const model = join(studioHomeDir(), 'cache/vision/1/face.task');
/* people who do not exist and things that look a little like one, from the app's own pictures */
const picture = (name) => fileURLToPath(new URL(`../../canvas/src/components/${name}.webp`, import.meta.url));
const people = ['styles/portrait', 'presets/expression', 'presets/outfit'].map(picture), things = ['camera/body-mirrorless', 'camera/body-instant', 'camera/lens-ultrawide', 'camera/look-lens-vintage', 'styles/food'].map(picture);
const skip = !existsSync(model) ? 'the face model is not cached' : ![...people, ...things].every(existsSync) ? 'no pictures of faces' : false;
let root, site, browser, page;
before(async () => {
  if (skip) return;
  root = mkdtempSync(join(tmpdir(), 'of-find-'));
  process.env.OPENFILM_HOME = join(root, 'home');
  mkdirSync(join(root, 'home/cache/vision/1'), { recursive: true });
  copyFileSync(model, join(root, 'home/cache/vision/1/face.task'));
  for (const file of [...people, ...things]) copyFileSync(file, join(root, basename(file)));
  writeFileSync(join(root, 'index.html'), '<!doctype html><body>Faces</body>');
  site = await serve(root);
  browser = await launch();
  page = await browser.newPage();
  await page.goto(site.url + '/index.html');
  await page.evaluate(async () => {
    const { FaceLandmarker, FilesetResolver } = await import('/__film/vision/1.2.2/vision_bundle.mjs');
    self.ModuleFactory = (await import('/__film/vision/1.2.2/wasm/vision_wasm_module_internal.js')).default;
    const own = await FaceLandmarker.createFromOptions(await FilesetResolver.forVisionTasks('/__film/vision/1.2.2/wasm', true), {
      runningMode: 'IMAGE', numFaces: 4, canvas: new OffscreenCanvas(1, 1),
      baseOptions: { modelAssetBuffer: new Uint8Array(await (await fetch('/__film/vision/face.task')).arrayBuffer()), delegate: 'CPU' },
    });
    /* how often it is asked says what a picture costs */
    self.task = { asked: 0, detect(frame) { this.asked++; return own.detect(frame); } };
    self.load = async (name) => { const image = new Image(); image.src = `/${name}`; await image.decode(); return image; };
    /* a head from a picture, `tall` px high, its middle at x, y of a plain one: [frame, its points as they must be] */
    self.heads = async (name) => {
      const image = await self.load(name), n = image.naturalWidth, m = image.naturalHeight;
      const face = own.detect(await createImageBitmap(image, { resizeWidth: n * 3, resizeQuality: 'high' })).faceLandmarks[0];
      const xs = face.map((p) => p.x * n), ys = face.map((p) => p.y * m), cx = (Math.min(...xs) + Math.max(...xs)) / 2, cy = (Math.min(...ys) + Math.max(...ys)) / 2, high = Math.max(...ys) - Math.min(...ys);
      const canvas = new OffscreenCanvas(1, 1), ctx = canvas.getContext('2d');
      return { wide: (Math.max(...xs) - Math.min(...xs)) / high, draw(w, h, tall, x, y) {
        const k = tall / high;
        canvas.width = w;
        canvas.height = h;
        ctx.fillStyle = '#7c8288';
        ctx.fillRect(0, 0, w, h);
        ctx.beginPath();
        ctx.ellipse(x, y, tall * .72, tall * .92, 0, 0, 7);
        ctx.clip();
        ctx.imageSmoothingQuality = 'high';
        ctx.drawImage(image, x - cx * k, y - cy * k, n * k, m * k);
        return { frame: canvas.transferToImageBitmap(), points: face.map((_, i) => [x + (xs[i] - cx) * k, y + (ys[i] - cy) * k]) };
      } };
    };
    /* how far found points are from where they must be, on average, in parts of the face's width */
    self.off = (face, points, w, h, wide) => face.reduce((sum, p, i) => sum + Math.hypot(p.x * w - points[i][0], p.y * h - points[i][1]), 0) / face.length / wide;
  });
});
after(async () => {
  await browser?.close();
  await site?.close();
  if (root) rmSync(root, { recursive: true, force: true });
});

test('a face far away is found where it is, and two of them', { timeout: 120_000, skip }, async () => {
  const { rows, two } = await page.evaluate(async () => {
    const { findFaces } = await import('/__film/vision-find.mjs');
    const rows = [];
    for (const name of ['portrait.webp', 'expression.webp']) {
      const head = await self.heads(name);
      for (const [w, h] of [[1280, 720], [720, 1280], [1000, 1000]]) for (const part of [.065, .09, .12, .15]) for (const [x, y] of [[.3, .2], [.62, .45], [.85, .7]]) {
        const tall = part * 1280, { frame, points } = head.draw(w, h, tall, x * w, y * h);
        const whole = self.task.detect(frame).faceLandmarks.length, faces = findFaces(self.task, frame, { src: 'one', time: 0 });
        rows.push({ name, w, h, part, x, y, whole, found: faces.length, off: faces.length ? self.off(faces[0], points, w, h, tall * head.wide) : null });
      }
    }
    const outfit = await self.load('outfit.webp'), frame = await createImageBitmap(outfit);
    const faces = findFaces(self.task, frame, { src: 'two', time: 0 });
    return { rows, two: { whole: self.task.detect(frame).faceLandmarks.length, at: faces.map((face) => [face[1].x, face[1].y]).sort((a, b) => a[0] - b[0]) } };
  });
  const missed = rows.filter((row) => row.found !== 1);
  assert.deepEqual(missed.filter((row) => row.part >= .09), [], 'from 9 % of the longer side on, every one of them');
  assert.ok(missed.length <= 3, `and most smaller ones: ${JSON.stringify(missed)}`);
  const small = rows.filter((row) => row.part <= .09);
  assert.ok(small.filter((row) => !row.whole).length > small.length * .7, `most of the small ones the whole picture does not show: ${JSON.stringify(small)}`);
  for (const row of rows) if (row.found) assert.ok(row.off < .07, JSON.stringify(row));
  assert.equal(two.whole, 0);
  assert.equal(two.at.length, 2);
  assert.ok(Math.abs(two.at[0][0] - .25) < .03 && Math.abs(two.at[1][0] - .75) < .03 && two.at.every(([, y]) => y > .06 && y < .15), JSON.stringify(two.at));
});

test('a lens, a lamp or an egg is not one, however much it looks like it in a square of its own', { timeout: 120_000, skip }, async () => {
  const seen = await page.evaluate(async (names) => {
    const { findFaces, squaresOf } = await import('/__film/vision-find.mjs');
    const seen = [];
    for (const name of names) {
      const image = await self.load(name), k = Math.min(1, 1280 / Math.max(image.naturalWidth, image.naturalHeight)), w = Math.round(image.naturalWidth * k), h = Math.round(image.naturalHeight * k);
      const frame = await createImageBitmap(image, { resizeWidth: w, resizeHeight: h });
      const inSquares = squaresOf(w, h).reduce((n, { x, y, side }) => {
        const canvas = new OffscreenCanvas(side, side);
        canvas.getContext('2d').drawImage(frame, -x, -y);
        return n + self.task.detect(canvas).faceLandmarks.length;
      }, 0);
      seen.push({ name, whole: self.task.detect(frame).faceLandmarks.length, inSquares, found: findFaces(self.task, frame, { src: name, time: 0 }).length });
    }
    return seen;
  }, things.map((file) => basename(file)));
  assert.ok(seen.every((one) => !one.whole) && seen.some((one) => one.inSquares), `one of them does look like a face, in a square alone: ${JSON.stringify(seen)}`);
  assert.deepEqual(seen.filter((one) => one.found), []);
});

test('in a film playing on, a face far away is followed, and a picture without one is not searched each time', { timeout: 120_000, skip }, async () => {
  const { steps, empty } = await page.evaluate(async () => {
    const { findFaces } = await import('/__film/vision-find.mjs');
    const head = await self.heads('portrait.webp'), w = 1280, h = 720, tall = 110, steps = [], empty = [];
    const ask = (frame, of) => { const before = self.task.asked, faces = findFaces(self.task, frame, of); return { faces, asked: self.task.asked - before }; };
    for (let i = 0; i < 24; i++) {
      const { frame, points } = head.draw(w, h, tall, 200 + 24 * i, 200 + 3 * i), { faces, asked } = ask(frame, { src: 'walk', time: i / 24, playing: true });
      steps.push({ asked, off: faces.length === 1 ? self.off(faces[0], points, w, h, tall * head.wide) : 9 });
    }
    const plain = new OffscreenCanvas(w, h);
    plain.getContext('2d').fillRect(0, 0, w, h);
    const nothing = await createImageBitmap(plain);
    for (let i = 0; i < 24; i++) empty.push(ask(nothing, { src: 'plain', time: i / 24, playing: true }).asked);
    empty.push(ask(nothing, { src: 'plain', time: 1.01 }).asked);
    return { steps, empty };
  });
  for (const [i, step] of steps.entries()) assert.ok(step.off < .07, `picture ${i}: ${step.off}`);
  /* all of it looked at once each half second, else the whole and the one place */
  assert.equal(steps.filter((step) => step.asked > 2).length, 2, JSON.stringify(steps.map((step) => step.asked)));
  assert.equal(empty.slice(0, 24).filter((asked) => asked > 1).length, 2, JSON.stringify(empty));
  assert.ok(empty[24] > 1, 'any other picture is looked at whole');
});
