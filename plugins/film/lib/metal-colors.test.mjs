import assert from 'node:assert/strict';
import { execFileSync, spawn, spawnSync } from 'node:child_process';
import { mkdirSync, mkdtempSync, readdirSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { after, before, test } from 'node:test';
import { holdsQuality } from 'openfilm/kernel/encoders';
import { metalExecutable, readable } from 'openfilm/kernel/macos-metal';
import { asIsCopies, gradeTables, metalFootage } from 'openfilm/kernel/seekable';
import { filmHtml } from './film-doc.mjs';
import { launch } from './host.mjs';
import { planMetal, sampleMetal } from './metal-timeline.mjs';
import { render } from './render.mjs';
import { open } from './shared.mjs';

// How the Mac's compositor makes colors of footage: by what the file says of itself, by what the browser takes a file
// that says nothing for, through the tables of a grade, or through what the browser makes of HDR.
const mac = process.platform === 'darwin' && process.arch === 'arm64'
  && spawnSync('ffmpeg', ['-version']).status === 0 && spawnSync('xcrun', ['-f', 'swiftc']).status === 0;
const native = { skip: !mac && 'the Mac compositor', timeout: 120_000 };
const stage = { w: 320, h: 180 }, fps = 8, home = process.env.OPENFILM_SHARED_HOME;
let dir, browser;

const ffmpeg = (args, input) => execFileSync('ffmpeg', ['-v', 'error', ...args], { input, maxBuffer: 2 ** 28 });
/** A .cube of `n` a side, each color through `f`. */
const cube = (name, n, f, head = '') => {
  const lines = [];
  for (let b = 0; b < n; b++) for (let g = 0; g < n; g++) for (let r = 0; r < n; r++)
    lines.push(f(...[r, g, b].map(v => v / (n - 1))).map(v => Math.min(1, Math.max(0, v)).toFixed(6)).join(' '));
  writeFileSync(join(dir, name), `${head}LUT_3D_SIZE ${n}\n${lines.join('\n')}\n`);
};
before(async () => {
  if (!mac) return;
  dir = mkdtempSync(join(tmpdir(), 'of-metal-colors-'));
  process.env.OPENFILM_SHARED_HOME = join(dir, 'home');
  // Soft and dull: a table learned of the browser is coarse where a color leaves the screen's range.
  const wash = size => `gradients=s=${size}:r=${fps}:d=3:c0=0x405060:c1=0xb0a080:c2=0x607058:n=3:seed=4:speed=0.02`;
  const footage = (name, says, how, { matrix = 'bt709', range = 'tv', pixels = 'yuv420p', size = '320x240' } = {}) => ffmpeg(['-f', 'lavfi', '-i', wash(size), '-vf',
    `scale=out_color_matrix=${matrix}:out_range=${range},format=${pixels},setparams=range=${range}:${says}`, ...how, join(dir, name)]);
  const h264 = ['-c:v', 'libx264', '-crf', '4'];
  const hevc = ['-c:v', 'hevc_videotoolbox', '-profile:v', 'main10', '-b:v', '20M', '-tag:v', 'hvc1'];
  const all = kind => `colorspace=${kind}:color_primaries=${kind}:color_trc=${kind}`;
  footage('shot.mp4', 'colorspace=bt709:color_primaries=bt709:color_trc=iec61966-2-1', h264);
  footage('silent.mp4', all('unknown'), h264);
  footage('full.mp4', all('bt709'), h264, { range: 'pc', pixels: 'yuvj420p' });
  footage('ten.mp4', all('bt709'), hevc, { pixels: 'p010le' });
  footage('hlg.mov', 'colorspace=bt2020nc:color_primaries=bt2020:color_trc=arib-std-b67', hevc, { matrix: 'bt2020', pixels: 'p010le' });
  // As FFmpeg makes a film of photos: every level used, and only the matrix said.
  for (const [name, size] of [['photos.mp4', '1280x720'], ['half.mp4', '640x480']])
    footage(name, 'colorspace=bt470bg:color_primaries=unknown:color_trc=unknown', h264, { matrix: 'bt601', range: 'pc', pixels: 'yuvj420p', size });
  footage('small.mp4', 'colorspace=smpte170m:color_primaries=bt709:color_trc=bt709', h264, { matrix: 'bt601' });
  footage('tiny.mp4', 'colorspace=bt2020nc:color_primaries=bt2020:color_trc=arib-std-b67', h264, { matrix: 'bt2020' });
  const joined = (name, ...parts) => {
    writeFileSync(join(dir, 'parts.txt'), parts.map(part => `file '${join(dir, part)}'\n`).join(''));
    ffmpeg(['-f', 'concat', '-safe', '0', '-i', join(dir, 'parts.txt'), '-c', 'copy', join(dir, name)]);
  };
  joined('alike.mp4', 'shot.mp4', 'shot.mp4');
  joined('joined.mp4', 'shot.mp4', 'photos.mp4');
  cube('warm.cube', 17, (r, g, b) => [r ** 0.8, g * 0.9 + 0.05 * r, b * b], 'TITLE "warm"\n# a comment\nDOMAIN_MIN 0 0 0\nDOMAIN_MAX 1 1 1\n\n');
  cube('faded.cube', 9, (r, g, b) => { const y = 0.3 * r + 0.6 * g + 0.1 * b; return [r, g, b].map(v => 0.08 + 0.8 * (y + 0.6 * (v - y))); });
  cube('wide.cube', 9, (r, g, b) => [r, g, b], 'DOMAIN_MIN 0 0 0\nDOMAIN_MAX 2 2 2\n');
  writeFileSync(join(dir, 'curve.cube'), 'LUT_1D_SIZE 2\n0 0 0\n0.5 0.5 0.5\n');
  browser = await launch();
});
after(async () => {
  await browser?.close();
  if (home == null) delete process.env.OPENFILM_SHARED_HOME; else process.env.OPENFILM_SHARED_HOME = home;
  if (dir) rmSync(dir, { recursive: true, force: true });
});

const helper = async plan => {
  const exe = await metalExecutable();
  return new Promise((resolve, reject) => {
    const child = spawn(exe, []), out = [], errors = [];
    child.stdout.on('data', data => out.push(data));
    child.stderr.on('data', data => errors.push(data));
    child.on('error', reject);
    child.on('close', code => code ? reject(new Error(String(Buffer.concat(errors)))) : resolve(Buffer.concat(out)));
    child.stdin.on('error', () => {});
    child.stdin.end(JSON.stringify(plan));
  });
};
const shot = (id, src, at, style = '') => ({ id, src, at, time: [at, at + 0.5], style: 'object-fit: cover; ' + style });
/** A film of clips one after another, planned, and its pictures drawn by the chip. */
async function drawn(t, clips, plain = []) {
  const seconds = clips.length / 2, total = seconds * fps, copies = new Map();
  writeFileSync(join(dir, 'film.html'), filmHtml({ stage, tracks: [{ clips }] }));
  const probe = await open(dir, { browser, swap: file => copies.get(file) });
  t.after(() => probe.close());
  for (const [file, copy] of await asIsCopies(plain.map(name => join(dir, name)), dir)) copies.set(file, copy);
  const plan = await planMetal({ probe, size: stage, scale: 1, first: 0, last: total, fps, end: seconds,
    renderer: await probe.film.gpu(), plain: new Set(plain.map(name => join(dir, name))) });
  assert.ok(plan, 'planned');
  assert.deepEqual(plan.chunks.map(c => c.mode), ['metal'], JSON.stringify([...plan.colors]));
  const layers = await sampleMetal(plan, plan.chunks[0], new AbortController().signal);
  const raw = await helper(layers), bytes = stage.w * stage.h * 4;
  assert.equal(raw.length, bytes * total);
  return { probe, plan, layers, raw, bytes };
}
const apart = (a, b) => {
  let most = 0, sum = 0;
  for (let i = 0; i < a.length; i++) {
    const d = i % 4 === 3 ? 0 : Math.abs(a[i] - b[i]);
    if (d > most) most = d;
    sum += d;
  }
  return { most, mean: sum / a.length / 0.75 };
};

test('a graded clip goes through the tables of its grade in order, before anything its style does', native, async t => {
  const lut = '--of-lut: url(warm.cube) url(faded.cube)', turned = 'rotate: 180deg';
  const plainly = await drawn(t, [shot('a', 'shot.mp4', 0), shot('b', 'shot.mp4', 0.5, turned), shot('c', 'shot.mp4', 1)], ['shot.mp4']);
  assert.equal(plainly.layers.grades, undefined);
  const graded = await drawn(t, [shot('a', 'shot.mp4', 0, lut), shot('b', 'shot.mp4', 0.5, lut + '; ' + turned), shot('c', 'shot.mp4', 1, lut + '; filter: brightness(0.5)')]);
  assert.deepEqual(graded.layers.grades.map(files => files.length), [2]);
  assert.equal(graded.plan.luts.size, 2);
  const raw = ['-f', 'rawvideo', '-pix_fmt', 'bgra', '-s', '320x180'];
  const truth = ffmpeg([...raw, '-i', 'pipe:0', '-vf', `format=gbrp16le,lut3d=file=${join(dir, 'warm.cube')}:interp=tetrahedral,lut3d=file=${join(dir, 'faded.cube')}:interp=tetrahedral`,
    '-f', 'rawvideo', '-pix_fmt', 'bgra', '-'], plainly.raw);
  const dimmed = 8 * graded.bytes;
  for (let i = dimmed; i < truth.length; i++) if (i % 4 !== 3) truth[i] = Math.round(truth[i] / 2);
  for (const [i, how] of ['plain', 'turned', 'dimmed'].entries()) {
    const part = [4 * i * graded.bytes, 4 * (i + 1) * graded.bytes], off = apart(graded.raw.subarray(...part), truth.subarray(...part));
    assert.ok(off.most <= 2 && off.mean < 0.6, `${how}: ${JSON.stringify(off)}`);
  }
});

test('footage is shown in the colors the browser shows it in, whatever it says of them', native, async t => {
  const files = ['silent.mp4', 'full.mp4', 'ten.mp4', 'hlg.mov', 'photos.mp4', 'small.mp4'];
  const { probe, plan, layers, raw, bytes } = await drawn(t, files.map((src, i) => shot('clip' + i, src, i / 2, i === 3 ? 'border-radius: 12px' : '')), files);
  assert.equal(plan.colors.get(join(dir, 'silent.mp4')).matrix, 601, 'a small H.264 that says nothing');
  assert.equal(plan.colors.get(join(dir, 'hlg.mov')).matrix, 2020);
  assert.deepEqual([layers.grades.length, plan.colors.size], [3, 4], 'only HDR, a matrix said alone and one of other colors go through a table');
  for (const [i, src] of files.entries()) {
    const f = 4 * i + 2;
    await probe.film.seek(f / fps);
    const seen = ffmpeg(['-i', 'pipe:0', '-pix_fmt', 'bgra', '-f', 'rawvideo', '-'], await probe.film.capture({ format: 'png' }));
    const off = apart(raw.subarray(f * bytes, (f + 1) * bytes), seen);
    assert.ok(off.most <= 6 && off.mean < 1, `${src}: ${JSON.stringify(off)}`);
  }
  // A draft's layer, drawn by itself.
  const one = layers.movies.findIndex(({ file }) => file.endsWith('full.mp4')), over = 4 * bytes;
  const alone = await helper({ ...layers, draftLayer: true, movies: [layers.movies[one]], grades: [[(await gradeTables(join(dir, 'full.mp4'), [join(dir, 'warm.cube')], dir))[0]]],
    frames: layers.frames.slice(4, 8).map(([layer]) => [{ ...layer, movie: 0, grade: 0 }]) });
  const truth = ffmpeg(['-f', 'rawvideo', '-pix_fmt', 'bgra', '-s', '320x180', '-i', 'pipe:0', '-vf', `format=gbrp16le,lut3d=file=${join(dir, 'warm.cube')}:interp=tetrahedral`,
    '-f', 'rawvideo', '-pix_fmt', 'bgra', '-'], raw.subarray(over, 2 * over));
  assert.ok(apart(alone, truth).most <= 2 && alone.every((v, i) => i % 4 !== 3 || v === 255), JSON.stringify(apart(alone, truth)));
  // The planner's word stands only where a file says nothing.
  const told = (index, matrix) => ({ width: 320, height: 180, movies: [layers.movies[index]], frames: [[{ movie: 0, params: layers.frames[0][0].params, ...matrix }]] });
  for (const bad of [told(0, {}), told(1, { matrix: 601 }), told(3, {}), told(3, { matrix: 2020 })]) {
    bad.movies = [{ ...bad.movies[0], times: bad.movies[0].times.slice(0, 1) }];
    await assert.rejects(helper(bad), /plan/);
  }
});

test('a movie joined of others that say other colors is shown by the browser, which goes by each', native, async t => {
  const paths = ['shot.mp4', 'joined.mp4', 'alike.mp4', 'hlg.mov', 'none.mp4'].map(name => join(dir, name));
  assert.deepEqual([...await readable(paths)], [paths[0], paths[2], paths[3]]);
  assert.equal((await readable([])).size, 0);
  // The header says the first one's colors, and so of a clip of the first part alone.
  assert.equal((await metalFootage(paths[1])).own, true);
  writeFileSync(join(dir, 'film.html'), filmHtml({ stage, tracks: [{ clips: [shot('a', 'alike.mp4', 0), shot('b', 'joined.mp4', 0.5), { ...shot('c', 'alike.mp4', 1), time: [3, 3.5] }] }] }));
  const probe = await open(dir, { browser });
  t.after(() => probe.close());
  const plan = await planMetal({ probe, size: stage, scale: 1, first: 0, last: 12, fps, end: 1.5, renderer: await probe.film.gpu(), plain: new Set(paths) });
  assert.equal(plan.chunks.map(c => c.mode[0].repeat(c.b - c.a)).join(''), 'mmmmbbbbmmmm');
});

test('small footage whose colors the browser guesses, or decodes another way, is its own to show', native, async t => {
  for (const [name, planned] of [['half.mp4', false], ['tiny.mp4', false], ['small.mp4', true]]) {
    writeFileSync(join(dir, 'film.html'), filmHtml({ stage, tracks: [{ clips: [shot('a', name, 0)] }] }));
    const probe = await open(dir, { browser });
    t.after(() => probe.close());
    const plan = await planMetal({ probe, size: stage, scale: 1, first: 0, last: 4, fps, end: 0.5, renderer: await probe.film.gpu(), plain: new Set([join(dir, name)]) });
    assert.equal(!!plan, planned, name);
  }
});

test('a table that is not whole, or not over all colors, stays with the copy', native, async () => {
  const file = join(dir, 'shot.mp4');
  assert.equal((await gradeTables(file, [join(dir, 'warm.cube')], dir)).length, 1);
  for (const name of ['wide.cube', 'curve.cube', 'none.cube']) assert.equal(await gradeTables(file, [join(dir, name)], dir), null, name);
  assert.equal((await metalFootage(file)).own, true);
  assert.equal(await metalFootage(join(dir, 'warm.cube')), null);
});

test('a graded copy is made for the part a browser draws, and no other, in the same colors', native, async t => {
  if (!await holdsQuality('h264_videotoolbox')) return t.skip('no hardware H.264 quality mode');
  const lut = '--of-lut: url(warm.cube)', project = join(dir, 'project');
  mkdirSync(project);
  for (const name of ['shot.mp4', 'warm.cube']) execFileSync('/bin/cp', [join(dir, name), project]);
  const timeline = filmHtml({ stage, tracks: [{ clips: [
    { id: 'a', src: 'shot.mp4', time: [0, 1], style: lut }, { id: 'b', src: 'shot.mp4', at: 1, time: [0.5, 1.5], style: lut + '; mix-blend-mode: plus-lighter' },
    { id: 'c', src: 'shot.mp4', at: 2, time: [1, 2], style: lut },
  ] }] });
  writeFileSync(join(project, 'film.html'), timeline);
  const out = join(project, 'film.mp4');
  const { drawing } = await render([project], { timeline, out, fps, workers: 1, silent: true, verifyDolbyPicture: { burn: false }, onProgress() {} });
  assert.deepEqual([drawing.metalFrames, drawing.browserFrames, drawing.metalFallbacks], [16, 8, 0]);
  assert.equal(readdirSync(join(project, '.openfilm', 'cache', 'seek')).filter(name => /^[0-9a-f]{12}\.mp4$/.test(name)).length, 1);
  // The browser's part shows seconds 0.5 to 1.5: its first half is the end of the first part, its other half the last's start.
  const small = ffmpeg(['-i', out, '-vf', 'scale=32:18:flags=area', '-pix_fmt', 'bgra', '-f', 'rawvideo', '-']), size = 32 * 18 * 4;
  const off = apart(small.subarray(8 * size, 16 * size), Buffer.concat([small.subarray(4 * size, 8 * size), small.subarray(16 * size, 20 * size)]));
  assert.ok(off.mean < 1 && off.most < 10, JSON.stringify(off));
});
