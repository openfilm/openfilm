import { test } from 'node:test';
import assert from 'node:assert/strict';
import { execFileSync } from 'node:child_process';
import { copyFileSync, mkdirSync, mkdtempSync, readdirSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { gradedCopies, hdrKind } from './seekable.mjs';

let ffmpeg = true;
try { execFileSync('ffmpeg', ['-version'], { stdio: 'ignore' }); } catch { ffmpeg = false; }

const TRANSFORMS = fileURLToPath(new URL('./color/transforms/', import.meta.url));
/** A 3D LUT that changes nothing (2 points a side). */
const IDENTITY = `LUT_3D_SIZE 2\n${[0, 1].flatMap((b) => [0, 1].flatMap((g) => [0, 1].map((r) => `${r} ${g} ${b}`))).join('\n')}\n`;

/** A second of one flat color, tagged as `transfer` says (HLG, PQ, BT.709), BT.2020 for HDR. */
function clip(file, transfer) {
  const hdr = transfer !== 'bt709';
  execFileSync('ffmpeg', ['-v', 'error', '-y', '-f', 'lavfi', '-i', 'color=c=0x9a8f80:size=64x64:rate=10', '-t', '1',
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
