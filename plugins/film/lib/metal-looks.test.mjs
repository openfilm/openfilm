import assert from 'node:assert/strict';
import { execFileSync } from 'node:child_process';
import { mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { after, before, test } from 'node:test';
import { drawRaw, noCompositor } from './draw-raw.mjs';
import { drawListFault } from './draw-list.mjs';
import { filmHtml } from './film-doc.mjs';
import { launch } from './host.mjs';
import { metalLayers, metalWindows } from './metal-layers.mjs';
import { LOOK, fitted, metalLook } from './metal-look.mjs';
import { metalPages } from './metal-pages.mjs';
import { pageInk, planMetal, sampleMetal } from './metal-timeline.mjs';
import { AS_DRAWN, render } from './render.mjs';
import { open } from './shared.mjs';
import { WHITE_PAGE } from '../server/transition-pages.mjs';

// A compositor against the browser, picture by picture and before any encoder: what a clip's look is, is what the browser
// draws. On a Mac its own, elsewhere the one for any graphics chip (draw-raw.mjs).
const none = noCompositor(), mac = process.platform === 'darwin';
const native = { skip: none ?? false, timeout: mac ? 120_000 : 600_000 };
const stage = { w: 320, h: 180 }, fps = 8;
let dir, browser;

const ffmpeg = (args, input) => execFileSync('ffmpeg', ['-v', 'error', ...args], { input, maxBuffer: 2 ** 28 });
before(async () => {
  if (none) return;
  dir = mkdtempSync(join(tmpdir(), 'of-metal-looks-'));
  // Footage said to be sRGB's: the browser shows its numbers as they are.
  const footage = (source, name, transfer = 'iec61966-2-1') => ffmpeg(['-f', 'lavfi', '-i', source, '-vf',
    'scale=out_color_matrix=bt709:out_range=tv,format=yuv420p,setparams=range=tv:colorspace=bt709:color_primaries=bt709:color_trc=' + transfer,
    '-c:v', 'libx264', '-crf', '6', '-pix_fmt', 'yuv420p', '-colorspace', 'bt709', '-color_primaries', 'bt709', '-color_trc', transfer, join(dir, name)]);
  footage(`testsrc2=s=320x180:r=${fps}:d=3`, 'chart.mp4');
  footage(`gradients=s=320x240:r=${fps}:d=3:c0=0x2060d0:c1=0xf0a020:c2=0x208040:n=3:seed=4:speed=0.02`, 'wash.mp4');
  footage(`gradients=s=320x240:r=${fps}:d=3:c0=0x2060d0:c1=0xf0a020:c2=0x208040:n=3:seed=4:speed=0.02`, 'camera.mp4', 'bt709');
  // Photos too: one with see-through parts, one a camera held sideways, and one as a phone keeps them.
  const photo = (source, name, ...how) => ffmpeg(['-f', 'lavfi', '-i', source, '-frames:v', '1', ...how, '-vf',
    (how.includes('rgba') ? 'format=rgba,geq=r=r(X\\,Y):g=g(X\\,Y):b=b(X\\,Y):a=255*X/W,' : '') + 'setparams=color_primaries=bt709:color_trc=iec61966-2-1', join(dir, name)]);
  photo('testsrc2=s=900x500', 'photo.png', '-pix_fmt', 'rgb24');
  photo('testsrc2=s=200x260', 'glass.png', '-pix_fmt', 'rgba');
  photo('gradients=s=400x300:c0=0x2060d0:c1=0xf0a020:n=2:seed=4', 'upright.jpg', '-pix_fmt', 'yuvj444p', '-q:v', '1');
  const jpeg = readFileSync(join(dir, 'upright.jpg'));
  const exif = Buffer.from('ffe1002245786966' + '00004d4d002a00000008' + '0001' + '0112000300000001' + '00060000' + '00000000', 'hex');
  writeFileSync(join(dir, 'sideways.jpg'), Buffer.concat([jpeg.subarray(0, 2), exif, jpeg.subarray(2)]));
  if (mac) execFileSync('/usr/bin/sips', ['-s', 'format', 'heic', join(dir, 'photo.png'), '--out', join(dir, 'photo.heic')], { stdio: 'ignore' });
  // Sound that goes on after the pictures have ended, as it does a little in most footage.
  ffmpeg(['-f', 'lavfi', '-i', 'sine=d=2', '-t', '1', '-i', join(dir, 'chart.mp4'), '-map', '1:v', '-map', '0:a', '-c:v', 'copy', '-c:a', 'aac', join(dir, 'short.mp4')]);
  // Sound first, and the pictures a fifth of a second later.
  ffmpeg(['-f', 'lavfi', '-i', 'sine=d=2', '-itsoffset', '0.2', '-i', join(dir, 'chart.mp4'), '-map', '1:v', '-map', '0:a', '-c:v', 'copy', '-c:a', 'aac', join(dir, 'late.mp4')]);
  browser = await launch();
});
after(async () => {
  await browser?.close();
  if (dir) rmSync(dir, { recursive: true, force: true });
});

/** Each of the film's frames drawn both ways: how far apart at the most but for `strays` pixels, and on average, in
 * levels of 255. Away from a Mac another part of Chromium draws the browser's: its edges are a little sharper or softer,
 * so a pixel there is as far off as it is from anything between those around it, and its blurs a little wider or
 * narrower, `soft` levels at the most.
 * @param {{ tracks: any[], keyframes?: Record<string, string>, css?: string }} film `css`: rules of its own */
async function drawnAlike(t, { css, ...film }, { most = 2, strays = 0, mean = 0.5, soft = most + 2, scale = 1, seconds = 1, frames, modes = ['metal'] } = {}) {
  if (!mac) [most, mean, strays] = [soft, mean + 0.4, strays * 2 + 8];
  writeFileSync(join(dir, 'film.html'), filmHtml({ stage, ...film }).replace('</head>', css ? `<style>${css}</style>\n</head>` : '$&'));
  const probe = await open(dir, { browser, scale });
  t.after(() => probe.close());
  const total = seconds * fps, size = { w: stage.w * scale, h: stage.h * scale }, bytes = size.w * size.h * 4;
  const plan = await planMetal({ probe, size, scale, first: 0, last: total, fps, end: seconds,
    plain: new Set(['chart.mp4', 'wash.mp4', 'late.mp4', 'short.mp4'].map(name => join(dir, name))) });
  assert.ok(plan, 'planned');
  assert.deepEqual([...new Set(plan.chunks.map(c => c.mode))].sort(), modes, JSON.stringify(plan.expected.windows));
  const pages = plan.chunks.some(c => c.pages) ? await metalPages({ browser, site: probe.site, entry: probe.entry, scale, fps, end: seconds, expected: plan.expected }) : null;
  t.after(() => pages?.close());
  /** @type {Buffer[]} */
  const drawn = [];
  for (const c of plan.chunks) {
    const layers = await sampleMetal(plan, c, new AbortController().signal);
    assert.ok(layers, `frames ${c.a} to ${c.b} are read`);
    const ink = c.pages ? await pages.draw(c.a, c.b) : {};
    assert.ok(ink, `the pages of frames ${c.a} to ${c.b} are drawn`);
    assert.equal(drawListFault({ ...layers, ...ink }), null);
    const raw = await drawRaw({ ...layers, ...ink });
    assert.equal(raw.length, bytes * (c.b - c.a));
    for (let f = 0; f < c.b - c.a; f++) drawn.push(raw.subarray(f * bytes, (f + 1) * bytes));
  }
  const around = (seen, i, value) => {
    const x = (i >> 2) % size.w, y = Math.floor((i >> 2) / size.w), all = [];
    for (let v = Math.max(0, y - 1); v <= Math.min(size.h - 1, y + 1); v++) for (let u = Math.max(0, x - 1); u <= Math.min(size.w - 1, x + 1); u++) all.push(seen[(v * size.w + u) * 4 + i % 4]);
    return Math.max(0, Math.min(...all) - value, value - Math.max(...all));
  };
  const wrong = [];
  for (const f of frames ?? Array.from({ length: total }, (_, i) => i)) {
    await probe.film.seek(f / fps);
    // Footage that has just come into the picture keeps the frame it had for up to a second there: then once more.
    for (let tries = mac ? 1 : 3, said = ''; tries > 0; tries--) {
      const seen = ffmpeg(['-i', 'pipe:0', '-pix_fmt', 'bgra', '-f', 'rawvideo', '-'], await probe.film.capture({ format: 'png' }));
      let worst = 0, sum = 0, at = 0, over = 0;
      for (let i = 0; i < bytes; i += 4) {
        const apart = [0, 1, 2].map(c => Math.abs(seen[i + c] - drawn[f][i + c]));
        sum += apart[0] + apart[1] + apart[2];
        const far = Math.max(...!mac && Math.max(...apart) > most ? [0, 1, 2].map(c => around(seen, i + c, drawn[f][i + c])) : apart);
        if (far > most) over++;
        if (far > worst) { worst = far; at = i >> 2; }
      }
      said = `frame ${f}: ${worst} apart at ${at % size.w},${Math.floor(at / size.w)}, ${over} pixels past ${most}, ${(sum / bytes / 0.75).toFixed(3)} on average`;
      if (over <= strays && sum / bytes / 0.75 <= mean) break;
      if (tries === 1) wrong.push(said); else await new Promise(r => setTimeout(r, 1000));
    }
  }
  assert.ok(!wrong.length, `at ${scale} the size\n` + wrong.join('\n'));
  return plan;
}

test('fades and dissolves show as much of each clip as in the browser, over its own opacity', native, async t => {
  await drawnAlike(t, { tracks: [
    { clips: [{ id: 'in', src: 'wash.mp4', at: 0.375, time: [0, 0.625], style: 'object-fit: cover; opacity: .8', overrides: [{ fade: [0.375, 0.2] }] }] },
    { clips: [{ id: 'out', src: 'chart.mp4', time: [0, 0.75], style: 'object-fit: cover; animation: in 0.5s linear both', overrides: [{ fade: [0, 0.3] }] }] },
  ], keyframes: { in: 'from { opacity: 0.2; } to { opacity: 1; }' } });

  // The page is as it was, whatever the host had laid over a clip.
  const probe = await open(dir, { browser });
  t.after(() => probe.close());
  await probe.film.seek(0.5);
  const state = () => probe.film.page.evaluate(() => document.body.outerHTML);
  const held = await state();
  const read = await metalLayers(probe.film.page, fps, fps, 1, 0, false, true);
  assert.deepEqual(read.frames[4].map(l => [l.id, Math.round(l.opacity * 1000) / 1000]), [['out', 0.833], ['in', 0.267]]);
  assert.equal(await state(), held);
  assert.equal(await metalLayers(probe.film.page, fps, fps, 1), null, 'other compositors keep to what they draw');
  assert.ok((await metalWindows(probe.film.page, 0, fps, fps, 1)).every(w => w.blocked));
});

test('a page that fades is a picture a frame while it does, and one between', native, async t => {
  writeFileSync(join(dir, 'title.html'), '<style>body{margin:0}div{margin:40px;width:200px;height:60px;border-radius:12px;background:#fffc}</style><div></div>'
    + '<script>window.film={width:320,height:180,duration:2,frame(){}}</script>');
  const plan = await drawnAlike(t, { tracks: [
    { clips: [{ id: 'title', src: 'title.html', at: 0.25, time: [0, 1.5], overrides: [{ fade: [0.25, 0.5] }] }] },
    { clips: [{ id: 'shot', src: 'chart.mp4', time: [0, 2] }] },
  ] }, { seconds: 2, modes: ['metal', 'motion'] });
  assert.deepEqual(plan.chunks.map(c => [c.a, c.b, c.mode]), [[0, 2, 'metal'], [2, 4, 'motion'], [4, 11, 'metal'], [11, 14, 'motion'], [14, 16, 'metal']]);
});

test('photos lie as the browser lays them: any fit, size and format, see-through ones over footage', native, async t => {
  const still = (id, src, at, style = '', more = {}) => ({ id, src, at, time: [0, 0.25], style, ...more });
  await drawnAlike(t, { tracks: [
    { clips: [
      still('glass', 'glass.png', 0, 'opacity: .7', { box: { x: 30.5, y: 20.25, w: 100, h: 130 } }),
      still('sideways', 'sideways.jpg', 0.25, '', { box: { x: 150, y: 10, w: 130, h: 160 } }),
      still('part', 'photo.png', 0.5, 'object-fit: none; object-position: 20% 12px', { box: { x: 20, y: 20, w: 90, h: 90 } }),
      still('phone', mac ? 'photo.heic' : 'photo.png', 0.75, 'object-fit: fill', { box: { x: 200, y: 60, w: 100, h: 100 } }),
    ] },
    { clips: [
      still('whole', 'photo.png', 0),
      still('filled', 'photo.png', 0.25, 'object-fit: cover'),
      still('small', 'glass.png', 0.5, 'object-fit: scale-down'),
      { id: 'shot', src: 'chart.mp4', at: 0.75, time: [0, 0.25] },
    ] },
  ] }, { most: 3 });
});

test('what keyframes move is where it is in the browser: place, size, turn, crop, effects and their numbers', native, async t => {
  const clip = (id, src, at, animation, style = '', more = {}) => ({ id, src, at, time: [0, 0.5], style: `object-fit: cover; ${style}; animation: ${animation}`, ...more });
  await drawnAlike(t, { tracks: [
    { clips: [
      clip('push', 'wash.mp4', 0, 'push 0.5s ease-out both', 'border-radius: 12px', { box: { x: 80, y: 40, w: 160, h: 90 } }),
      clip('wipe', 'chart.mp4', 0.5, 'wipe 0.5s linear both, settle 0.25s ease both'),
      clip('soft', 'wash.mp4', 1, 'soft 0.5s linear both', 'filter: blur(var(--fx-blur, 0px)) brightness(var(--fx-brightness, 100%))'),
      clip('iris', 'chart.mp4', 1.5, 'iris 0.5s linear both', '--of-flip: x', { box: { x: 40, y: 20, w: 240, h: 135 } }),
      clip('dim', 'chart.mp4', 2, 'dim 0.5s linear both', 'filter: brightness(var(--fx-brightness, 100%))'),
    ] },
    { clips: [{ id: 'ground', src: 'wash.mp4', time: [0, 2.5], style: 'object-fit: cover; animation: drift 2s linear both' }] },
  ], keyframes: {
    push: 'from { translate: -60px 20%; opacity: 0; } to { translate: 0px 0px; opacity: 1; }',
    wipe: 'from { clip-path: inset(0% 100% 0% 0%); } to { clip-path: inset(0% 0% 0% 0%); }',
    settle: 'from { filter: brightness(2) blur(6px); } to { filter: brightness(1) blur(0px); }',
    soft: 'from { --fx-blur: 0px; --fx-brightness: 100%; } to { --fx-blur: 14px; --fx-brightness: 140%; }',
    iris: 'from { clip-path: circle(0% at 50% 50%); } to { clip-path: circle(60% at 50% 50%); }',
    dim: 'from { --fx-brightness: 100%; } to { --fx-brightness: 0%; }',
    drift: 'from { scale: 1; } to { scale: 1.23; }',
  } }, { seconds: 2.5, most: 3, strays: 4 });
  // A photo that moves is drawn from the photo for every frame. The browser draws it once, at its largest, and moves and
  // shrinks that: softer, and not what this is to be.
  await drawnAlike(t, { tracks: [{ clips: [clip('grow', 'upright.jpg', 0, 'pan 0.5s linear both')] }],
    keyframes: { pan: 'from { scale: 1; translate: 0px 0px; } to { scale: 1.12; translate: -9px 5px; }' } }, { seconds: 0.5, most: 6, strays: 40 });
});

test('a turn, a zoom, a flip and a mask are the browser\'s, but for the smooth edges of turned footage', native, async t => {
  const box = { x: 60, y: 40, w: 200, h: 100 };
  const looks = [
    ['photo.png', 'object-view-box: inset(3% 7% 13% 2%)', { x: 0, y: 0, w: 320, h: 180 }],
    ['chart.mp4', 'object-fit: contain; object-view-box: inset(0% 60% 0% 20%)', box],
    ['photo.png', '--of-flip: x', { ...box, r: 12 }],
    ['chart.mp4', '--of-flip: y; clip-path: inset(0% 20% 10% 0%); border-radius: 30px 0 0 0', box],
    ['chart.mp4', 'mask-image: radial-gradient(ellipse 40% 30% at 45% 60%, #000 80%, transparent 120%)', box],
    ['photo.png', 'mask-image: linear-gradient(to right, transparent, #000 20%, #000 80%, transparent); border: 4px solid #0cf', box],
    ['chart.mp4', 'mask-image: linear-gradient(110deg, transparent 20%, #000 25%, #000 75%, transparent 80%), linear-gradient(200deg, transparent 20%, #000 25%, #000 75%, transparent 80%); mask-composite: intersect', box],
    ['photo.png', 'mask-image: linear-gradient(#000, #000), linear-gradient(110deg, transparent 20%, #000 25%, #000 75%, transparent 80%); mask-composite: exclude', box],
  ];
  const { seconds, tracks } = album(looks);
  for (const scale of [1, 2]) await drawnAlike(t, { tracks }, { seconds, scale, most: 2, strays: 8 });
  const turned = album([['chart.mp4', '', { ...box, r: 20 }], ['wash.mp4', 'border-radius: 20px', { ...box, r: -8 }]]);
  await drawnAlike(t, { tracks: turned.tracks }, { seconds: turned.seconds, most: 24, strays: 620, mean: 0.6 });
});

test('the moves of a transition are the browser\'s: a soft wipe, a flip, a squeeze, a spin of footage its box cuts', native, async t => {
  const clip = (id, src, at, animation, more = {}) => ({ id, src, at, time: [0, 0.75], style: `object-fit: cover; animation: ${animation} 0.75s linear both`, ...more });
  const wipe = 'mask-image: linear-gradient(90deg, #000 40%, transparent 60%); mask-size: 300% 100%; mask-repeat: no-repeat;';
  const keyframes = {
    wiped: `from { ${wipe} mask-position: 100% 0; } to { ${wipe} mask-position: 0 0; }`,
    turned: '0% { rotate: y 0deg; } 100% { rotate: y 140deg; }',
    squeezed: 'from { scale: 0 1; transform-origin: 100% 50%; } to { scale: 1 1; transform-origin: 100% 50%; }',
    spun: 'from { rotate: 9deg; scale: .93; } to { rotate: 31deg; scale: .81; }',
  };
  const box = { x: 40, y: 20, w: 237, h: 113 }, ground = { clips: [{ id: 'ground', src: 'wash.mp4', time: [0, 2.25] }] };
  for (const scale of [1, 2]) await drawnAlike(t, { tracks: [
    { clips: [clip('wipe', 'chart.mp4', 0, 'wiped'), clip('flip', 'chart.mp4', 0.75, 'turned', { box }), clip('squeeze', 'chart.mp4', 1.5, 'squeezed')] }, ground,
  ], keyframes }, { seconds: 2.25, scale, most: 3, strays: 4 });
  // Turned footage with nothing sharp in it: its edges are what is left, and it lies on whole pixels of its own box.
  await drawnAlike(t, { tracks: [{ clips: [clip('spin', 'wash.mp4', 0, 'spun', { box })] }], keyframes }, { seconds: 0.75, most: 3, strays: 640, mean: 0.25 });
});

test('a page of one color with footage over it is a layer of its own, as the white of a dip; any other page behind footage is the browser\'s', native, async t => {
  mkdirSync(join(dir, 'transitions'), { recursive: true });
  writeFileSync(join(dir, 'transitions/white.html'), WHITE_PAGE);
  writeFileSync(join(dir, 'teal.html'), WHITE_PAGE.replace('#fff', '#0a7f8c'));
  writeFileSync(join(dir, 'drawn.html'), WHITE_PAGE.replace('<script>', '<p>words</p><script>'));
  assert.deepEqual(await Promise.all(['transitions/white.html', 'teal.html', 'drawn.html', 'chart.mp4', 'none.html'].map(name => pageInk(join(dir, name)))),
    ['#ffffff', '#0a7f8c', null, null, null]);
  writeFileSync(join(dir, 'mark.html'), '<style>body{margin:0}div{margin:20px;width:60px;height:20px;background:#fffc}</style><div></div>'
    + '<script>window.film={width:320,height:180,duration:2,frame(){}}</script>');
  const shots = under => [
    { clips: [{ id: 'mark', src: 'mark.html', at: 0.5, time: [0, 1] }] },
    { clips: [{ id: 'one', src: 'chart.mp4', time: [0, 1], overrides: [{ fade: [0, 0.5] }] }, { id: 'two', src: 'wash.mp4', at: 1, time: [0, 1], style: 'object-fit: cover', overrides: [{ fade: [0.5, 0] }] }] },
    { clips: under },
  ];
  const plan = await drawnAlike(t, { tracks: shots([
    { id: 'white', src: 'transitions/white.html', at: 0.5, time: [0, 1] },
    { id: 'teal', src: 'teal.html', at: 1.5, time: [0, 0.5], overrides: [{ fade: [0.25, 0] }] },
  ]) }, { seconds: 2 });
  assert.deepEqual([...plan.inks], [['white', '#ffffff'], ['teal', '#0a7f8c']]);
  // One over the picture is drawn with the other pages there; one that does not fill the stage, and one with more on it, are the browser's.
  writeFileSync(join(dir, 'film.html'), filmHtml({ stage, tracks: [
    { clips: [{ id: 'over', src: 'teal.html', time: [0, 0.5] }] },
    { clips: [{ id: 'shot', src: 'chart.mp4', time: [0, 3] }] },
    { clips: [{ id: 'small', src: 'teal.html', at: 1, time: [0, 1], box: { x: 0, y: 0, w: 200, h: 180 } }, { id: 'words', src: 'drawn.html', at: 2, time: [0, 1] }] },
  ] }));
  const probe = await open(dir, { browser });
  t.after(() => probe.close());
  const { inks, chunks } = await planMetal({ probe, size: stage, scale: 1, first: 0, last: 3 * fps, fps, end: 3, plain: new Set([join(dir, 'chart.mp4')]) });
  assert.equal(inks.size, 0);
  assert.deepEqual(chunks.map(c => [c.a, c.b, c.mode]), [[0, fps / 2, 'motion'], [fps / 2, fps, 'metal'], [fps, 3 * fps, 'browser']]);
  // Nor is one a picture of one color that is cut, seen through a mask, given other colors, or turned.
  const odd = ['clip-path: inset(0% 50% 0% 0%)', 'mask-image: linear-gradient(#000, transparent)', 'filter: brightness(50%)', 'border-radius: 40px', 'mix-blend-mode: multiply',
    ...['cut', 'dim', 'veil', 'lean'].map(name => `animation: ${name} 0.25s linear both`)];
  writeFileSync(join(dir, 'film.html'), filmHtml({ stage, keyframes: { cut: 'from { clip-path: inset(0% 0% 0% 0%); } to { clip-path: inset(0% 90% 0% 0%); }', dim: 'from { filter: brightness(1); } to { filter: brightness(.2); }',
    veil: 'from { mask-image: linear-gradient(#000, #000); } to { mask-image: linear-gradient(#000, transparent); }', lean: 'from { rotate: 0deg; } to { rotate: 30deg; }' }, tracks: [
    { clips: [{ id: 'shot', src: 'chart.mp4', time: [0, 3], box: { x: 100, y: 50, w: 120, h: 80 } }] },
    { clips: odd.map((style, i) => ({ id: 'odd' + i, src: 'teal.html', at: i / 4, time: [0, 0.25], style })) },
  ] }));
  const other = await open(dir, { browser });
  t.after(() => other.close());
  const read = await planMetal({ probe: other, size: stage, scale: 1, first: 0, last: 3 * fps, fps, end: 3, plain: new Set([join(dir, 'chart.mp4')]) });
  assert.deepEqual([...read.inks], []);
  assert.deepEqual(read.chunks.flatMap(c => Array(c.b - c.a).fill(c.mode)), Array.from({ length: 3 * fps }, (_, f) => f < odd.length * 2 ? 'browser' : 'metal'));
});

test('every blend lays a clip over the ones under it as the browser does', native, async t => {
  const modes = ['multiply', 'screen', 'overlay', 'darken', 'lighten', 'color-dodge', 'color-burn', 'hard-light', 'soft-light', 'difference', 'exclusion', 'hue', 'saturation', 'color', 'luminosity'];
  const over = src => ({ seconds: modes.length / fps, tracks: [
    { clips: modes.map((mode, i) => ({ id: mode, src, at: i / fps, time: [0, 1 / fps], box: { x: 40, y: 20, w: 200, h: 140 }, style: `object-fit: cover; opacity: .8; mix-blend-mode: ${mode}` })) },
    { clips: [{ id: 'ground', src: 'chart.mp4', time: [0, modes.length / fps] }] },
  ] });
  for (const src of ['glass.png', 'wash.mp4']) {
    const { seconds, tracks } = over(src);
    await drawnAlike(t, { tracks }, { seconds, most: 4, strays: 16 });
  }
});

test('footage at any pace, or one that changes, shows the picture the browser seeks to', native, async t => {
  const shot = (id, at, more) => ({ id, src: 'chart.mp4', at, style: 'object-fit: cover; opacity: .9', ...more });
  await drawnAlike(t, { tracks: [{ clips: [
    shot('fast', 0, { time: [0, 2], speed: 4 }), shot('slow', 0.5, { time: [0, 0.25], speed: 0.5 }),
    shot('ramp', 1, { time: [0, 3], speedCurve: [[0, 1], [1.5, 6], [3, 2]] }),
  ] }] }, { seconds: 1.75 });
  // Footage whose sound comes first has no picture till its own does.
  await drawnAlike(t, { tracks: [{ clips: [
    { id: 'late', src: 'late.mp4', time: [0, 0.75] }, { id: 'later', src: 'late.mp4', at: 0.75, time: [0.1, 0.6], speed: 0.5 }, { id: 'last', src: 'late.mp4', at: 1.75, time: [1, 1.5], style: 'opacity: .9' },
  ] }] }, { seconds: 2.25 });
});

test('footage whose sound goes on without it stays at its last picture', native, async t => {
  await drawnAlike(t, { tracks: [
    { clips: [{ id: 'on', src: 'short.mp4', time: [0.5, 1.75] }, { id: 'after', src: 'short.mp4', time: [1.25, 1.75], at: 1.25 }] },
  ] }, { seconds: 1.75 });
});

test('a film that says how its page looks is composed too: the color under its clips, a reset, a face, classes beside captions', native, async t => {
  writeFileSync(join(dir, 'words.vtt'), 'WEBVTT\n\n00:00.250 --> 00:00.750 line:80%\n<c.loud>Words</c> of it\n');
  const words = { clips: [], captions: { src: 'words.vtt', kind: 'captions' } }, ground = 'html, body { margin: 0; padding: 0; background: #16302c; font-family: sans-serif; overflow: hidden }';
  const shots = [{ clips: [{ id: 'shot', src: 'wash.mp4', time: [0, 0.75], style: 'object-fit: contain' }, { id: 'small', src: 'chart.mp4', at: 0.75, time: [0, 0.25], box: { x: 40, y: 20, w: 200, h: 100 }, style: 'opacity: .6' },
    { id: 'whole', src: 'chart.mp4', at: 1, time: [0, 0.25] }, { id: 'round', src: 'photo.png', at: 1.25, time: [0, 0.25], style: 'object-fit: cover; border-radius: 40px; mix-blend-mode: screen' }] }];
  const reset = '*, *::before, *::after { box-sizing: border-box; margin: 0; padding: 0 } @font-face { font-family: Shown; src: local("Helvetica") }';
  for (const scale of [1, 2]) await drawnAlike(t, { css: `${reset} ${ground} #round, .still { filter: brightness(120%) }`, tracks: [words, ...shots] }, { seconds: 1.5, scale, strays: 2 });
  await drawnAlike(t, { css: 'body { background: #f4efe6 } video { opacity: .7 }', tracks: shots }, { seconds: 1.5 });
  // Footage that fills its box hides a color behind it, and nobody sees what is said for the pointer.
  const filling = 'video { width: 100%; height: 100%; object-fit: cover; background: #0c0; pointer-events: none } @keyframes small { from { scale: 1.2 } to { scale: 1 } }';
  const filled = [{ clips: [{ id: 'filled', src: 'wash.mp4', time: [0, 1.5], style: 'animation: small 1.5s linear both' }] }];
  await drawnAlike(t, { css: filling, tracks: filled }, { seconds: 1.5 });
  await drawnAlike(t, { css: 'html { background: #203040 } body { background: transparent }', tracks: [{ clips: [{ id: 'late', src: 'late.mp4', time: [0, 0.5] }] }] }, { seconds: 0.5 });
  /** How a film is planned, a letter a frame. @param {string} css @param {any[]} tracks */
  const planned = async (css, tracks) => {
    writeFileSync(join(dir, 'film.html'), filmHtml({ stage, tracks }).replace('</head>', `<style>${css}</style>\n</head>`));
    const probe = await open(dir, { browser });
    try {
      const plan = await planMetal({ probe, size: stage, scale: 1, first: 0, last: 12, fps, end: 1.5, plain: new Set([join(dir, 'chart.mp4'), join(dir, 'wash.mp4')]) });
      return plan && plan.chunks.map(c => c.mode[0].repeat(c.b - c.a)).join('');
    } finally { await probe.close(); }
  };
  assert.equal(await planned(filling, filled), 'm'.repeat(12));
  assert.equal(await planned(filling.replace('cover', 'contain'), filled), null, 'the color is seen beside it');
  // Footage over the captions keeps those frames in the browser, and no others.
  assert.equal(await planned(ground, [{ clips: [{ id: 'over', src: 'chart.mp4', at: 0.5, time: [0, 0.25], box: { x: 0, y: 0, w: 90, h: 50 } }] }, words, ...shots]), 'mmmmbbmmmmmm');
  // A rule that may be about the captions, or a page the compositor does not know, leaves the whole film there.
  for (const css of ['.loud { color: red }', '.cue-text { opacity: .5 }', 'span { color: red }', '.shot .loud { color: red }', 'body { background: linear-gradient(red, blue) }', 'body { background: rgba(0, 0, 0, .5) }',
    'html, body { background: transparent }', 'body { filter: blur(2px) }', '* { image-rendering: pixelated }', 'body { image-rendering: pixelated }', '@media screen { video { opacity: .5 } }']) {
    assert.equal(await planned(css, [words, ...shots]), null, css);
  }
});

/** Looks a moment each, one after another. @param {[src: string, style: string, box?: object][]} looks */
const album = (looks, fallback = { x: 60, y: 40, w: 200, h: 100 }) => ({ seconds: looks.length / fps, tracks: [{ clips: looks.map(([src, style, box = fallback], i) =>
  ({ id: 'c' + i, src, at: i / fps, time: [0, 1 / fps], style: 'object-fit: cover; ' + style, box })) }] });

test('round corners, strokes and shadows are the browser\'s, on whole pixels or between them', native, async t => {
  const between = { x: 60.4, y: 40.3, w: 200.3, h: 100.6 };
  const { seconds, tracks } = album([
    ['chart.mp4', 'border-radius: 20px; outline: 5px solid #fff; outline-offset: -2.5px'],
    ['photo.png', 'border-radius: 10px 40px 0 60px; outline: 4px solid #ffffff66; opacity: .7'],
    ['photo.png', 'border: 6px solid #fc0; border-radius: 20px; box-shadow: 0 0 24px 4px #38f'],
    ['chart.mp4', 'object-fit: contain; border: 6px solid #fc0; box-sizing: border-box; border-radius: 30px; box-shadow: 0 0 20px red'],
    ['chart.mp4', 'border-radius: 20px; box-shadow: 4px 8px 4px #fc0, 0 0 40px 10px #38f'],
    ['photo.png', 'border-radius: 50%; box-shadow: 30px 20px 10px -4px #3f3, 0 0 60px #fc0', { x: 100, y: 30, w: 120, h: 120 }],
    ['chart.mp4', 'border-radius: 20px', between],
    ['photo.png', 'border-radius: 20px', { x: 60, y: 40, w: 200, h: 100, r: 20 }],
  ]);
  await drawnAlike(t, { tracks }, { seconds, most: 6, strays: 3, soft: 10 });
  await drawnAlike(t, { tracks }, { seconds, most: 6, strays: 6, soft: 10, scale: 2 });
});

test('blurs, drop shadows and cuts to a shape are the browser\'s', native, async t => {
  const blurs = album([
    ['photo.png', 'filter: blur(2px)'],
    ['chart.mp4', 'filter: brightness(1.2) blur(12px) contrast(1.3)', { x: 0, y: 0, w: 320, h: 180 }],
    ['chart.mp4', 'filter: drop-shadow(6px 8px 5px #fc0)'],
    ['glass.png', 'object-fit: contain; filter: drop-shadow(4px 4px 0 #fc0) drop-shadow(0 0 20px #fff8)'],
  ]);
  await drawnAlike(t, { tracks: blurs.tracks }, { seconds: blurs.seconds, most: 8, mean: 1 });
  const cuts = album([
    ['photo.png', 'clip-path: inset(10.3% 5% 20% 12%); box-shadow: 0 0 30px #fc0'],
    ['chart.mp4', 'clip-path: inset(10.3% 5% 20% 12%); filter: grayscale(1)', { x: 60.4, y: 40.3, w: 200.3, h: 100.6 }],
    ['chart.mp4', 'clip-path: inset(10.3% 5% 20% 12% round 20px)'],
    ['photo.png', 'clip-path: circle(40% at 50% 60%)'],
    ['chart.mp4', 'clip-path: ellipse(40% 30% at 45% 50%)'],
    ['photo.png', 'clip-path: polygon(50% 0%, 100% 100%, 0% 80%)'],
    ['chart.mp4', 'clip-path: polygon(50% 0%, 79% 91%, 2% 35%, 98% 35%, 21% 91%)'],
    ['photo.png', 'clip-path: polygon(evenodd, 50% 0%, 79% 91%, 2% 35%, 98% 35%, 21% 91%)'],
  ]);
  for (const scale of [1, 2]) await drawnAlike(t, { tracks: cuts.tracks }, { seconds: cuts.seconds, most: 5, strays: 3, scale });
});

test('what a clip fills the stage behind it with is the browser\'s: its picture blurred or a color, on its own or one with the clip', native, async t => {
  const tall = { x: 110, y: 0, w: 100, h: 180 }, whole = { x: 0, y: 0, w: 320, h: 180 };
  const { seconds, tracks } = album([
    ['wash.mp4', 'object-fit: contain; --of-fill: blur', whole],
    ['chart.mp4', '--of-fill: blur 12', tall],
    ['photo.png', '--of-fill: blur 100', tall],
    ['sideways.jpg', 'object-fit: contain; --of-fill: blur 60; opacity: .6', whole],
    ['wash.mp4', 'object-fit: contain; --of-fill: #ff880080; filter: brightness(.6)', whole],
    ['chart.mp4', '--of-fill: blur 20; filter: brightness(.6) saturate(.5); mix-blend-mode: screen', tall],
    // Not plainly on it: the two are one.
    ['chart.mp4', 'object-fit: contain; --of-fill: blur; animation: small 1s both', whole],
    ['wash.mp4', '--of-fill: blur 60; border-radius: 16px; opacity: .5', tall],
    ['chart.mp4', '--of-fill: blur 25; clip-path: circle(40%); mix-blend-mode: multiply; opacity: .8', tall],
    ['chart.mp4', 'object-fit: contain; --of-fill: rebeccapurple; animation: small 1s both; opacity: .4', whole],
    ['glass.png', 'object-fit: contain; --of-fill: blur 60; border-radius: 12px; opacity: .5', { x: 60, y: 20, w: 200, h: 130 }],
    ['wash.mp4', '--of-fill: blur; animation: away 1s both; opacity: .7', tall],
  ]);
  const film = { tracks: [...tracks, { clips: [{ id: 'ground', src: 'chart.mp4', time: [0, seconds] }] }],
    keyframes: { small: 'from { scale: .7; } to { scale: .7; }', away: 'from { translate: 400px 0px; } to { translate: 400px 0px; }' } };
  await Promise.all([1, 2].map(scale => drawnAlike(t, film, { seconds, most: 3, strays: 3, soft: 16, scale })));
  await drawnAlike(t, { tracks: [
    { clips: [{ id: 'out', src: 'wash.mp4', time: [0, 1], style: 'object-fit: contain; --of-fill: blur; animation: near 1s linear both', overrides: [{ fade: [0.25, 0.5] }] }] },
    { clips: [{ id: 'in', src: 'chart.mp4', at: 0.5, time: [0, 0.5], style: '--of-fill: blur 30', box: tall }] },
  ], keyframes: { near: 'from { scale: .6; } to { scale: .9; }' } }, { soft: 6 });

  // Read where the page has the two in a group of its own, which stays as it was.
  const probe = await open(dir, { browser });
  t.after(() => probe.close());
  await probe.film.seek(0.125);
  const state = () => probe.film.page.evaluate(() => [document.querySelectorAll('[data-film-fill-group]').length, document.body.outerHTML.replace(' data-film-fill-group=""', '')]);
  const held = await state();
  assert.equal(held[0], 1);
  const read = await metalLayers(probe.film.page, fps, fps, 1, 0, false, true);
  assert.deepEqual(read.frames[1].map(l => [l.id, Math.round(l.opacity * 100) / 100, l.behind.plain]), [['out', 0.5, false]]);
  assert.deepEqual(await state(), held);
  assert.ok((await metalWindows(probe.film.page, 0, fps, fps, 1) ?? []).every(w => w.blocked), 'other compositors keep to what they draw');
});

test('a turned, fading clip of a draft is cut out as in the browser, how much of it shows in its own coverage', { ...native, skip: none ?? (!mac && 'a draft\'s layers are the Mac compositor\'s') }, async () => {
  const draw = async (name, how) => {
    const out = join(dir, name + '.mov');
    const timeline = filmHtml({ stage, tracks: [{ clips: [{ id: 'shot', src: 'camera.mp4', time: [0, 1], style: 'object-fit: cover; opacity: .9',
      box: { x: 40, y: 30, w: 200, h: 100, r: 12 }, overrides: [{ fade: [0.5, 0.25] }] }] }] });
    writeFileSync(join(dir, 'film.html'), timeline);
    const result = await render([dir], { timeline, fps, out, workers: 1, format: AS_DRAWN, draftLayer: true, draftStaging: true,
      alpha: true, silent: true, holdStill: true, onProgress() {}, ...how });
    return { result, raw: ffmpeg(['-i', out, '-pix_fmt', 'rgba', '-f', 'rawvideo', '-']) };
  };
  const chip = await draw('chip', {}), page = await draw('page', { metal: false });
  assert.equal(chip.result.composed, fps);
  assert.equal(page.result.composed, undefined);
  assert.equal(chip.raw.length, page.raw.length);
  assert.equal(chip.raw.length, stage.w * stage.h * 4 * fps);
  let clear = 0, solid = 0, edge = 0;
  for (let i = 0; i < page.raw.length; i += 4) {
    const a = page.raw[i + 3], b = chip.raw[i + 3];
    if (Math.abs(a - b) > 2) { edge++; continue; }
    if (a === 0) { clear++; continue; }
    if (a > 100) { solid++; for (let k = 0; k < 3; k++) assert.ok(Math.abs(page.raw[i + k] - chip.raw[i + k]) <= 4, `pixel ${i / 4}: ${[...page.raw.subarray(i, i + 4)]} and ${[...chip.raw.subarray(i, i + 4)]}`); }
  }
  // Only along its edges, which are smooth here and stepped there, is it another shape.
  assert.ok(edge <= fps * 2 * 620 && clear > 100_000 && solid > 50_000, JSON.stringify({ edge, clear, solid }));
});

test('a photo with a clock, a filter of the page or a stranger\'s colors stays in the browser', native, async t => {
  writeFileSync(join(dir, 'drawing.svg'), '<svg xmlns="http://www.w3.org/2000/svg" width="40" height="30"><rect width="40" height="30" fill="red"/></svg>');
  ffmpeg(['-f', 'lavfi', '-i', 'testsrc2=s=80x60:r=4:d=1', join(dir, 'moving.gif')]);
  for (const src of ['drawing.svg', 'moving.gif']) {
    writeFileSync(join(dir, 'film.html'), filmHtml({ stage, tracks: [{ clips: [{ id: 'p', src, time: [0, 1] }] }] }));
    const probe = await open(dir, { browser });
    t.after(() => probe.close());
    assert.ok((await metalWindows(probe.film.page, 0, fps, fps, 1, false, true)).every(w => w.blocked), src);
    assert.equal(await metalLayers(probe.film.page, fps, fps, 1, 0, false, true), null, src);
  }
  if (!mac) return;
  execFileSync('/usr/bin/sips', ['-s', 'format', 'jpeg', '-m', '/System/Library/ColorSync/Profiles/Generic CMYK Profile.icc', join(dir, 'photo.png'), '--out', join(dir, 'print.jpg')], { stdio: 'ignore' });
  const look = metalLook({ still: true, natural: [900, 500], box: [320, 180], matrix: [1, 0, 0, 1, 0, 0], fit: 'contain', position: '50% 50%', opacity: 1, blend: 'normal', filter: 'none' }, 1, [320, 180]);
  await assert.rejects(drawRaw({ width: 320, height: 180, movies: [], stills: [{ file: join(dir, 'print.jpg'), size: [900, 500] }], looks: [look], frames: [[{ still: 0, look: 0 }]] }), /unsupported/);
});

test('a look is worked out in the picture\'s own pixels, and one not known is refused', () => {
  assert.deepEqual(fitted([200, 100], [100, 100], 'cover', '50% 50%'), [-50, 0, 200, 100]);
  assert.deepEqual(fitted([200, 100], [100, 100], 'contain', '0% 100%'), [0, 50, 100, 50]);
  assert.deepEqual(fitted([200, 100], [100, 100], 'none', 'calc(50% - 4px) 10px'), [-54, 10, 200, 100]);
  assert.deepEqual(fitted([20, 10], [100, 100], 'scale-down', '50% 50%'), [40, 45, 20, 10]);
  assert.throws(() => fitted([20, 10], [100, 100], 'cover', 'left 4px top'), /object-position/);
  const photo = { still: true, natural: /** @type {[number, number]} */ ([800, 400]), box: /** @type {[number, number]} */ ([200, 100]), matrix: [1, 0, 0, 1, 10, 20],
    fit: 'contain', position: '50% 50%', opacity: 0.5, blend: 'normal', filter: 'none' };
  const rows = look => Object.fromEntries(['turn', 'at', 'picture', 'crop', 'source', 'style', 'bounds', 'inside', 'core', 'rx', 'ry', 'line', 'lineInk', 'masks']
    .map((name, i) => [name, look.slice(i * 4, i * 4 + 4)]));
  assert.deepEqual(rows(metalLook(photo, 1, [640, 360])), { turn: [1, 0, 0, 1], at: [-10, -20, 200, 100], picture: [0, 0, 200, 100],
    crop: [0, 0, 200, 100], source: [1, 1.525, 0, 0], style: [0.5, 0, 0, 0], bounds: [9, 19, 211, 121], inside: [9, 19, 211, 121],
    core: [10, 20, 210, 120], rx: [0, 0, 0, 0], ry: [0, 0, 0, 0], line: [0, 0, 0, 0], lineInk: [0, 0, 0, 0], masks: [0, 0, 0, 0] });
  assert.equal(metalLook(photo, 1, [640, 360]).length, LOOK);
  // A quarter turn about the corner, twice the size, on a stage delivered at twice its own.
  const { turn, at, picture, crop } = rows(metalLook({ ...photo, matrix: [0, 2, -2, 0, 100, 0] }, 2, [640, 360]));
  assert.deepEqual([turn, at, picture, crop], [[0, 1, -1, 0], [-0, 200, 800, 400], [0, 0, 800, 400], [0, 0, 800, 400]]);
  // A stroke and what is cast behind a picture reach beyond it, a blur beyond them all; a cut comes after a blur.
  const dressed = { ...photo, radius: ['10px', '150px', '0px', '20%'], outline: { width: 6, offset: -3, color: 'rgb(255, 0, 0)' }, shadow: 'rgba(0, 0, 0, 0.5) 0px 8px 20px 4px' };
  const worn = rows(metalLook(dressed, 1, [640, 360]));
  assert.deepEqual([worn.rx, worn.ry, worn.line, worn.lineInk], [[20 / 3, 100, 0, 80 / 3], [20 / 3, 100, 0, 40 / 3], [-3, -3, 3, 3], [1, 0, 0, 1]]);
  assert.deepEqual(worn.bounds, [0, 0, 245, 163]);
  const soft = rows(metalLook({ ...dressed, filter: 'blur(5px)', clip: 'inset(0% 0% 0% 50%)' }, 1, [640, 360]));
  assert.deepEqual([soft.bounds, soft.inside], [[109, 19, 211, 121], [92, 2, 228, 138]]);
  // A zoom fits the part it keeps, and what lies beyond it is there too; a mask is what each of its layers leaves along the way.
  assert.deepEqual(rows(metalLook({ ...photo, view: 'inset(0% 50% 0% 0%)' }, 1, [640, 360])).picture, [50, 0, 200, 100]);
  const faded = metalLook({ ...photo, mask: 'linear-gradient(90deg, rgb(0, 0, 0) 25%, rgba(0, 0, 0, 0) 75%), radial-gradient(circle 40px at 25% 50%, rgb(0, 0, 0), rgba(0, 0, 0, 0))', meets: 'intersect, intersect' }, 1, [640, 360]);
  assert.deepEqual(rows(faded).masks, [9, 10, 0, 0]);
  assert.deepEqual(faded.slice(LOOK - 80, LOOK - 56).map(v => Number(v.toFixed(6)) + 0), [0.005, 0, 0, 0, 0.25, 0.75, 0.75, 0.75, 1, 0, 0, 0, 50, 50, 0.025, 0.025, 0, 1, 1, 1, 1, 0, 0, 0]);
  // A photo cut by its box is drawn from the photo itself, however small it is shown.
  assert.equal(rows(metalLook({ ...photo, fit: 'cover', box: [50, 50] }, 1, [640, 360])).source[1], 0);
  assert.equal(metalLook({ ...photo, opacity: 0 }, 1, [640, 360]), null);
  assert.equal(metalLook({ ...photo, matrix: [1, 0, 0, 1, 700, 0] }, 1, [640, 360]), null);
  for (const odd of [{ matrix: [1, 0, 0.5, 1, 0, 0] }, { blend: 'plus-lighter' }, { filter: 'url("#tone")' }, { fit: 'stretch' }, { shadow: 'rgb(0, 0, 0) 0px 0px 4px 0px inset' },
    { matrix: [1, 0, 0, 2, 0, 0], filter: 'blur(2px)' }, { clip: 'path("M0 0h9v9z")' }, { outline: { width: 2, offset: 0, color: 'color(srgb 1 0 0)' } },
    { view: 'inset(10% round 4px)' }, { mask: 'url("#m")' }, { mask: 'conic-gradient(rgb(0, 0, 0), rgba(0, 0, 0, 0))' },
    ...[['300% 100%', '100% 0%', 'round'], ['50% 100%', '0% 0%', 'repeat'], ['300% 100%', '120% 0%', 'repeat'], ['cover', '0% 0%', 'repeat']].map(tile => ({ mask: 'linear-gradient(rgb(0, 0, 0), rgb(0, 0, 0))', tile })), { mask: Array(5).fill('linear-gradient(rgb(0, 0, 0), rgb(0, 0, 0))').join(', ') }]) {
    assert.throws(() => metalLook({ ...photo, ...odd }, 1, [640, 360]), /unsupported/);
  }
});
