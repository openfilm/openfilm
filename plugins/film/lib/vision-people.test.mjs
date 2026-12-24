import { after, before, test } from 'node:test';
import assert from 'node:assert/strict';
import { copyFileSync, existsSync, mkdirSync, mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { tmpdir } from 'node:os';
import { fileURLToPath } from 'node:url';
import { studioHomeDir } from 'openfilm/kernel/locations';
import { serve, launch } from './host.mjs';

/* People, measured: where each part of a face or a body goes with each shape, what each retouching slider changes, and
   that nothing else does. */

const model = join(studioHomeDir(), 'cache/vision/1/face.task');
/* people who do not exist, from the app's own pictures: three heads, an older man with a beard, a woman laughing */
const pictures = Object.fromEntries(['presets/faces.webp', 'styles/portrait.webp', 'presets/expression.webp']
  .map((name) => [name.split('/')[1], fileURLToPath(new URL(`../../canvas/src/components/${name}`, import.meta.url))]));
const skip = !existsSync(model) ? 'the face model is not cached' : !Object.values(pictures).every(existsSync) ? 'no pictures of faces' : false;
let root, site, browser, page;
before(async () => {
  root = mkdtempSync(join(tmpdir(), 'of-shape-'));
  process.env.OPENFILM_HOME = join(root, 'home');
  mkdirSync(join(root, 'home/cache/vision/1'), { recursive: true });
  if (existsSync(model)) copyFileSync(model, join(root, 'home/cache/vision/1/face.task'));
  for (const [name, file] of Object.entries(pictures)) if (existsSync(file)) copyFileSync(file, join(root, name));
  writeFileSync(join(root, 'index.html'), '<!doctype html><body>Faces</body>');
  site = await serve(root);
  browser = await launch();
  page = await browser.newPage();
  await page.goto(site.url + '/index.html');
  /* how far a shape moves each point of a picture `W` × `H`: it is drawn on pictures that say in their colors where each
     of their pixels is, across and down, so the whole move can be read back. `(await movesOn(W, H))(analysis, settings)`
     gives `from(x, y)`, from where, seen from there, what is drawn at x, y came. Up to half a `wave` can be told, in px */
  await page.evaluate(() => {
    self.movesOn = async (W, H, wave = 96) => {
      const { VisionComposite } = await import('/__film/vision-composite.mjs');
      const turn = (v) => (v * 2 * Math.PI) / wave;
      const chart = (of) => {
        const map = new ImageData(W, H);
        for (let y = 0, i = 0; y < H; y++) for (let x = 0; x < W; x++, i += 4) {
          map.data[i] = 128 + 120 * Math.cos(turn(of(x, y)));
          map.data[i + 1] = 128 + 120 * Math.sin(turn(of(x, y)));
          map.data[i + 3] = 255;
        }
        return createImageBitmap(map, { premultiplyAlpha: 'none', colorSpaceConversion: 'none' });
      };
      const charts = [await chart((x) => x), await chart((x, y) => y)], renderer = new VisionComposite();
      return (analysis, settings, maxSide) => {
        let w, h;
        const [across, down] = charts.map((source, axis) => {
          const bitmap = renderer.render(source, analysis, settings, maxSide);
          w = bitmap.width;
          h = bitmap.height;
          const ctx = new OffscreenCanvas(w, h).getContext('2d', { willReadFrequently: true });
          ctx.drawImage(bitmap, 0, 0);
          bitmap.close();
          const { data } = ctx.getImageData(0, 0, w, h), out = new Float32Array(w * h);
          for (let i = 0; i < out.length; i++) {
            const here = axis ? ((Math.floor(i / w) + .5) * H) / h - .5 : (((i % w) + .5) * W) / w - .5;
            const d = (Math.atan2(data[i * 4 + 1] - 128, data[i * 4] - 128) / (2 * Math.PI)) * wave - here;
            out[i] = d - wave * Math.round(d / wave);
          }
          return out;
        });
        const from = (x, y) => {
          const i = Math.min(h - 1, Math.max(0, Math.round(((y + .5) * h) / H - .5))) * w + Math.min(w - 1, Math.max(0, Math.round(((x + .5) * w) / W - .5)));
          return [across[i], down[i]];
        };
        /** Where the point x, y of the picture before has gone. */
        const to = (x, y) => {
          let u = x, v = y;
          for (let n = 0; n < 12; n++) { const [dx, dy] = from(u, v); u = x - dx; v = y - dy; }
          return [u, v];
        };
        /** What a patch of the picture around x, y is squeezed to (below 0 it is folded over). */
        const squeezed = (x, y) => {
          const [a, b] = [from(x - 5, y), from(x + 5, y)], [c, d] = [from(x, y - 5), from(x, y + 5)];
          return (1 + (b[0] - a[0]) / 10) * (1 + (d[1] - c[1]) / 10) - ((b[1] - a[1]) * (d[0] - c[0])) / 100;
        };
        return { from, to, squeezed };
      };
    };
  });
  /* finding faces on the page: `await facesIn('faces.webp')` gives its picture, larger, and the landmarks there */
  if (!skip) await page.evaluate(async () => {
    const { FaceLandmarker, FilesetResolver } = await import('/__film/vision/1.2.2/vision_bundle.mjs');
    self.ModuleFactory = (await import('/__film/vision/1.2.2/wasm/vision_wasm_module_internal.js')).default;
    const task = await FaceLandmarker.createFromOptions(await FilesetResolver.forVisionTasks('/__film/vision/1.2.2/wasm', true), {
      runningMode: 'IMAGE', numFaces: 4, canvas: new OffscreenCanvas(1, 1),
      baseOptions: { modelAssetBuffer: new Uint8Array(await (await fetch('/__film/vision/face.task')).arrayBuffer()), delegate: 'CPU' },
    });
    self.landmarks = (frame) => task.detect(frame).faceLandmarks;
    self.facesIn = async (name) => {
      const image = new Image();
      image.src = `/${name}`;
      await image.decode();
      const frame = await createImageBitmap(image, { resizeWidth: image.naturalWidth * 3, resizeQuality: 'high' });
      return { frame, faces: self.landmarks(frame) };
    };
  });
});
after(async () => {
  await browser?.close();
  await site?.close();
  rmSync(root, { recursive: true, force: true });
});

/**
 * What each control moves at its full strength, in hundredths of the face's width: pairs `out` (apart) and `up`, single
 * points `up`. What is not named stays where it is.
 */
const SHAPES = {
  slim: { cheek: { out: -4.4 }, bone: { out: -3.8 } },
  smallFace: { cheek: { out: -4.4 }, jaw: { out: -3.3, up: 3.3 }, chin: { up: 4.9 }, top: { up: -5.2 }, rest: true },
  jaw: { jaw: { out: -4 } },
  cheekbones: { bone: { out: -3.4 }, cheek: { out: -3.9 } },
  chin: { chin: { up: -5 } },
  forehead: { top: { up: 5.4 } },
  eyes: { lid: { out: 1.8 }, rest: true },
  eyeDistance: { eye: { out: 3.3 }, brow: { out: 3 }, lid: { out: 3 } },
  eyeHeight: { eye: { up: 2.6 }, brow: { up: 2.3 }, lid: { up: 2.4 } },
  browHeight: { brow: { up: 2.6 } },
  nose: { wing: { out: -1 } },
  noseWing: { wing: { out: -2.6 } },
  noseLength: { nose: { up: -3.6 }, wing: { up: -1.6 } },
  smile: { corner: { out: 2, up: 2.8 } },
  mouthSize: { corner: { out: 2.6 } },
  mouthHeight: { mouth: { up: 3.6 }, corner: { up: 2.7 } },
};

test('every shape moves its own part of the face, as far as it says, both ways, on a tilted head as on an upright one', { timeout: 120_000 }, async () => {
  const results = await page.evaluate(async (shapes) => {
    const { faceAnalysis } = await import('/__film/vision-face.mjs');
    const { SIGNED_KEYS } = await import('/__film/vision-config.mjs');
    const W = 1500, H = 960;
    /* a face as wide as 1, its middle at 0, y down */
    const pairs = { cheek: [.5, -.08], bone: [.455, -.08], jaw: [.395, .37], eye: [.232, -.206], brow: [.27, -.34], wing: [.135, .08], corner: [.175, .3], lid: [.3, -.206] };
    const singles = { nose: [0, .084], mouth: [0, .296], chin: [0, .598], top: [0, -.598] };
    const heads = [{ x: 480, y: 480, size: 520, turn: 0 }, { x: 1180, y: 460, size: 300, turn: -.42 }];
    const points = heads.map(({ x: cx, y: cy, size, turn }) => {
      const at = ([x, y]) => [cx + size * (x * Math.cos(turn) - y * Math.sin(turn)), cy + size * (x * Math.sin(turn) + y * Math.cos(turn))];
      return Object.fromEntries([
        ...Object.entries(pairs).map(([name, [x, y]]) => [name, [at([-x, y]), at([x, y])]]),
        ...Object.entries(singles).map(([name, p]) => [name, [at(p)]]),
      ]);
    });
    const ids = {
      eye: [[33, 160, 158, 133, 153, 144], [362, 385, 387, 263, 373, 380]], cheek: [[234], [454]], jaw: [[172], [397]],
      corner: [[61], [291]], wing: [[129], [358]], bone: [[116], [345]],
      brow: [[70, 63, 105, 66, 107, 55, 65, 52, 53, 46], [336, 296, 334, 293, 300, 276, 283, 282, 295, 285]],
      nose: [[1]], mouth: [[78, 81, 13, 311, 308, 402, 14, 178]], chin: [[152]], top: [[10]],
    };
    const faces = points.map((parts) => {
      const face = Array.from({ length: 478 }, () => ({ x: 0, y: 0 }));
      for (const [name, sides] of Object.entries(ids)) sides.forEach((side, i) => {
        for (const id of side) face[id] = { x: parts[name][i][0] / W, y: parts[name][i][1] / H };
      });
      return face;
    });
    const analysis = { ...faceAnalysis(faces, W, H), skin: undefined };
    const moves = await self.movesOn(W, H);
    const measure = (settings, maxSide) => {
      const { from, to, squeezed } = moves(analysis, settings, maxSide);
      const moved = points.map((parts, i) => {
        const { size, turn: tilt } = heads[i];
        return Object.fromEntries(Object.entries(parts).map(([name, sides]) => {
          const went = sides.map(([x, y]) => {
            const [u, v] = to(x, y), dx = (100 * (u - x)) / size, dy = (100 * (v - y)) / size;
            return [dx * Math.cos(tilt) + dy * Math.sin(tilt), dy * Math.cos(tilt) - dx * Math.sin(tilt)];
          });
          /* a pair: how far each went out from the middle, whichever side; both the same way up */
          return [name, { out: went.length > 1 ? (went[1][0] - went[0][0]) / 2 : 0, up: -went.reduce((sum, [, dy]) => sum + dy, 0) / went.length,
            uneven: went.length > 1 ? Math.max(Math.abs(went[0][0] + went[1][0]), Math.abs(went[0][1] - went[1][1])) / 2 : Math.abs(went[0][0]) }];
        }));
      });
      /* the least a patch of the picture is squeezed to (below 0 it is folded over), and what moves away from the heads */
      let least = 9, far = 0;
      if (!maxSide) for (let y = 6; y < H - 6; y += 6) for (let x = 6; x < W - 6; x += 6) {
        least = Math.min(least, squeezed(x, y));
        if (heads.every(({ x: cx, y: cy, size }) => Math.hypot(x - cx, y - cy) > 1.5 * size)) far = Math.max(far, Math.hypot(...from(x, y)));
      }
      return { moved, least, far };
    };
    const strongest = Object.fromEntries(Object.keys(shapes).map((key) => [key, .5]));
    return {
      none: measure({}), together: measure(strongest),
      shapes: Object.fromEntries(Object.keys(shapes).map((key) => [key, {
        full: measure({ [key]: 1 }), half: measure({ [key]: .5 }), small: measure({ [key]: 1 }, W / 2),
        ...(SIGNED_KEYS.includes(key) ? { back: measure({ [key]: -1 }) } : {}),
      }])),
    };
  }, SHAPES);
  const say = (value) => JSON.stringify(value, (_, n) => (typeof n === 'number' ? Math.round(n * 100) / 100 : n));
  for (const head of results.none.moved) for (const [part, move] of Object.entries(head))
    assert.ok(Math.abs(move.out) < .1 && Math.abs(move.up) < .1, `${part} stays without a shape: ${say(move)}`);
  assert.ok(results.together.least > .15 && results.together.far < .5, `all of them at half strength: ${say(results.together)}`);
  for (const [key, runs] of Object.entries(results.shapes)) {
    const { rest, ...wanted } = SHAPES[key];
    for (const [name, run] of Object.entries(runs)) {
      const strength = { full: 1, small: 1, half: .5, back: -1 }[name];
      assert.ok(run.least > .15, `${key} ${name}: nothing folds over (${run.least})`);
      assert.ok(run.far < .5, `${key} ${name}: the picture away from the face stays (${run.far} px)`);
      run.moved.forEach((head, i) => {
        for (const [part, move] of Object.entries(head)) {
          const what = `${key} ${name}, head ${i}, ${part}: ${say(move)}`;
          assert.ok(move.uneven < .5, `both sides alike: ${what}`);
          for (const way of ['out', 'up']) {
            const goal = (wanted[part]?.[way] ?? 0) * strength;
            if (goal) assert.ok(move[way] / goal > .6 && move[way] / goal < 1.4, `${what} instead of ${way} ${goal}`);
            else if (!rest && !wanted[part]) assert.ok(Math.abs(move[way]) < .35, `it stays: ${what}`);
          }
        }
      });
    }
  }
});

/**
 * What the same face measures once it is found again in the picture made, in hundredths of its width more than before, at
 * full strength and at full strength the other way. A face model draws every face a little toward an ordinary one, so it
 * sees less than was moved.
 */
const FOUND = {
  slim: { cheeks: [-2.8] }, smallFace: { cheeks: [-8] }, jaw: { jaw: [-4.9, 4.6] }, cheekbones: { cheeks: [-1.7, 2.7] }, chin: { chin: [3, -3] },
  eyes: { eyeSize: [5.5, -4.4] }, eyeDistance: { eyesApart: [5, -4.5] }, eyeHeight: { eyesOverNose: [2.4, -2.4] }, browHeight: { browsOverEyes: [3.1, -2.5] },
  noseWing: { wings: [-.8, 1.4] }, noseLength: { eyesOverNose: [2, -2.8] },
  smile: { mouthWidth: [3.4], cornersUp: [2.3] }, mouthSize: { mouthWidth: [5, -3.9] }, mouthHeight: { mouthOverChin: [3, -3] },
};

test('a real face is found again with the shape it was given', { timeout: 120_000, skip }, async () => {
  const { width, changed } = await page.evaluate(async (shapes) => {
    const { faceAnalysis } = await import('/__film/vision-face.mjs');
    const { VisionComposite } = await import('/__film/vision-composite.mjs');
    const { frame, faces } = await self.facesIn('faces.webp'), W = frame.width, H = frame.height;
    const span = (face, a, b) => Math.hypot((face[a].x - face[b].x) * W, (face[a].y - face[b].y) * H);
    /* the one who looks at the camera: the widest */
    const front = faces.reduce((most, face) => (span(face, 234, 454) > span(most, 234, 454) ? face : most));
    const measured = (face) => {
      const at = (...ids) => [0, 1].map((k) => ids.reduce((sum, id) => sum + (k ? face[id].y * H : face[id].x * W), 0) / ids.length);
      const l = at(33, 133), r = at(362, 263), apart = Math.hypot(r[0] - l[0], r[1] - l[1]);
      const down = ([x, y]) => (x * (l[1] - r[1]) + y * (r[0] - l[0])) / apart;
      const eyes = down(at(33, 133, 362, 263)), brows = down(at(105, 334)), nose = down(at(1)), mouth = down(at(13, 14)), corners = down(at(61, 291)), chin = down(at(152));
      return {
        cheeks: span(face, 234, 454), jaw: span(face, 172, 397), eyesApart: apart,
        eyeSize: span(face, 33, 133) + span(face, 362, 263) + span(face, 159, 145) + span(face, 386, 374),
        wings: span(face, 129, 358), mouthWidth: span(face, 61, 291), browsOverEyes: eyes - brows, eyesOverNose: nose - eyes,
        mouthOverChin: chin - mouth, cornersUp: mouth - corners, chin: chin - mouth,
      };
    };
    const analysis = { ...faceAnalysis([front], W, H), skin: undefined }, before = measured(front), renderer = new VisionComposite(), changed = {};
    for (const [key, parts] of Object.entries(shapes)) {
      changed[key] = Object.values(parts)[0].map((_, i) => {
        const bitmap = renderer.render(frame, analysis, { [key]: i ? -1 : 1 });
        const again = self.landmarks(bitmap).reduce((near, face) => (Math.hypot(face[1].x - front[1].x, face[1].y - front[1].y) < Math.hypot(near[1].x - front[1].x, near[1].y - front[1].y) ? face : near));
        bitmap.close();
        const now = measured(again);
        return Object.fromEntries(Object.keys(parts).map((part) => [part, (100 * (now[part] - before[part])) / before.cheeks]));
      });
    }
    return { width: before.cheeks, changed };
  }, FOUND);
  assert.ok(width > 200, `the face is ${width} px wide`);
  for (const [key, parts] of Object.entries(FOUND)) for (const [part, goals] of Object.entries(parts)) goals.forEach((goal, i) => {
    const got = changed[key][i][part];
    assert.ok(got / goal > .4 && got / goal < 2.2, `${key} ${i ? -1 : 1}: ${part} ${got.toFixed(1)}, about ${goal} wanted`);
  });
});

/**
 * What each slider changes at its full strength, and where: [picture, part of the face, what is measured, at least how
 * much]. `l` is lightness, `red` and `warm` the color's lean (all 0–255), `rough` how much the skin differs from the skin
 * right beside it. The parts named after `not` stay as they are.
 */
const RETOUCHES = {
  smooth: { older: [['chin', 'rough', -1.4], ['bags', 'rough', -.9]], not: ['eyes', 'lips'] },
  detail: { older: [['chin', 'rough', 1.8], ['bags', 'rough', 1.1]], not: ['eyes', 'lips'] },
  light: { older: [['cheeks', 'l', 14], ['forehead', 'l', 12]], front: [['cheeks', 'l', 9], ['chin', 'l', 9]] },
  rosy: { older: [['cheeks', 'red', 5]], front: [['forehead', 'red', 5]], not: ['eyes'] },
  warm: { older: [['cheeks', 'warm', 12]], front: [['cheeks', 'warm', 12]] },
  highlights: { older: [['nose', 'l', -8]], front: [['nose', 'l', -7]], not: ['eyes', 'lips'] },
  darkCircles: { older: [['bags', 'l', 8]], front: [['bags', 'l', 6]], laugh: [['bags', 'l', 10]], not: ['cheeks', 'forehead', 'lips', 'chin'] },
  smileLines: { older: [['folds', 'l', 13]], laugh: [['folds', 'l', 12]], not: ['cheeks', 'forehead', 'lips', 'chin', 'eyes'] },
  eyeBright: { older: [['eyes', 'l', 6]], front: [['eyes', 'l', 3]], not: ['cheeks', 'forehead', 'bags', 'lips'] },
  teeth: { laugh: [['teeth', 'l', 6], ['teeth', 'warm', -5]], not: ['cheeks', 'lips', 'chin'] },
  lip: { older: [['lips', 'red', 20]], front: [['lips', 'red', 30]], not: ['cheeks', 'chin', 'forehead'] },
  blush: { older: [['cheeks', 'red', 6]], front: [['cheeks', 'red', 15]], not: ['forehead', 'chin', 'lips', 'eyes'] },
  shadow: { older: [['lids', 'l', -8]], front: [['lids', 'l', -10]], not: ['cheeks', 'forehead', 'lips'] },
};

test('every retouching slider changes its own part of a real face, and leaves the hair and what is behind', { timeout: 120_000, skip }, async () => {
  const changes = await page.evaluate(async (sliders) => {
    const { faceAnalysis } = await import('/__film/vision-face.mjs');
    const { VisionComposite } = await import('/__film/vision-composite.mjs');
    const { videoEffects } = await import('/__film/vision-config.mjs');
    const none = videoEffects(() => undefined), renderer = new VisionComposite(), out = {};
    for (const [name, picture] of [['front', 'faces.webp'], ['older', 'portrait.webp'], ['laugh', 'expression.webp']]) {
      const { frame, faces } = await self.facesIn(picture), W = frame.width, H = frame.height;
      const wide = (face) => Math.hypot((face[454].x - face[234].x) * W, (face[454].y - face[234].y) * H);
      const face = faces.reduce((most, one) => (wide(one) > wide(most) ? one : most)), size = wide(face);
      const between = (a, b, k = .5) => [(face[a].x + (face[b].x - face[a].x) * k) * W, (face[a].y + (face[b].y - face[a].y) * k) * H], at = (id) => between(id, id);
      const parts = {
        cheeks: [at(50), at(280)], forehead: [at(151)], nose: [at(4)], chin: [at(199)], folds: [between(206, 203), between(426, 423), at(216), at(436)],
        bags: [at(230), at(450), at(229), at(449)], eyes: [at(468), at(473)], lids: [between(159, 52), between(386, 282)],
        lips: [between(0, 13), between(17, 14)], teeth: [between(13, 14)], hair: [between(152, 10, 1.22)], behind: [[W * .02, H * .02], [W * .98, H * .02]],
      };
      const masks = faceAnalysis(faces, W, H, false, { lip: 1, eyeBright: 1, teeth: 1, darkCircles: 1, blush: 1, shadow: 1, smileLines: 1, light: 1 });
      const read = (settings) => {
        const bitmap = renderer.render(frame, masks, { ...none, ...settings }), ctx = new OffscreenCanvas(W, H).getContext('2d', { willReadFrequently: true });
        ctx.drawImage(bitmap, 0, 0);
        bitmap.close();
        const { data } = ctx.getImageData(0, 0, W, H), r = Math.round(size * .022), step = Math.round(size * .008);
        const light = (x, y) => { const i = (Math.min(H - 1, Math.max(0, y)) * W + Math.min(W - 1, Math.max(0, x))) * 4; return .2126 * data[i] + .7152 * data[i + 1] + .0722 * data[i + 2]; };
        return Object.fromEntries(Object.entries(parts).map(([part, spots]) => {
          const sum = [0, 0, 0];
          let rough = 0, n = 0;
          for (const [cx, cy] of spots) for (let dy = -r; dy <= r; dy++) for (let dx = -r; dx <= r; dx++, n++) {
            const x = Math.min(W - 1, Math.max(0, Math.round(cx) + dx)), y = Math.min(H - 1, Math.max(0, Math.round(cy) + dy));
            for (let c = 0; c < 3; c++) sum[c] += data[(y * W + x) * 4 + c];
            rough += Math.abs(light(x, y) - (light(x - step, y) + light(x + step, y) + light(x, y - step) + light(x, y + step)) / 4);
          }
          const [R, G, B] = sum.map((v) => v / n);
          return [part, { l: .2126 * R + .7152 * G + .0722 * B, red: R - (G + B) / 2, warm: R - B, rough: rough / n }];
        }));
      };
      const before = read({}), difference = (after) => Object.fromEntries(Object.entries(before).map(([part, was]) => [part, Object.fromEntries(Object.entries(was).map(([what, v]) => [what, after[part][what] - v]))]));
      out[name] = Object.fromEntries(sliders.map((key) => [key, { full: difference(read({ [key]: 1 })), half: difference(read({ [key]: .5 })), ...(key === 'warm' ? { back: difference(read({ [key]: -1 })) } : {}) }]));
    }
    return out;
  }, Object.keys(RETOUCHES));
  for (const [key, { not = [], ...faces }] of Object.entries(RETOUCHES)) for (const [name, wanted] of Object.entries(faces)) {
    const { full, half, back } = changes[name][key], way = (n, goal) => n * Math.sign(goal);
    for (const [part, what, goal] of wanted) {
      const [got, less] = [full[part][what], half[part][what]];
      assert.ok(way(got, goal) >= Math.abs(goal), `${key}: ${name}'s ${part} ${what} ${got.toFixed(1)}, at least ${goal} wanted`);
      assert.ok(way(less, goal) > .2 * Math.abs(got) && way(less, goal) < .85 * Math.abs(got), `${key} at half strength does less: ${less.toFixed(1)} of ${got.toFixed(1)}`);
      if (back) assert.ok(way(back[part][what], goal) < -Math.abs(goal), `${key} the other way: ${back[part][what].toFixed(1)}`);
    }
    for (const part of [...not, 'hair', 'behind'])
      assert.ok(Math.abs(full[part].l) < 2.5 && Math.abs(full[part].red) < 2.5, `${key} leaves ${name}'s ${part}: ${JSON.stringify(full[part])}`);
  }
});

test('the build: longer legs on feet that stay, slimmer and larger only inside the area, at any size', { timeout: 60_000 }, async () => {
  const result = await page.evaluate(async () => {
    const W = 720, H = 1280, moves = await self.movesOn(W, H, 420), none = { faceCount: 0 };
    const at = (settings, points, maxSide) => {
      const { to, squeezed } = moves(none, settings, maxSide);
      let least = 9;
      for (let y = 6; y < H - 6; y += 8) for (let x = 6; x < W - 6; x += 8) least = Math.min(least, squeezed(x, y));
      return { least, points: Object.fromEntries(Object.entries(points).map(([name, [x, y]]) => { const [u, v] = to(x * W, y * H); return [name, [u / W - x, v / H - y]]; })) };
    };
    const body = { head: [.5, .25], hips: [.45, .5], knee: [.45, .7], feet: [.45, .9], ground: [.2, .95] };
    const waist = { left: [.35, .45], right: [.65, .45], middle: [.5, .45], over: [.35, .1], under: [.35, .85], beside: [.04, .45] };
    const head = { middle: [.5, .3], left: [.42, .3], up: [.5, .25], out: [.9, .3], below: [.5, .6] };
    const legs = { bodyLegsArea: [.5, .9] }, slim = { bodySlimArea: [.5, .45, .8, .5] }, zoom = { bodyZoomArea: [.5, .3, .2] };
    return {
      legs: at({ bodyLegs: 1, ...legs }, body), halfLegs: at({ bodyLegs: .5, ...legs }, body), smallLegs: at({ bodyLegs: 1, ...legs }, body, 640),
      slim: at({ bodySlim: 1, ...slim }, waist), wide: at({ bodySlim: -1, ...slim }, waist),
      large: at({ bodyZoom: 1, ...zoom }, head), little: at({ bodyZoom: -1, ...zoom }, head),
      own: at({ bodySlim: 1 }, waist), same: at({ bodySlim: 1, bodySlimArea: [.5, .5, .9, .6] }, waist),
    };
  });
  const near = (got, goal, off, what) => assert.ok(Math.abs(got - goal) <= off, `${what}: ${got.toFixed(4)}, ${goal} wanted`);
  for (const [name, { least }] of Object.entries(result)) assert.ok(least > .2, `${name}: nothing folds over (${least})`);
  for (const [name, gain] of [['legs', .12], ['halfLegs', .06], ['smallLegs', .12]]) {
    const { points: p } = result[name];
    /* the legs' .4 of the height made 1.3 times as long, from the feet up: all above goes up by that */
    near(p.feet[1], 0, .012, `${name}: the feet`);
    near(p.ground[1], 0, .002, `${name}: the ground`);
    near(p.knee[1], -gain / 2, .012, `${name}: the knee`);
    near(p.hips[1], -gain, .012, `${name}: the hips`);
    near(p.head[1], -gain, .004, `${name}: the head`);
    for (const [part, [x]] of Object.entries(p)) near(x, 0, .002, `${name}: ${part} across`);
  }
  const { slim, wide, large, little, own, same } = result;
  assert.ok(slim.points.left[0] > .02 && slim.points.right[0] < -.02 && slim.points.left[0] < .06, `in from both sides: ${JSON.stringify(slim.points)}`);
  near(slim.points.left[0], -slim.points.right[0], .002, 'as much from either side');
  assert.ok(wide.points.left[0] < -.02 && wide.points.right[0] > .02, `out on both sides: ${JSON.stringify(wide.points)}`);
  assert.ok(large.points.left[0] < -.02 && large.points.up[1] < -.012, `larger: ${JSON.stringify(large.points)}`);
  assert.ok(little.points.left[0] > .015 && little.points.up[1] > .01, `smaller: ${JSON.stringify(little.points)}`);
  for (const run of [slim, wide]) for (const part of ['middle', 'over', 'under', 'beside']) near(Math.hypot(...run.points[part]), 0, .004, `not the ${part}`);
  for (const run of [large, little]) for (const part of ['middle', 'out', 'below']) near(Math.hypot(...run.points[part]), 0, .004, `not the ${part}`);
  assert.deepEqual(own.points, same.points, 'the area it has by itself is where somebody stands');
});
