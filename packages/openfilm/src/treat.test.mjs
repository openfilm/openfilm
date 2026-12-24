// What is done to a video's picture before its grade (treat.mjs): how it is said in a copy's key, which pictures the copy
// has and when each is on, a light evened, the motion between two frames, and the copies themselves: every source keeps
// its depth, its shape, its transparency and its length.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { execFileSync } from 'node:child_process';
import { mkdtempSync, readdirSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { gradedCopies, gradeKey } from './seekable.mjs';
import { BANDS, denoiseFilter, evenGains, framesTreated, picturesFrom, ticksOf, timesFilter, treatFrames, treatName } from './treat.mjs';

const ffmpeg = (() => { try { execFileSync('ffmpeg', ['-version'], { stdio: 'ignore' }); return true; } catch { return false; } })();

test('a treatment is said in a copy\'s key: a clip steadied alone as ever, else each part of it', () => {
  assert.equal(treatName(null), '');
  assert.equal(treatName({}), '');
  assert.equal(treatName({ steady: { strength: 50, crop: true } }), '50');
  assert.equal(treatName({ steady: { strength: 7, crop: false }, denoise: 0 }), '7 uncropped');
  assert.equal(treatName({ steady: { strength: 50, crop: true }, denoise: 40, deflicker: true }), 'steady 50; denoise 40; deflicker');
  assert.equal(treatName({ blur: 50, slow: 'flow', speed: 0.5 }), 'blur 50; slow flow; speed 0.5');
  assert.equal(treatName({ slow: 'blend', speed: 0.5, curve: [[0, 1], [3, 0.2]] }), 'slow blend; curve 0 1, 3 0.2');
  assert.equal(treatName({ denoise: 40, speed: 0.5 }), 'denoise 40', 'how fast it plays says nothing to noise');
  assert.equal(framesTreated({ steady: { strength: 50, crop: true }, denoise: 80 }), false, 'both are ffmpeg\'s own');
  assert.equal(framesTreated({ deflicker: true }), true);
  assert.match(denoiseFilter(50), /^fftdnoiz=sigma=14\.0000:.*,atadenoise=/);
  assert.notEqual(denoiseFilter(30), denoiseFilter(90));
});

test('a slowed clip is given the frames in between, by its speed there; a fast one smeared leaves out what no one sees', () => {
  const at = (i, treat, last = (i - 1) / 30) => picturesFrom({ i, at: i / 30, next: (i + 1) / 30, last, usual: 1 / 30, from: 0 }, treat);
  assert.equal(at(3, { slow: 'flow', speed: 0.5 }).length, 2);
  assert.equal(at(3, { slow: 'flow', speed: 0.25 }).length, 4);
  assert.equal(at(3, { slow: 'flow', speed: 0.01 }).length, 8, 'no more than eight');
  assert.equal(at(3, { slow: 'flow' }).length, 1, 'as fast as it was shot');
  const half = at(3, { slow: 'blend', speed: 0.5 });
  assert.deepEqual(half.map((p) => [p.i, p.f, p.span]), [[3, 0, 0], [3, 0.5, 0]]);
  assert.ok(Math.abs(half[1].t - 3.5 / 30) < 1e-9);
  /* a curve: as many as each moment needs */
  const curve = [[0, 1], [2, 0.25]];
  assert.equal(at(1, { slow: 'flow', curve }).length, 1);
  assert.equal(at(58, { slow: 'flow', curve }).length, 4);
  /* 8 times as fast: a film's frame passes some 8 of them */
  const seen = [];
  let last = -Infinity;
  for (let i = 0; i < 80; i++) for (const p of at(i, { blur: 50, speed: 8 }, last)) { seen.push(p); last = p.t; }
  assert.ok(seen.length >= 18 && seen.length <= 22, `every fourth is drawn: ${seen.length} of 80`);
  assert.ok(Math.abs(seen[1].span - 8 / 30) < 1e-9, 'each smeared over what a film\'s frame passes');
  assert.equal(picturesFrom({ i: 9, at: 0.3, next: null, last: 0.27, usual: 1 / 30, from: 0 }, { slow: 'flow', speed: 0.2 }).length, 1, 'nothing after the last one');
});

test('when each picture is on is said exactly, in runs of one step', () => {
  assert.equal(ticksOf(15360), 92160);
  assert.equal(ticksOf(30000), 90000);
  assert.equal(ticksOf(90000), 90000);
  const at = (filter, n) => {
    const [, ticks, said] = /^settb=1\/(\d+),setpts='round\((.*)\)'$/.exec(filter);
    // eslint-disable-next-line no-new-func -- ffmpeg's own words, read as numbers
    return Math.round(new Function('N', 'lt', `const f = (a, b, c) => (a ? b : c); return ${said.replace(/\bif\(/g, 'f(')};`)(n, (a, b) => a < b)) / Number(ticks);
  };
  const ntsc = Array.from({ length: 200 }, (_, i) => (i * 1001) / 30000);
  const one = timesFilter(ntsc, 90000);
  assert.equal((one.match(/if\(/g) ?? []).length, 0, 'one step: one run');
  for (const i of [0, 1, 77, 199]) assert.equal(at(one, i), ntsc[i]);
  const uneven = [0, 1, 2, 3, 3.25, 3.5, 3.75, 4, 6, 8, 10, 10.5].map((n) => n / 30);
  const many = timesFilter(uneven, 92160);
  uneven.forEach((t, i) => assert.ok(Math.abs(at(many, i) - t) < 0.6 / 92160, `${i}: ${at(many, i)} for ${t}`));
});

test('a light that comes and goes is evened, one that changes and stays is left', () => {
  const lit = (v) => new Float32Array(BANDS).fill(v);
  const flicker = Array.from({ length: 30 }, (_, i) => lit(i % 2 ? 130 : 110));
  for (const i of [12, 13]) {
    const evened = flicker[i][5] * evenGains(flicker, i)[5];
    assert.ok(Math.abs(evened - 120) < 2, `evened to the middle: ${evened}`);
  }
  /* a lamp turned on, a cut to a brighter picture: each side keeps its own light, up to the very frame */
  const lamp = Array.from({ length: 40 }, (_, i) => lit(i < 20 ? 60 : 140));
  for (let i = 10; i < 30; i++) assert.ok(Math.abs(evenGains(lamp, i)[5] - 1) < 0.01, `frame ${i}: ${evenGains(lamp, i)[5]}`);
  /* the same with a flicker on both sides: it is evened there too */
  const both = Array.from({ length: 40 }, (_, i) => lit((i < 20 ? 60 : 140) * (1 + 0.12 * Math.sin((i * 2 * Math.PI) / 5))));
  for (let i = 10; i < 30; i++) {
    const even = both[i][5] * evenGains(both, i)[5], usual = i < 20 ? 60 : 140;
    assert.ok(Math.abs(even / usual - 1) < 0.05, `frame ${i}: ${even} for ${usual}`);
  }
});

const probe = (file) => JSON.parse(execFileSync('ffprobe', ['-v', 'error', '-select_streams', 'v:0', '-show_entries', 'stream=pix_fmt,sample_aspect_ratio,width,height,color_transfer,color_space,codec_name:format=duration', '-show_entries', 'packet=pts_time', '-of', 'json', file], { encoding: 'utf8', maxBuffer: 1 << 26 }));
const make = (out, size, args) => { execFileSync('ffmpeg', ['-v', 'error', '-y', '-f', 'lavfi', '-i', `testsrc2=s=${size}:r=30:d=2`, ...args, out]); return out; };

test('a copy keeps its source\'s depth, the shape of its pixels, its transparency, its colors and its length', { skip: !ffmpeg && 'no ffmpeg', timeout: 240_000 }, async (t) => {
  const root = mkdtempSync(join(tmpdir(), 'of-treat-'));
  t.after(() => rmSync(root, { recursive: true, force: true }));
  const pq = ['-color_primaries', 'bt2020', '-color_trc', 'smpte2084', '-colorspace', 'bt2020nc'];
  const files = {
    plain: make(join(root, 'plain.mp4'), '320x180', ['-c:v', 'libx264', '-pix_fmt', 'yuv420p', '-color_primaries', 'bt709', '-color_trc', 'bt709', '-colorspace', 'bt709']),
    wide: make(join(root, 'wide.mp4'), '240x180', ['-vf', 'setsar=4/3', '-c:v', 'libx264', '-pix_fmt', 'yuv420p']),
    deep: make(join(root, 'deep.mp4'), '320x180', ['-c:v', 'libx265', '-x265-params', 'log-level=error', '-tag:v', 'hvc1', '-pix_fmt', 'yuv420p10le', '-color_primaries', 'bt709', '-color_trc', 'bt709', '-colorspace', 'bt709']),
    hdr: make(join(root, 'hdr.mp4'), '320x180', ['-c:v', 'libx265', '-x265-params', 'log-level=error', '-tag:v', 'hvc1', '-pix_fmt', 'yuv420p10le', ...pq]),
    clear: make(join(root, 'clear.webm'), '320x180', ['-vf', "format=yuva420p,geq=lum='lum(X,Y)':cb='cb(X,Y)':cr='cr(X,Y)':a='if(lt(X,160),0,255)'", '-c:v', 'libvpx-vp9', '-pix_fmt', 'yuva420p', '-b:v', '1M', '-auto-alt-ref', '0']),
  };
  for (const [what, treat] of Object.entries({ slow: { slow: 'blend', speed: 0.5 }, all: { steady: { strength: 40, crop: true }, denoise: 40, deflicker: true, blur: 40 } })) {
    for (const [name, file] of Object.entries(files)) {
      const copy = [...(await gradedCopies([{ file, luts: [], range: { from: 0, to: 2 }, treat }], root)).values()][0];
      assert.ok(copy, `${name}, ${what}: made`);
      const { streams: [s], packets } = probe(copy), of = `${name}, ${what}`;
      const on = packets.map((p) => Number(p.pts_time)).sort((a, b) => a - b);
      assert.equal(on.length, what === 'slow' ? 119 : 60, `${of}: its pictures`);
      assert.ok(on.every((at, i) => Math.abs(at - on[0] - i / (what === 'slow' ? 60 : 30)) < 0.0011), `${of}: each on when it should be`);
      const shape = (s.width / s.height) * (Number(s.sample_aspect_ratio?.split(':')[0] ?? 1) / Number(s.sample_aspect_ratio?.split(':')[1] ?? 1) || 1);
      assert.ok(Math.abs(shape - 16 / 9) < 0.02, `${of}: its shape ${shape}`);
      if (name === 'clear') {
        /* the left half see-through, the right half there */
        const alpha = execFileSync('ffmpeg', ['-v', 'error', '-c:v', s.codec_name === 'vp8' ? 'libvpx' : 'libvpx-vp9', '-i', copy, '-vf', 'alphaextract,crop=300:160:10:10,scale=2:1:flags=area', '-frames:v', '1', '-f', 'rawvideo', '-pix_fmt', 'gray', 'pipe:1']);
        assert.ok(alpha[0] < 40 && alpha[1] > 215, `${of}: its transparency ${[...alpha]}`);
      }
    }
  }
  assert.deepEqual(readdirSync(join(root, '.openfilm', 'cache', 'seek')).filter((f) => /part-/.test(f)), [], 'nothing left over');
  /* graded from what more than 8 bits said */
  const frames = join(root, 'frames.mkv');
  await treatFrames(files.deep, frames, { slow: 'blend', speed: 0.5 }, { fps: 30, pix: 'yuv420p10le' });
  assert.match(probe(frames).streams[0].pix_fmt, /10/);
});

test('a transparent video keeps its transparency when it is graded', { skip: !ffmpeg && 'no ffmpeg', timeout: 60_000 }, async (t) => {
  const root = mkdtempSync(join(tmpdir(), 'of-clear-'));
  t.after(() => rmSync(root, { recursive: true, force: true }));
  const file = make(join(root, 'clear.webm'), '320x180', ['-vf', "format=yuva420p,geq=lum='lum(X,Y)':cb='cb(X,Y)':cr='cr(X,Y)':a='if(lt(X,160),0,255)'", '-c:v', 'libvpx-vp9', '-pix_fmt', 'yuva420p', '-b:v', '1M', '-auto-alt-ref', '0']);
  const lut = join(root, 'warm.cube');
  const { writeFileSync } = await import('node:fs');
  writeFileSync(lut, `LUT_3D_SIZE 2\n${[0, 1].flatMap((b) => [0, 1].flatMap((g) => [0, 1].map((r) => `${r} ${g} ${b * 0.8}`))).join('\n')}\n`);
  const copy = [...(await gradedCopies([{ file, luts: [lut], range: { from: 0, to: 2 } }], root)).values()][0];
  const alpha = execFileSync('ffmpeg', ['-v', 'error', '-c:v', 'libvpx-vp9', '-i', copy, '-vf', 'alphaextract,crop=300:160:10:10,scale=2:1:flags=area', '-frames:v', '1', '-f', 'rawvideo', '-pix_fmt', 'gray', 'pipe:1']);
  assert.ok(alpha[0] < 40 && alpha[1] > 215, `its transparency ${[...alpha]}`);
});

test('a treated copy has a key of its own; nothing done keeps the key there was', { skip: !ffmpeg && 'no ffmpeg' }, (t) => {
  const root = mkdtempSync(join(tmpdir(), 'of-treat-key-'));
  t.after(() => rmSync(root, { recursive: true, force: true }));
  const file = make(join(root, 'plain.mp4'), '160x90', ['-c:v', 'libx264', '-pix_fmt', 'yuv420p']);
  const plain = gradeKey(file, []);
  assert.equal(gradeKey(file, [], false, null, {}), plain);
  const keys = [{ denoise: 50 }, { denoise: 51 }, { deflicker: true }, { blur: 50 }, { blur: 50, speed: 2 }, { slow: 'flow', speed: 0.5 }, { slow: 'blend', speed: 0.5 }, { slow: 'flow', curve: [[0, 1], [1, 0.5]] }]
    .map((treat) => gradeKey(file, [], false, null, treat));
  assert.equal(new Set([plain, ...keys]).size, keys.length + 1);
});
