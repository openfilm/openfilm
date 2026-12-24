// Pictures cut from HDR footage (a phone's video) look as the film plays it: its thumbnails, its poster and its strip
// go through the same table; those of any other footage are its pixels as they are.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { execFileSync } from 'node:child_process';
import { mkdtemp, readFile, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { displayTable } from '../../src/seekable.mjs';
import { frame, poster, probe, strip } from './derived.mjs';

const hasFfmpeg = (() => { try { execFileSync('ffmpeg', ['-version'], { stdio: 'ignore' }); return true; } catch { return false; } })();

/** The middle pixel of a picture's bytes. */
const middle = async (dir, bytes, crop = 'crop=2:2') => {
  const file = join(dir, `p${Math.random().toString(36).slice(2)}.img`);
  await writeFile(file, bytes);
  return [...execFileSync('ffmpeg', ['-v', 'error', '-i', file, '-vf', `${crop},format=rgb24`, '-frames:v', '1', '-f', 'rawvideo', '-']).subarray(0, 3)];
};

test('the pictures of HDR footage are what the film plays it as', { skip: !hasFfmpeg && 'no ffmpeg', timeout: 120_000 }, async (t) => {
  /* a folder whose name a filter's own signs are in: the table is read from under it */
  const root = await mkdtemp(join(tmpdir(), "of hdr, it's [a] test-"));
  t.after(() => rm(root, { recursive: true, force: true, maxRetries: 10, retryDelay: 200 }));
  /* the same pixels, a warm grey, told to be HLG, PQ, and ordinary BT.709 */
  const make = (name, matrix, primaries, transfer) => execFileSync('ffmpeg', ['-v', 'error', '-f', 'lavfi', '-i', 'color=0xb8a898:s=320x180:r=25:d=2',
    '-vf', `scale=out_color_matrix=${matrix}:out_range=tv,format=yuv420p`, '-c:v', 'libx264', '-qp', '6', '-g', '5',
    '-bsf:v', `h264_metadata=video_full_range_flag=0:colour_primaries=${primaries}:matrix_coefficients=${primaries}:transfer_characteristics=${transfer}`, join(root, name)]);
  make('hlg.mp4', 'bt2020', 9, 18);
  make('pq.mp4', 'bt2020', 9, 16);
  make('sdr.mp4', 'bt709', 1, 1);
  assert.deepEqual([(await probe(root, 'hlg.mp4')).hdr, (await probe(root, 'pq.mp4')).hdr, (await probe(root, 'sdr.mp4')).hdr], ['hlg', 'pq', undefined]);

  /** What the table makes of that grey, given to it as it is. */
  const table = async (kind) => {
    await writeFile(join(root, `${kind}.cube`), displayTable(kind).body);
    return [...execFileSync('ffmpeg', ['-v', 'error', '-f', 'lavfi', '-i', 'color=0xb8a898:s=16x16:d=1', '-vf', `format=gbrp16le,lut3d=file=${kind}.cube:interp=tetrahedral,format=rgb24`,
      '-frames:v', '1', '-f', 'rawvideo', '-'], { cwd: root }).subarray(0, 3)];
  };
  const hlg = await table('hlg'), pq = await table('pq');
  assert.ok(Math.abs(hlg[1] - 0xa8) > 12 && Math.abs(pq[1] - 0xa8) > 12, `the tables change it: ${hlg}, ${pq}`);
  const near = (got, want, by, why) => assert.ok(got.every((v, i) => Math.abs(v - want[i]) <= by), `${why}: ${got} for ${want}`);
  for (const [file, want, by] of [['hlg.mp4', hlg, 6], ['pq.mp4', pq, 6], ['sdr.mp4', [0xb8, 0xa8, 0x98], 6]]) {
    near(await middle(root, await frame(root, file, 400, 96)), want, by, `${file}: a frame`);
    near(await middle(root, await poster(root, file)), want, by, `${file}: its poster`);
    const { index, picture } = await strip(root, file);
    near(await middle(root, await readFile(picture), `crop=2:2:${index.w >> 1}:${index.h >> 1}`), want, by, `${file}: its strip`);
  }
});
