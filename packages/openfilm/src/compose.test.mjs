import assert from 'node:assert/strict';
import { execFileSync, spawnSync } from 'node:child_process';
import { mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { after, before, test } from 'node:test';
import { composeChip, composeExecutable, composeJob, composes } from './compose.mjs';
import { plainTrack } from './open-gop.mjs';
import { composeFootage } from './seekable.mjs';

// What the compositor for any graphics chip is given of footage, and told of it. What it draws is held against the
// browser by the film plugin's tests (draw-raw.mjs).
const media = { skip: spawnSync('ffmpeg', ['-version'], { windowsHide: true }).status !== 0 && 'no FFmpeg', timeout: 120_000 };
let dir;
const path = name => join(dir, name);
const ffmpeg = (...args) => execFileSync('ffmpeg', ['-v', 'error', '-y', ...args]);
const HD = 'colorspace=bt709:color_primaries=bt709:color_trc=bt709', NONE = 'colorspace=unknown:color_primaries=unknown:color_trc=unknown';
const footage = (name, says, { size = '320x240', pixels = 'yuv420p', matrix = 'bt709', range = 'tv', how = ['-c:v', 'libx264'] } = {}) => ffmpeg('-f', 'lavfi', '-i', `testsrc2=s=${size}:r=8:d=0.5`,
  '-vf', `scale=out_color_matrix=${matrix}:out_range=${range},format=${pixels},setparams=range=${range}:${says}`, ...how, path(name));
before(() => {
  if (media.skip) return;
  dir = mkdtempSync(join(tmpdir(), 'of-compose-'));
  footage('says.mp4', HD);
});
after(() => { if (dir) rmSync(dir, { recursive: true, force: true }); });

test('away from a Mac footage is drawn by the matrix it says, or the one the browser guesses, and all else is left to that', media, async () => {
  const read = async name => { const found = await composeFootage(path(name), undefined, 'win32'); return found && { own: found.own, matrix: found.copy?.matrix ?? null }; };
  footage('small.mp4', NONE);
  footage('large.mp4', NONE, { size: '1280x720' });
  footage('full.mp4', HD, { pixels: 'yuvj420p', range: 'pc' });
  assert.deepEqual(await read('says.mp4'), { own: true, matrix: null });
  assert.deepEqual(await read('full.mp4'), { own: true, matrix: null });
  assert.deepEqual(await read('small.mp4'), { own: false, matrix: 'smpte170m' });
  assert.deepEqual(await read('large.mp4'), { own: false, matrix: 'bt709' });
  footage('half.mp4', 'colorspace=bt470bg:color_primaries=unknown:color_trc=unknown', { matrix: 'bt601' });
  footage('hlg.mp4', 'colorspace=bt2020nc:color_primaries=bt2020:color_trc=arib-std-b67', { matrix: 'bt2020' });
  footage('ten.mp4', HD, { pixels: 'yuv420p10le' });
  footage('fields.mp4', HD, { how: ['-c:v', 'libx264', '-flags', '+ilme+ildct', '-x264-params', 'tff=1'] });
  footage('other.mkv', HD);
  writeFileSync(path('none.mp4'), 'no movie');
  for (const name of ['half.mp4', 'hlg.mp4', 'ten.mp4', 'fields.mp4', 'other.mkv', 'none.mp4', 'gone.mp4']) assert.equal(await read(name), null, name);
});

test('a movie is read from front to back only where every player shows the same of it', media, async () => {
  ffmpeg('-i', path('says.mp4'), '-c', 'copy', '-movflags', 'frag_keyframe+empty_moov', path('pieces.mp4'));
  ffmpeg('-i', path('says.mp4'), '-map', '0:v', '-map', '0:v', '-c', 'copy', path('two.mp4'));
  ffmpeg('-f', 'lavfi', '-i', 'sine=d=1', '-itsoffset', '0.2', '-i', path('says.mp4'), '-map', '1:v', '-map', '0:a', '-c:v', 'copy', '-c:a', 'aac', path('late.mp4'));
  ffmpeg('-f', 'lavfi', '-i', 'sine=d=1', path('sound.m4a'));
  for (const [name, plain] of [['says.mp4', true], ['late.mp4', true], ['pieces.mp4', false], ['two.mp4', false], ['sound.m4a', false]]) assert.equal(await plainTrack(path(name)), plain, name);
});

test('the program is told how each movie is coded, and a chip decodes the large ones', media, async () => {
  footage('uhd.mp4', HD, { size: '3840x2160', how: ['-c:v', 'libx264', '-preset', 'ultrafast'] });
  ffmpeg('-display_rotation', '-90', '-i', path('says.mp4'), '-c', 'copy', path('held.mp4'));
  const movies = ['says.mp4', 'uhd.mp4', 'held.mp4', 'says.mp4'].map(name => ({ file: path(name), times: [0] })), input = ['-hwaccel', 'd3d11va'];
  const job = await composeJob({ movies, frames: [] }, { input, encode: { pixels: 'nv12', args: ['-'] } });
  assert.deepEqual(job.sources.map(({ width, height, turn, matrix, display, input }) => [width, height, turn, matrix, display, input]),
    [[320, 240, 0, 709, true, undefined], [3840, 2160, 0, 709, true, input], [320, 240, 1, 709, true, undefined], [320, 240, 0, 709, true, undefined]]);
  assert.deepEqual(job.sources.map(({ deep, full, start, begins, rate }) => [deep, full, start, begins, rate]), Array(4).fill([false, false, 0, 0, 8]));
  assert.deepEqual(job.encode, { pixels: 'nv12', args: ['-'] });
  await assert.rejects(composeJob({ movies: [{ file: path('gone.mp4') }] }), /does not read/);
});

test('it is asked for by name, and a program that is none finds no chip', async () => {
  const kept = { OPENFILM_COMPOSE: process.env.OPENFILM_COMPOSE, OPENFILM_COMPOSE_EXE: process.env.OPENFILM_COMPOSE_EXE };
  try {
    process.env.OPENFILM_COMPOSE_EXE = process.execPath;
    delete process.env.OPENFILM_COMPOSE;
    assert.equal(composes(), false);
    process.env.OPENFILM_COMPOSE = '1';
    assert.equal(composes(), true);
    assert.equal(await composeChip(), null);
    delete process.env.OPENFILM_COMPOSE_EXE;
    assert.equal(composeExecutable() != null, process.platform === 'win32' && process.arch === 'x64');
  } finally { for (const [name, value] of Object.entries(kept)) if (value == null) delete process.env[name]; else process.env[name] = value; }
});
