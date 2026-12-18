import { test } from 'node:test';
import assert from 'node:assert/strict';
import { FRAMES_709 } from 'openfilm/kernel/encoders';
import { composeParts, positionOf, residentGraph } from './compose.mjs';
import { neutralDisplay, residentDelivery } from './windows-resident.mjs';

const size = { w: 1920, h: 1080 }, rate = { fps: 24, num: 24, den: 1 }, cuda = ['-hwaccel', 'cuda'];
const colors = { codec: 'hevc', depth: 10, range: 'tv', primaries: 'bt709', transfer: 'bt709', matrix: 'bt709' };
const source = {
  file: 'camera.mp4', kind: 'video', look: { kind: colors, cube: 'browser.cube' }, why: [],
  motion: null, filter: '', id: 'a', track: 0, at: 0, end: 4, from: 1.5, speed: 1.25,
  cudaSource: true, cudaResident: true, p010Turn: 'upright', position: positionOf('50% 50%'),
  own: { w: 3840, h: 2160 }, box: { x: 0, y: 0, ...size }, fit: 'contain',
};
const plan = { frames: 48, pictures: [], pieces: [{ layer: source, want: 1.5, frames: 48, first: 0, frame: 0 }] };

test('Windows resident delivery only replaces the ordinary SDR NVENC conversion', () => {
  const pix = 'scale=out_color_matrix=bt709:out_range=tv,format=yuv420p,' + FRAMES_709;
  const video = ['-c:v', 'h264_nvenc', '-cq', '18'];
  assert.ok(residentDelivery({ video, pix }, size));
  assert.ok(residentDelivery({ video: ['-c:v', 'hevc_nvenc'], pix: 'scale=1920:1080:flags=lanczos,setsar=1,' + pix }, size));
  for (const invalid of [
    { video: ['-c:v', 'libx264'] }, { video: [...video, '-pix_fmt', 'p010le'] },
    { video: [...video, '-vf', 'fade'] }, { pix: pix.replace('yuv420p', 'p010le') },
    { pix: 'scale=1280:720:flags=lanczos,setsar=1,' + pix }, { pix: pix + ',hflip' },
  ]) assert.equal(residentDelivery({ video, pix, ...invalid }, size), false);
});

test('Windows resident eligibility checks the entire learned cube, including extreme colors', () => {
  const rows = Array.from({ length: 33 ** 3 }, (_, i) =>
    [i % 33, Math.floor(i / 33) % 33, Math.floor(i / 1089)].map(v => (v / 32).toFixed(6)).join(' '));
  const cube = 'LUT_3D_SIZE 33\n' + rows.join('\n');
  assert.equal(neutralDisplay(cube), true);
  assert.equal(neutralDisplay(cube.replace('1.000000 1.000000 1.000000', '1 0.98 1')), false);
  assert.equal(neutralDisplay(cube.replace('0.031250', 'NaN')), false);
  assert.equal(neutralDisplay(cube.replace('SIZE 33', 'SIZE 17')), false);
  assert.equal(neutralDisplay(cube.replace(/\d\.\d{6}/g, value => String(Math.min(1, Number(value) + 2 / 255)))), false);
});

test('calibrated Main10 fits select and scale before turning, then hand NV12 to NVENC without a download', () => {
  for (const turn of ['upright', 'reversal', 'clock', 'cclock']) {
    const display = turn.endsWith('clock') ? { w: size.h, h: size.w } : size;
    const layer = { ...source, p010Turn: turn, own: { w: display.w * 2, h: display.h * 2 }, box: { ...source.box, ...display } };
    const make = (frames, compare) => residentGraph({ ...plan, frames, pieces: [{ ...plan.pieces[0], layer, frames }] },
      display, 1, rate, cuda, compare);
    const result = make(48, false);
    assert.ok(result.inputs.includes('-noautorotate'));
    assert.equal(result.inputs.includes('-display_rotation:v:0'), turn !== 'upright');
    assert.match(result.graph, /fps=24:.*trim=.*scale_cuda=1920:1080:interp_algo=bicubic:.*format=nv12/);
    assert.doesNotMatch(result.graph, /lut3d|hwdownload|hwupload/);
    assert.deepEqual([result.cudaScales, result.cudaTurns], [48, turn === 'upright' ? 0 : 48]);
    if (turn !== 'upright') assert.ok(result.graph.includes('format=nv12,transpose_cuda=' + turn));
    const single = make(1, false);
    assert.equal(make(1, true).graph, single.graph.replace('[film]', ',hwdownload,format=nv12[film]'));
    assert.equal(make(48, true), null);
  }
});

test('a changed fit, grade, output adapter, timeline or color path revokes direct delivery', () => {
  const draw = (change = {}, decoder = cuda) => residentGraph({ ...plan, ...change }, size, 1, rate, decoder);
  for (const change of [
    { motion: {} }, { shown: source.look }, { played: source.look }, { cudaSource: false }, { cudaResident: false },
    { filter: 'brightness(1.1)' }, { box: { ...source.box, x: 1 } }, { own: { w: 5760, h: 3240 } },
    { look: { ...source.look, kind: { ...colors, transfer: 'smpte2084' } } },
  ]) assert.equal(draw({ pieces: [{ ...plan.pieces[0], layer: { ...source, ...change } }] }), null);
  assert.equal(draw({ pictures: [{ state: 1 }] }), null);
  assert.equal(draw({ pieces: [...plan.pieces, ...plan.pieces] }), null);
  assert.equal(draw({ frames: 49 }), null);
  assert.equal(draw({}, ['-hwaccel', 'd3d11va']), null);
});

test('native UHD retains full-resolution chroma on the device until NV12 delivery', () => {
  const layer = { ...source, box: { ...source.box, ...source.own } };
  const native = residentGraph({ ...plan, pieces: [{ ...plan.pieces[0], layer }] }, source.own, 1, rate, cuda);
  assert.equal(native.cudaScales, 0);
  assert.equal(native.surfaceFrames, 48);
  assert.match(native.graph, /scale_cuda=3840:2160:.*use_filters=0:format=yuv444p16le,scale_cuda=3840:2160:.*use_filters=0:format=nv12/);
  assert.doesNotMatch(native.graph, /hwdownload|lut3d/);
});

test('a long calibrated shot can split off at an existing cut, never inside an overlay or a transition', () => {
  const first = { ...source, id: 'grade', end: 2, cudaResident: false }, second = { ...source, at: 2 };
  const states = new Int32Array(96);
  const parts = (clip = second, enable = true) => composeParts({ layers: [first, clip], residentNVENC: enable },
    states, 0, 24, 96, 24, 4);
  assert.deepEqual(parts().map(p => [p.a, p.b, p.plan.pieces[0].first]), [[24, 48, 0], [48, 96, 0]]);
  assert.equal(parts(second, false).length, 1);
  assert.equal(parts({ ...second, at: 1.95 }).length, 1);
  assert.equal(parts({ ...second, at: 2.1 }).length, 1);
  states[50] = 1;
  assert.equal(parts().length, 1);
});
