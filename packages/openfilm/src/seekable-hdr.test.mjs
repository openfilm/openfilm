import { test } from 'node:test';
import assert from 'node:assert/strict';
import { execFileSync } from 'node:child_process';
import { copyFileSync, mkdirSync, mkdtempSync, readdirSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { setTimeout as delay } from 'node:timers/promises';
import { copyBitrate, gradedCopies, gradedCopy, gradeKey, gradeSoon, gradeFilter, hdrKind } from './seekable.mjs';

test('only Linux Quick Sync caps the bitrate of small playback copies', () => {
  const small = { w: 160, h: 90, fps: 30 };
  assert.equal(copyBitrate(small, 'h264_qsv', 'linux'), 1_728_000);
  assert.equal(copyBitrate({ w: 640, h: 360, fps: 30, previewRatio: 4 }, 'h264_qsv', 'linux'), 1_728_000);
  assert.equal(copyBitrate({ w: 32, h: 32, fps: 10 }, 'h264_qsv', 'linux'), 100_000);
  assert.equal(copyBitrate({ w: 1920, h: 1080, fps: 30 }, 'h264_qsv', 'linux'), 18_662_400);
  assert.equal(copyBitrate(small, 'h264_nvenc', 'linux'), 4_000_000);
  assert.equal(copyBitrate(small, 'h264_videotoolbox', 'darwin'), 4_000_000);
  assert.equal(copyBitrate(small, 'h264_qsv', 'win32'), 4_000_000);
});

let ffmpeg = true;
try { execFileSync('ffmpeg', ['-version'], { stdio: 'ignore' }); } catch { ffmpeg = false; }

const TRANSFORMS = fileURLToPath(new URL('./color/transforms/', import.meta.url));
/** A 3D LUT that changes nothing (2 points a side). */
const IDENTITY = `LUT_3D_SIZE 2\n${[0, 1].flatMap((b) => [0, 1].flatMap((g) => [0, 1].map((r) => `${r} ${g} ${b}`))).join('\n')}\n`;

test('exporting a range keeps the selected grade out of the full cache and preserves the original source clock', {
  skip: !ffmpeg || !['win32','darwin'].includes(process.platform), timeout: 60_000,
}, async t => {
  const root = mkdtempSync(join(tmpdir(), 'film-selected-grade-'));
  t.after(() => rmSync(root, { force: true, recursive: true, maxRetries: 4 }));
  const file = join(root, 'source.mp4'), look = join(root, 'look.cube');
  const run = (tool, args) => execFileSync(tool, ['-v','error', ...args], { windowsHide: true });
  run('ffmpeg', ['-f','lavfi','-i','nullsrc=s=320x180:r=10:d=12,geq=lum=48+N:cb=128:cr=128',
    '-c:v','libx264','-bf','2','-g','20','-crf','10','-pix_fmt','yuv420p','-bsf:v',
    'h264_metadata=colour_primaries=1:transfer_characteristics=1:matrix_coefficients=1:video_full_range_flag=0', file]);
  writeFileSync(look, IDENTITY);
  const grade = { file, luts:[look], range:{ from:0, to:13 }, wanted:{ from:7, to:9 } };
  const key = gradeKey(file, grade.luts, false, grade.range);
  const origins = new Map();
  const selected = (await gradedCopies([grade], root, { origins })).get(key);
  assert.equal(origins.get(key), 6);
  assert.equal(selected, gradedCopy(root, gradeKey(file, grade.luts, false, { from:6, to:10 })));
  assert.equal(gradedCopy(root, key), null);
  const frames = path => run('ffprobe', ['-select_streams','v:0','-show_entries','stream=nb_frames','-of','csv=p=0',path]).toString().trim();
  assert.equal(frames(selected), '40');
  const alias = join(root, 'other.cube');
  writeFileSync(alias, IDENTITY);
  const other = { ...grade, luts:[alias], wanted:{ from:3, to:5 } };
  assert.equal(gradeKey(file, other.luts, false, grade.range), key);
  for (const uses of [[grade, other], [other, grade]]) {
    const both = await gradedCopies(uses, root, { origins });
    assert.equal(both.size, 1);
    assert.equal(origins.get(key), 2);
    assert.equal(frames(both.get(key)), '80');
    assert.equal(grade.wanted.from, 7);
  }
  const full = (await gradedCopies([grade, { ...other, wanted:null }], root, { origins })).get(key);
  assert.equal(origins.size, 0);
  assert.equal(frames(full), '120');
  const y = (path, time) => run('ffmpeg', ['-ss',String(time),'-i',path,'-vf','scale=2:2:flags=area','-frames:v','1','-f','rawvideo','-'])[0];
  for (const t of [7,8,8.9]) assert.ok(Math.abs(y(full,t) - y(selected,t - 6)) <= 2);
  const again = new Map();
  assert.equal((await gradedCopies([grade], root, { origins: again })).get(key), full);
  assert.equal(again.size, 0);
});

test('preview proxies grade before shrinking and cannot satisfy a full-size export', {
  skip: !ffmpeg, timeout: 60_000,
}, async t => {
  const root = mkdtempSync(join(tmpdir(), 'film-look-'));
  t.after(() => rmSync(root, { force: true, recursive: true, maxRetries: 4 }));
  const file = join(root, 'src.mp4'), look = join(root, 'look.cube');
  clip(file, 'arib-std-b67', '1920x1080');
  writeFileSync(look, IDENTITY);
  const filter = gradeFilter({ luts: [{ name: 'a.cube' }, { name: 'b.cube' }], previewRatio: 2 }, 'yuv420p');
  assert.match(filter, /format=gbrp16le,lut3d=file=a.cube:interp=tetrahedral,lut3d=file=b.cube:interp=tetrahedral,scale=w=iw\/2:h=ih\/2/);
  const key = gradeKey(file, [look]);
  const ask = height => gradeSoon(file, [look], root, null, null, height);
  const ready = async height => {
    for (let i = 0; i < 800; i++) {
      const reply = ask(height);
      assert.ok(reply);
      if (!reply.making) return reply.key;
      await delay(30);
    }
    assert.fail('preview timeout');
  };
  const facts = k => JSON.parse(execFileSync('ffprobe', ['-v', 'error', '-show_entries',
    'stream=width,height,nb_frames,color_transfer', '-of', 'json', gradedCopy(root, k)], { windowsHide: true })).streams[0];
  const [a, b, c] = await Promise.all([ready(540), ready(720), ready(540)]);
  assert.equal(a, c);
  assert.notEqual(a, b);
  assert.equal(gradedCopy(root, key), null);
  for (const [id, w, h] of [[a, 960, 540], [b, 1280, 720]]) {
    assert.deepEqual(facts(id), { width: w, height: h, nb_frames: '10', color_transfer: 'iec61966-2-1' });
    assert.equal(ask(h).key, id);
  }
  const full = await gradedCopies([{ file, luts: [look] }], root);
  assert.equal(full.get(key), gradedCopy(root, key));
  assert.equal(facts(key).height, 1080);
  assert.equal(ask(0).key, key);
  assert.equal(await ready(1080), key);
  writeFileSync(look, IDENTITY.replace('1 0 0', '0 0 0'));
  assert.notEqual(await ready(720), b);
});

test('a preview’s copy is given up once its color is another, and made when that color comes back', { skip: !ffmpeg, timeout: 60_000 }, async t => {
  const root = mkdtempSync(join(tmpdir(), 'film-look-'));
  t.after(() => rmSync(root, { force: true, recursive: true, maxRetries: 4 }));
  /* long enough that no computer is done with it before the color changes */
  const file = join(root, 'src.mp4'), look = join(root, 'shot.ctf');
  clip(file, 'bt709', '1920x1080', 300);
  const color = v => writeFileSync(look, `<ProcessList id="a" compCLFversion="3"><Matrix inBitDepth="32f" outBitDepth="32f"><Array dim="3 3">${v} 0 0 0 1 0 0 0 1</Array></Matrix></ProcessList>`);
  const key = () => gradeKey(file, [look]), parts = k => { try { return readdirSync(join(root, '.openfilm/cache/seek')).filter(n => n.startsWith(k) && n.includes('.part')); } catch { return []; } };
  const until = async (is, why) => { for (let i = 0; i < 400; i++) { if (is()) return; await delay(25); } assert.fail(why); };
  color(0.8);
  const first = key();
  assert.deepEqual(gradeSoon(file, [look], root), { making: true });
  await until(() => parts(first).length, 'its copy is being written');
  color(0.6);
  await until(() => !parts(first).length, 'given up');
  assert.equal(gradedCopy(root, first), null);
  /* an undo: the same color again */
  color(0.8);
  assert.equal(key(), first);
  assert.ok(gradeSoon(file, [look], root)?.making, 'not taken for one that cannot be made');
  await until(() => parts(first).length, 'begun again');
  color(0.5);
  await until(() => !parts(first).length, 'and given up again');
});

/** Seconds of one flat color, tagged as `transfer` says (HLG, PQ, BT.709), BT.2020 for HDR. */
function clip(file, transfer, size = '64x64', seconds = 1) {
  const hdr = transfer !== 'bt709';
  execFileSync('ffmpeg', ['-v', 'error', '-y', '-f', 'lavfi', '-i', `color=c=0x9a8f80:size=${size}:rate=10`, '-t', String(seconds), ...(seconds > 1 ? ['-preset', 'ultrafast'] : []),
    '-c:v', 'libx264', '-pix_fmt', 'yuv420p', '-color_range', 'tv',
    /* the stream's own tags, which x264 is not given HLG's by its options */
    '-bsf:v', `h264_metadata=video_full_range_flag=0:colour_primaries=${hdr ? 9 : 1}:matrix_coefficients=${hdr ? 9 : 1}:transfer_characteristics=${{ 'arib-std-b67': 18, smpte2084: 16, bt709: 1 }[transfer]}`, file]);
}
/** The middle pixel of `file`'s first picture, as R'G'B' 0–255, read through `filters` (none: as its tags say), run in
 * `cwd` (a filter names its files from there: a Windows path, with its drive's colon and its backslashes, is not one). */
function middle(file, filters = '', cwd = undefined) {
  const out = execFileSync('ffmpeg', ['-v', 'error', '-i', file, '-frames:v', '1', '-vf', `${filters ? `${filters},` : ''}format=rgb24,crop=1:1:32:32`, '-f', 'rawvideo', '-'], { cwd });
  return [...out.subarray(0, 3)];
}

test('the kind of HDR a video is, by its transfer', () => {
  assert.equal(hdrKind('arib-std-b67'), 'hlg');
  assert.equal(hdrKind('smpte2084'), 'pq');
  assert.equal(hdrKind('bt709'), null);
  assert.equal(hdrKind(undefined), null);
});

test('HDR footage is turned into SDR as the browser shows it before its grade, unless its grade takes HDR itself', { skip: !ffmpeg && 'no ffmpeg', timeout: 120_000 }, async (t) => {
  const root = mkdtempSync(join(tmpdir(), 'of-hdr-grade-'));
  t.after(() => rmSync(root, { recursive: true, force: true }));
  mkdirSync(join(root, 'looks'));
  writeFileSync(join(root, 'looks', 'same.cube'), IDENTITY);
  for (const name of ['in-hlg.ctf', 'out-rec709.ctf']) copyFileSync(join(TRANSFORMS, name), join(root, 'looks', name));
  const seek = join(root, '.openfilm', 'cache', 'seek');
  const tables = () => readdirSync(seek).filter((n) => /^hdr-.*\.cube$/.test(n));

  /* an iPhone's HLG, graded by a grade that changes nothing: the picture the browser shows (the learned table) */
  const hlg = join(root, 'hlg.mp4');
  clip(hlg, 'arib-std-b67');
  const graded = await gradedCopies([{ file: hlg, luts: [join(root, 'looks', 'same.cube')], range: null }], root);
  const [copy] = graded.values();
  assert.ok(copy, 'its graded copy is made');
  assert.equal(tables().length, 1);
  const expected = middle(hlg, 'scale=in_color_matrix=bt2020:in_range=tv:out_range=pc,format=gbrp16le,lut3d=file=hdr-hlg-sdr.cube:interp=tetrahedral', TRANSFORMS);
  const read = middle(copy);
  assert.ok(read.every((v, i) => Math.abs(v - expected[i]) <= 3), `the copy shows ${read}, the browser ${expected}`);
  /* read as it is in the file (as before), it was far from that: flat and grey */
  const raw = middle(hlg, 'scale=in_color_matrix=bt2020:in_range=tv:out_range=pc');
  assert.ok(raw.some((v, i) => Math.abs(v - expected[i]) > 6), 'the HDR code values are not the picture');

  /* a grade whose input is for HDR itself (the color plugin's HDR · HLG) takes the file's own values */
  rmSync(seek, { recursive: true, force: true });
  await gradedCopies([{ file: hlg, luts: ['in-hlg.ctf', 'out-rec709.ctf'].map((n) => join(root, 'looks', n)), range: null }], root);
  assert.deepEqual(tables(), []);

  /* SDR footage as before */
  rmSync(seek, { recursive: true, force: true });
  const sdr = join(root, 'sdr.mp4');
  clip(sdr, 'bt709');
  const [plain] = (await gradedCopies([{ file: sdr, luts: [join(root, 'looks', 'same.cube')], range: null }], root)).values();
  assert.ok(plain);
  assert.deepEqual(tables(), []);
});
