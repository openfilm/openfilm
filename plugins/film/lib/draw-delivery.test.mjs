import assert from 'node:assert/strict';
import { execFileSync } from 'node:child_process';
import { mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { after, before, test } from 'node:test';
import { composeChip, composes } from 'openfilm/kernel/compose';
import { noCompositor } from './draw-raw.mjs';
import { filmHtml } from './film-doc.mjs';
import { render } from './render.mjs';

// Whole exports that ask for the compositor for any graphics chip: it draws what it can, a browser the rest, and the film
// is the one a browser alone makes.
const none = noCompositor() ?? (composes() ? null : 'the compositor for any graphics chip');
const there = { skip: none ?? false, timeout: process.platform === 'darwin' ? 180_000 : 900_000 };
const stage = { w: 320, h: 180 }, fps = 8, home = process.env.OPENFILM_SHARED_HOME;
let dir;

const ffmpeg = args => execFileSync('ffmpeg', ['-v', 'error', ...args], { maxBuffer: 2 ** 28 });
const says = 'setparams=range=tv:colorspace=bt709:color_primaries=bt709:color_trc=iec61966-2-1';
before(() => {
  if (none) return;
  dir = mkdtempSync(join(tmpdir(), 'of-draw-delivery-'));
  process.env.OPENFILM_SHARED_HOME = join(dir, 'home');
  const footage = (source, name) => ffmpeg(['-f', 'lavfi', '-i', source, '-vf', `scale=out_color_matrix=bt709:out_range=tv,format=yuv420p,${says}`,
    '-c:v', 'libx264', '-crf', '8', '-pix_fmt', 'yuv420p', join(dir, name)]);
  footage(`testsrc2=s=320x180:r=${fps}:d=4`, 'chart.mp4');
  footage(`gradients=s=640x360:r=${fps}:d=4:c0=0x2060d0:c1=0xf0a020:c2=0x208040:n=3:seed=4:speed=0.02`, 'wash.mp4');
  ffmpeg(['-f', 'lavfi', '-i', 'testsrc2=s=900x500', '-frames:v', '1', '-pix_fmt', 'rgb24', join(dir, 'photo.png')]);
  const lines = [];
  for (let b = 0; b < 9; b++) for (let g = 0; g < 9; g++) for (let r = 0; r < 9; r++) lines.push([(r / 8) ** 0.8, g / 8 * 0.9, (b / 8) ** 1.2].map(v => v.toFixed(6)).join(' '));
  writeFileSync(join(dir, 'warm.cube'), 'LUT_3D_SIZE 9\n' + lines.join('\n') + '\n');
  writeFileSync(join(dir, 'title.html'), '<style>body{margin:0}div{margin:40px;width:200px;height:60px;border-radius:12px;background:#fffc}</style><div></div>'
    + '<script>window.film={width:320,height:180,duration:4,frame(){}}</script>');
  writeFileSync(join(dir, 'drawn.html'), '<style>body{margin:0;background:#123}i{position:absolute;top:60px;width:60px;height:60px;background:#fc0}</style><i></i>'
    + '<script>const box=document.querySelector("i");window.film={width:320,height:180,duration:4,frame(t){box.style.left=t*200+"px"}}</script>');
});
after(() => {
  if (home == null) delete process.env.OPENFILM_SHARED_HOME; else process.env.OPENFILM_SHARED_HOME = home;
  if (dir) rmSync(dir, { recursive: true, force: true });
});

/** An export and its pictures, a quarter as wide. */
async function exported(name, tracks, keyframes, how = {}) {
  const timeline = filmHtml({ stage, tracks, keyframes });
  writeFileSync(join(dir, 'film.html'), timeline);
  const out = join(dir, name + '.mp4'), routes = [];
  const { drawing } = await render([dir], { timeline, out, fps, workers: 1, silent: true, onProgress() {}, onChunkRoute: e => e && routes.push(e),
    ...(process.platform === 'darwin' ? { verifyDolbyPicture: { burn: false } } : {}), ...how });
  return { routes, drawn: drawing?.composeFrames ?? drawing?.metalFrames, drawing, pixels: ffmpeg(['-i', out, '-vf', 'scale=80:45:flags=area', '-pix_fmt', 'rgb24', '-f', 'rawvideo', '-']) };
}
/** The film as a browser alone makes it: from its pictures as JPEG, as every export takes them, and as they are. The first are
 * a level or two darker, more with some versions of FFmpeg, and the compositor's are not. */
async function browsers(name, tracks, keyframes) {
  const how = { metal: false, compose: false, straight: false };
  const made = [await exported(name, tracks, keyframes, how), await exported(name + '-as-drawn', tracks, keyframes, { ...how, fine: true })];
  for (const { drawn } of made) assert.equal(drawn, undefined);
  return made.map(({ pixels }) => pixels);
}
/** Every frame as good as the same as the browser's, one way or the other. */
function alike(a, all) {
  const size = 80 * 45 * 3;
  for (const b of all) assert.equal(a.length, b.length, 'as many frames');
  const far = Array.from({ length: a.length / size }, (_, f) => Number(Math.min(...all.map(b => {
    let sum = 0;
    for (let i = f * size; i < (f + 1) * size; i++) sum += Math.abs(a[i] - b[i]);
    return sum / size;
  })).toFixed(2)));
  assert.ok(far.every(v => v < 2), 'levels apart, a frame each: ' + far.join(' '));
  return far;
}

test('a chip draws what it can of a film and a browser the rest, and it is the film a browser makes', there, async t => {
  const chip = await composeChip();
  t.diagnostic(JSON.stringify(chip));
  assert.ok(chip, 'a chip is there');
  const tracks = [
    { clips: [{ id: 'title', src: 'title.html', at: 0.5, time: [0, 1], overrides: [{ fade: [0.25, 0.25] }] }] },
    { clips: [
      { id: 'round', src: 'chart.mp4', time: [0, 1], box: { x: 40, y: 20, w: 200, h: 120 }, style: 'object-fit: cover; border-radius: 20px; box-shadow: 0 0 20px #000' },
      { id: 'push', src: 'photo.png', at: 1, time: [0, 1], style: 'object-fit: cover; animation: push 1s linear both' },
      { id: 'one', src: 'chart.mp4', at: 2, time: [1, 2.5], style: 'object-fit: cover', overrides: [{ fade: [0, 0.5] }] },
      { id: 'canvas', src: 'drawn.html', at: 3.5, time: [0, 1] },
      { id: 'graded', src: 'wash.mp4', at: 4.5, time: [2, 3.5], style: 'object-fit: cover; --of-lut: url(warm.cube)' },
    ] },
    { clips: [{ id: 'ground', src: 'wash.mp4', time: [0, 1], style: 'object-fit: cover' }, { id: 'two', src: 'wash.mp4', at: 3, time: [1, 1.5], style: 'object-fit: cover' }] },
  ], keyframes = { push: 'from { scale: 1; } to { scale: 1.2; }' };
  const chips = await exported('chip', tracks, keyframes), alone = await browsers('browser', tracks, keyframes);
  t.diagnostic(JSON.stringify(chips.drawing));
  assert.equal(chips.drawing.composeFallbacks ?? chips.drawing.metalFallbacks, 0);
  assert.deepEqual([chips.drawn, chips.drawing.browserFrames], [40, 8]);
  t.diagnostic(alike(chips.pixels, alone).join(' '));
});

test('a part the chip gives up is the browser\'s, and so is a film where there is no chip', there, async t => {
  // A movie joined of two that are nothing alike: only its pictures say so, as they come.
  ffmpeg(['-f', 'lavfi', '-i', `testsrc2=s=640x360:r=${fps}:d=4`, '-vf', 'scale=out_color_matrix=bt601:out_range=pc,format=yuvj420p,setparams=range=pc:colorspace=smpte170m',
    '-c:v', 'libx264', '-crf', '8', join(dir, 'other.mp4')]);
  writeFileSync(join(dir, 'parts.txt'), ['chart.mp4', 'other.mp4'].map(part => `file '${join(dir, part).replaceAll('\\', '/')}'\n`).join(''));
  ffmpeg(['-f', 'concat', '-safe', '0', '-i', join(dir, 'parts.txt'), '-c', 'copy', join(dir, 'joined.mp4')]);
  const tracks = [{ clips: [{ id: 'a', src: 'wash.mp4', time: [0, 1], style: 'opacity: .8' }, { id: 'b', src: 'joined.mp4', at: 1, time: [3.5, 4.5], style: 'object-fit: cover; opacity: .8' }] }];
  const given = await exported('given', tracks), alone = await browsers('alone', tracks);
  t.diagnostic(JSON.stringify([given.drawing, given.routes]));
  assert.equal(given.drawn + given.drawing.browserFrames, 2 * fps);
  assert.ok(given.drawing.browserFrames >= fps);
  t.diagnostic(alike(given.pixels, alone).join(' '));

  // Node is no compositor: it finds no chip and draws nothing, and the film is made as it was before there was one. On
  // Windows that is not by a browser alone.
  const said = { exe: process.env.OPENFILM_COMPOSE_EXE, on: process.env.OPENFILM_COMPOSE }, set = (name, value) => { if (value == null) delete process.env[name]; else process.env[name] = value; };
  try {
    set('OPENFILM_COMPOSE', '0');
    const before = process.platform === 'win32' ? [(await exported('before', tracks)).pixels] : alone;
    set('OPENFILM_COMPOSE', said.on);
    set('OPENFILM_COMPOSE_EXE', process.execPath);
    assert.equal(await composeChip(), null);
    const without = await exported('without', tracks);
    assert.ok(!without.drawn);
    alike(without.pixels, before);
  } finally { set('OPENFILM_COMPOSE', said.on); set('OPENFILM_COMPOSE_EXE', said.exe); }
});
