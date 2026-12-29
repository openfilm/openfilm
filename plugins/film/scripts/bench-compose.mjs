// How long an export takes as it is, and with the compositor for any graphics chip (openfilm/kernel/compose), and how
// alike the two films are: node plugins/film/scripts/bench-compose.mjs [project] [pairs, 1 to 9]. Without a project it
// makes a film of its own, half a minute with a little of everything an editor does. Windows x64 has the program in the
// repository, elsewhere OPENFILM_COMPOSE_EXE says where one is. Nothing of a project is in results.json but how its export
// went.
import assert from 'node:assert/strict';
import { execFileSync } from 'node:child_process';
import { cpSync, existsSync, mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { cpus, release, tmpdir, totalmem } from 'node:os';
import { join, resolve } from 'node:path';
import { composeChip, composeExecutable } from 'openfilm/kernel/compose';
import { filmHtml } from '../lib/film-doc.mjs';
import { render } from '../lib/render.mjs';

const [, , project = '', pairs = '3'] = process.argv;
assert.ok(/^[1-9]$/.test(pairs), 'Expected a project or nothing, then a number of pairs');
if (!composeExecutable()) throw new Error('The compositor is for Windows x64. Elsewhere, say where one is: OPENFILM_COMPOSE_EXE');
const fps = 30, scratch = mkdtempSync(join(tmpdir(), 'of-compose-bench-')), root = project ? resolve(project) : join(scratch, 'film');
const ffmpeg = (...args) => execFileSync('ffmpeg', ['-v', 'error', ...args], { windowsHide: true, maxBuffer: 2 ** 26, encoding: 'utf8', stdio: ['ignore', 'pipe', 'pipe'] });

/** Cuts, a dissolve, a corner, a shadow, a push, a wipe, a grade, a title over footage and a page of its own. */
function sample() {
  mkdirSync(root);
  const footage = (name, source, size) => ffmpeg('-f', 'lavfi', '-i', source, '-vf', 'noise=alls=6:allf=t,scale=out_color_matrix=bt709:out_range=tv,format=yuv420p,'
    + 'setparams=range=tv:colorspace=bt709:color_primaries=bt709:color_trc=bt709', '-c:v', 'libx264', '-preset', 'veryfast', '-b:v', size, '-g', '60', join(root, name));
  footage('one.mp4', `testsrc2=s=1920x1080:r=${fps}:d=20`, '16M');
  footage('two.mp4', `gradients=s=1920x1080:r=${fps}:d=20:c0=0x2060d0:c1=0xf0a020:c2=0x208040:n=3:seed=4:speed=0.02`, '16M');
  footage('uhd.mp4', `testsrc2=s=3840x2160:r=${fps}:d=8`, '40M');
  ffmpeg('-f', 'lavfi', '-i', 'testsrc2=s=4000x3000', '-frames:v', '1', '-pix_fmt', 'rgb24', join(root, 'photo.png'));
  const table = [];
  for (let b = 0; b < 17; b++) for (let g = 0; g < 17; g++) for (let r = 0; r < 17; r++) table.push([(r / 16) ** 0.8, g / 16 * 0.95, (b / 16) ** 1.15].map(v => v.toFixed(6)).join(' '));
  writeFileSync(join(root, 'warm.cube'), 'LUT_3D_SIZE 17\n' + table.join('\n') + '\n');
  writeFileSync(join(root, 'title.html'), '<style>body{margin:0}h1{position:absolute;left:120px;bottom:90px;margin:0;padding:18px 36px;font:700 64px sans-serif;color:#fff;background:#0009;border-radius:16px}</style>'
    + '<h1>OpenFilm</h1><script>window.film={width:1920,height:1080,duration:6,frame(){}}</script>');
  writeFileSync(join(root, 'drawn.html'), '<style>body{margin:0;background:#101828}i{position:absolute;top:440px;width:200px;height:200px;border-radius:40px;background:#fc0}</style><i></i>'
    + '<script>const box=document.querySelector("i");window.film={width:1920,height:1080,duration:3,frame(t){box.style.left=t*500+"px"}}</script>');
  const whole = 'object-fit: cover', clip = (id, src, at, from, seconds, style = whole, more = {}) => ({ id, src, at, time: [from, from + seconds], style, ...more });
  writeFileSync(join(root, 'film.html'), filmHtml({ stage: { w: 1920, h: 1080 }, keyframes: { push: 'from { scale: 1; } to { scale: 1.15; }', wipe: 'from { clip-path: inset(0% 100% 0% 0%); } to { clip-path: inset(0% 0% 0% 0%); }' }, tracks: [
    { clips: [{ id: 'title', src: 'title.html', at: 1, time: [0, 5], overrides: [{ fade: [0.5, 0.5] }] }] },
    { clips: [
      clip('inset', 'one.mp4', 6, 6, 5, whole + '; border-radius: 28px; box-shadow: 0 20px 60px #000a', { box: { x: 1060, y: 80, w: 780, h: 440 } }),
      clip('photo', 'photo.png', 11, 0, 4, whole + '; animation: push 4s linear both'),
      clip('wiped', 'uhd.mp4', 15, 0, 5, whole + '; animation: wipe 0.6s ease-out both'),
      clip('drawn', 'drawn.html', 24, 0, 3, ''),
    ] },
    { clips: [
      clip('open', 'two.mp4', 0, 0, 3), clip('cut', 'one.mp4', 3, 3, 4, whole, { overrides: [{ fade: [0, 1] }] }), clip('under', 'two.mp4', 7, 6, 4), clip('last', 'two.mp4', 14, 10, 3),
      clip('graded', 'one.mp4', 20, 12, 4, whole + '; --of-lut: url(warm.cube)'), clip('end', 'two.mp4', 27, 14, 3),
    ] },
  ] }));
}
if (!project) sample();

const cpu = cpus()[0]?.model.trim(), chip = await composeChip();
console.log(`${process.platform} ${release()}, ${cpu}, ${Math.round(totalmem() / 2 ** 30)} GB\nchip: ${JSON.stringify(chip)}`);
assert.ok(chip, 'It finds no graphics chip here. Every export goes as it did.');
process.env.OPENFILM_SHARED_HOME ??= join(scratch, 'home');
const runs = [];
for (let i = 0; i < Number(pairs); i++) for (const way of i % 2 ? ['chip', 'now'] : ['now', 'chip']) {
  process.env.OPENFILM_COMPOSE = way === 'chip' ? '1' : '0';
  // A film of the bench's own is exported as it is the first time; of a project what is ready stays ready.
  const dir = project ? root : join(scratch, `${way}-${i}`), out = join(scratch, `${way}-${i}.mp4`);
  if (!project) cpSync(root, dir, { recursive: true });
  // As the app exports it: the film as it stands, whatever is done to it meanwhile.
  const film = join(dir, 'film.html'), timeline = existsSync(film) ? readFileSync(film, 'utf8') : undefined;
  const start = performance.now(), { drawing, frames } = await render([dir], { out, fps, timeline, silent: true, onProgress() {}, ...(process.platform === 'darwin' ? { verifyDolbyPicture: { burn: false } } : {}) });
  const seconds = Number(((performance.now() - start) / 1000).toFixed(2));
  if (!project) rmSync(dir, { recursive: true, force: true });
  runs.push({ way, seconds, frames, drawing });
  console.log(way.padEnd(5), `${seconds} s`, JSON.stringify(drawing ?? {}));
}
const middle = way => { const all = runs.filter(r => r.way === way).map(r => r.seconds).sort((a, b) => a - b); return all[Math.floor(all.length / 2)]; };
// How far apart the films are, in levels of 255, by the average of every 16 by 16 pixels: two encodings of one noisy picture
// are as good as the same by it, and a picture drawn wrong is not.
const across = 120, down = 68, size = across * down * 3;
const blocks = way => execFileSync('ffmpeg', ['-v', 'error', '-i', join(scratch, `${way}-0.mp4`), '-vf', `scale=${across}:${down}:flags=area,format=yuv444p`, '-fps_mode', 'passthrough', '-f', 'rawvideo', '-'], { windowsHide: true, maxBuffer: 2 ** 31 - 1 });
const [before, after] = [blocks('now'), blocks('chip')];
assert.ok(before.length && before.length === after.length, 'The two films are not of one length');
const apart = { most: 0, atFrame: 0, average: 0 };
for (let i = 0; i < before.length; i++) {
  const off = Math.abs(before[i] - after[i]);
  apart.average += off / before.length;
  if (off > apart.most) Object.assign(apart, { most: off, atFrame: Math.floor(i / size) });
}
apart.average = Number(apart.average.toFixed(2));
const summary = { now: middle('now'), chip: middle('chip'), faster: Number((middle('now') / middle('chip')).toFixed(2)), apart };
writeFileSync(join(scratch, 'results.json'), JSON.stringify({ platform: process.platform, release: release(), cpu, chip, own: !project, summary, runs }, null, 2));
console.log(summary, '\n' + join(scratch, 'results.json'));
