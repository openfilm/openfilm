import assert from 'node:assert/strict';
import { execFileSync } from 'node:child_process';
import { mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { test } from 'node:test';
import { composes } from 'openfilm/kernel/compose';
import { DRAW_LIST, drawListFault, LOOK_NUMBERS, PLAIN_NUMBERS } from './draw-list.mjs';
import { drawRaw, noCompositor } from './draw-raw.mjs';
import { encodeMetal, metalParams } from './metal.mjs';
import { LOOK, metalLook } from './metal-look.mjs';
import { exactRate } from './rate.mjs';

const none = noCompositor();
const photo = { still: true, natural: [40, 30], box: [32, 18], matrix: [1, 0, 0, 1, 0, 0], fit: 'cover', position: '50% 50%', opacity: 1, blend: 'normal', filter: 'none' };
const params = metalParams({ box: [0, 0, 32, 18], position: [0.5, 0.5], scale: 1, opacity: 1, blend: 'normal', filter: 'none', clip: 'none', mask: 'none' });
/** Footage under a photo, then the footage alone. */
const list = dir => ({ width: 32, height: 18, movies: [{ file: join(dir, 'shot.mp4'), times: [0, 125_000] }], stills: [{ file: join(dir, 'photo.png'), size: [40, 30] }],
  looks: [metalLook(photo, 1, [32, 18])], frames: [[{ movie: 0, params }, { still: 0, look: 0 }], [{ movie: 0, params }]] });
/** What is wrong, and the list that is. */
const wrong = dir => {
  const { frames: [[shot, still], alone], ...rest } = list(dir), look = rest.looks[0];
  const of = change => ({ ...list(dir), ...change }), first = (...layers) => of({ frames: [layers, alone] });
  return [
    ['size', of({ width: 0 })], ['size', of({ height: 5000 })], ['size', of({ width: 32.5 })], ['size', of({ raster: 0 })],
    ['length', of({ frames: [] })],
    ['times', of({ movies: [{ ...rest.movies[0], times: [125_000, 0] }] })], ['times', of({ movies: [{ ...rest.movies[0], times: [-1, 0] }] })],
    ['looks', of({ looks: [look.slice(1)] })],
    ['grades', of({ grades: [[]] })],
    ['photos', of({ stills: [{ ...rest.stills[0], size: [0, 30] }] })],
    ['pages', of({ overlays: ['AA=='], overlayIndices: [0] })], ['pages', of({ overlays: ['AA=='], overlayIndices: [0, 1] })], ['pages', of({ overlay: 'AA==', overlays: ['AA=='], overlayIndices: [0, 0] })],
    ['draft', of({ draftLayer: true })],
    ['layers', first(shot, { still: 1, look: 0 })], ['layers', first(shot, { still: 0, look: 1 })], ['layers', first(shot, { ...still, movie: 0 })], ['layers', first({ movie: 0 }, still)],
    ['layers', first(shot, {})], ['layers', first({ movie: 0, params: params.slice(1) }, still)], ['layers', first({ ...shot, grade: 0 }, still)],
    ['footage', first({ ...shot, matrix: 240 }, still)],
    ['movies', first(shot, shot)], ['movies', first(still)],
  ];
};

test('a draw list says what every frame is made of, and what is none is found out', () => {
  assert.deepEqual([LOOK, params.length], [LOOK_NUMBERS, PLAIN_NUMBERS]);
  assert.equal(DRAW_LIST, 1);
  assert.equal(drawListFault(list('/')), null);
  for (const [what, bad] of wrong('/')) assert.equal(drawListFault(bad), what, JSON.stringify({ ...bad, looks: undefined, frames: bad.frames.length }));
});

test('whatever draws it draws the list, and no other is drawn', { skip: none ?? false, timeout: 120_000 }, async t => {
  const dir = mkdtempSync(join(tmpdir(), 'of-draw-list-'));
  t.after(() => rmSync(dir, { recursive: true, force: true }));
  const ffmpeg = (...args) => execFileSync('ffmpeg', ['-v', 'error', ...args]);
  ffmpeg('-f', 'lavfi', '-i', 'color=0x204060:s=64x36:r=8:d=1', '-vf', 'scale=out_color_matrix=bt709:out_range=tv,setparams=range=tv:colorspace=bt709:color_primaries=bt709:color_trc=iec61966-2-1',
    '-c:v', 'libx264', '-pix_fmt', 'yuv420p', join(dir, 'shot.mp4'));
  ffmpeg('-f', 'lavfi', '-i', 'color=0xc08040:s=40x30', '-frames:v', '1', '-pix_fmt', 'rgb24', join(dir, 'photo.png'));
  const raw = await drawRaw(list(dir)), near = (at, ...bgr) => bgr.every((v, i) => Math.abs(raw[at + i] - v) <= 3);
  assert.equal(raw.length, 2 * 32 * 18 * 4);
  assert.ok(near(0, 0x40, 0x80, 0xc0), 'the photo lies on the footage: ' + raw.subarray(0, 4).toString('hex'));
  assert.ok(near(32 * 18 * 4, 0x60, 0x40, 0x20), 'then the footage shows: ' + raw.subarray(32 * 18 * 4, 32 * 18 * 4 + 4).toString('hex'));
  const how = { rate: exactRate(8), format: { pix: 'format=yuv420p', video: ['-c:v', 'libx264'] }, onFrame() {} };
  for (const [what, bad] of wrong(dir)) await assert.rejects(encodeMetal(bad, join(dir, 'wrong.mp4'), how), new RegExp('^Error: plan: ' + what + '$'));
  // The one for any graphics chip goes by no word but its own.
  if (!composes()) return;
  const drawn = await Promise.all(wrong(dir).map(([what, bad]) => drawRaw(bad).then(() => what, () => null)));
  assert.deepEqual(drawn.filter(what => what != null), [], 'a wrong list that was drawn');
});
