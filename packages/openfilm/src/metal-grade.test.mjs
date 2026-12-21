import assert from 'node:assert/strict';
import { execFileSync } from 'node:child_process';
import { copyFile, mkdtemp, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import test from 'node:test';
import { fileURLToPath } from 'node:url';
import { macExecutable } from './macos-helpers.mjs';
import { runGrade } from './native-grade.mjs';
import { nativeGradePlan, verifyNativeGrade } from './native-grade-check.mjs';
import { appleSoftwareHevc10, encoders, usesAppleSoftwareHevc10 } from './encoders.mjs';
import { gradeFilter } from './seekable.mjs';

const apple = process.platform === 'darwin' && process.arch === 'arm64';

const cuda = process.platform === 'win32' && process.arch === 'x64' && process.env.OPENFILM_REQUIRE_NATIVE_GRADE === '1';

async function fixture(dir, hdr) {
  const ten = !!hdr;
  const source = join(dir, 'source.mp4');
  // Smooth gradients keep the codec error small. Changing the luma on
  // every picture exposes an offset on either side of the non-IDR cut.
  const useApple = ten && apple && await usesAppleSoftwareHevc10(await encoders());
  const format = ten ? 'yuv420p10le' : 'yuv420p';
  const graph = 'nullsrc=s=864x576:r=24:d=2,format=' + format
    + ',geq=lum=(48+100*X/W+N)*' + (ten ? '4+X-4*floor(X/4)' : '1')
    + ':cb=(104+48*Y/H)*' + (ten ? 4 : 1) + ':cr=(112+32*X/W)*' + (ten ? 4 : 1);
  execFileSync('ffmpeg', ['-v', 'error', '-nostdin', '-f', 'lavfi', '-i', graph,
    ...(ten ? [...(useApple ? ['-vf', 'format=p010le', ...appleSoftwareHevc10]
      : ['-c:v', 'libx265', '-x265-params', 'log-level=error:pools=2']), '-tag:v', 'hvc1',
      '-colorspace', 'bt2020nc', '-color_primaries', 'bt2020', '-color_trc', hdr === 'pq' ? 'smpte2084' : 'arib-std-b67']
      : ['-c:v', 'libx264', '-colorspace', 'bt709', '-color_primaries', 'bt709', '-color_trc', 'bt709']),
    '-color_range', 'tv', '-bf', useApple ? '0' : '2', '-g', '48', '-crf', '12', '-bsf:v',
    ten ? 'hevc_metadata=colour_primaries=9:transfer_characteristics=' + (hdr === 'pq' ? 16 : 18) + ':matrix_coefficients=9:video_full_range_flag=0'
      : 'h264_metadata=colour_primaries=1:transfer_characteristics=1:matrix_coefficients=1:video_full_range_flag=0',
    source], { timeout: 20000, windowsHide: true });
  const luts = [];
  if (ten) {
    await copyFile(new URL('./color/transforms/hdr-' + hdr + '-sdr.cube', import.meta.url), join(dir, 'hdr.cube'));
    luts.push({ name: 'hdr.cube', oneD: false });
  }
  // A channel permutation makes an incorrect LUT order visible.
  const rows = Array.from({ length: 8 }, (_, i) => [i >> 2, i & 1, (i >> 1) & 1].join(' '));
  await writeFile(join(dir, 'user.cube'), ['LUT_3D_SIZE 2', ...rows, ''].join('\n'));
  luts.push({ name: 'user.cube', oneD: false });
  const need = { w: 864, h: 576, fps: 24, alpha: false, matrix: 'auto', luts, hdr, range: { from: .5, to: 1.5 } };
  const plan = await nativeGradePlan(source, need, dir);
  assert.ok(plan);
  assert.equal(plan.count, 24);
  assert.equal(plan.firstFrame, 12);
  return { source, plan, reference: gradeFilter(need, 'yuv420p') };
}

for (const hdr of [null, 'hlg', 'pq']) {
  test('Hardware grading checks the output clock and color of ' + (hdr || 'avc'),
    { skip: !apple && !cuda, timeout: 180000 }, async t => {
      const dir = await mkdtemp(join(tmpdir(), 'openfilm-grade-调色-'));
      t.after(() => rm(dir, { recursive: true, force: true }));
      const { source, plan, reference } = await fixture(dir, hdr);
      const exe = apple ? await macExecutable('openfilm-grade')
        : fileURLToPath(new URL('./native-grade/openfilm-grade.exe', import.meta.url));
      const table = join(dir, 'tables.bin'), movie = join(dir, 'graded.mp4');
      const frames = [];
      const options = { device: apple ? 'metal' : 'cuda', gop: 6, bits: 8e6, onFrames: n => frames.push(n) };
      await writeFile(table, plan.tables);
      await runGrade(exe, source, movie, table, plan, options);
      assert.equal(frames.at(-1), plan.count);
      assert.equal(await verifyNativeGrade(movie, source, plan, reference, dir), true);

      if (apple && !hdr) {
        // A plausible timestamp cannot identify a different compressed packet.
        const packetClock = Buffer.from(plan.packetClock);
        packetClock.writeUInt32LE(packetClock.readUInt32LE(4) + 1, 4);
        await assert.rejects(runGrade(exe, source, join(dir, 'wrong.mp4'), table,
          { ...plan, packetClock }, options), /clock.*packet 0/);
      }

      const direct = join(dir, 'direct.mp4');
      const outWidth = plan.height / 2, outHeight = plan.width / 2, gop = 48;
      const rotation = { ...plan, outWidth, outHeight, turn: 90 };
      const deliver = (path, overlayPath) => runGrade(exe, source, path, table, rotation,
        { ...options, gop, quality: hdr ? 1 : 2, overlayPath });
      await deliver(direct);
      const turned = 'transpose=clock,' + reference.replace('scale=in_color_matrix=',
        'scale=w=' + outWidth + ':h=' + outHeight + ':in_color_matrix=');
      assert.equal(await verifyNativeGrade(direct, source, rotation,
        turned, dir, undefined, { gop }), true);

      if (hdr === 'pq') {
        for (const ratio of [1.5, 3, 4]) {
          const fit = { ...plan, outWidth: plan.width / ratio, outHeight: plan.height / ratio };
          const path = join(dir, 'fit-' + ratio + '.mp4');
          await runGrade(exe, source, path, table, fit, { ...options, gop, quality: 1 });
          const filter = reference + ',scale=' + fit.outWidth + ':' + fit.outHeight + ':flags=lanczos';
          assert.equal(await verifyNativeGrade(path, source, fit, filter, dir, undefined, { gop }), true);
        }
        const layer = join(dir, 'title.rgba'), composite = join(dir, 'composite.mp4');
        const pixels = Buffer.alloc(outWidth * outHeight * 4);
        const color = [219, 43, 108];
        for (let n = 0; n < outWidth * outHeight; n++) {
          const zone = Math.floor(3 * (n % outWidth) / outWidth);
          pixels.set([...color, [0, 128, 255][zone]], n * 4);
        }
        await writeFile(layer, pixels);
        await deliver(composite, layer);
        assert.equal(await verifyNativeGrade(composite, source, rotation, turned, dir, undefined,
          { gop, overlay: layer }), true);
        const decode = file => execFileSync('ffmpeg', ['-v', 'error', '-i', file, '-vf',
          'scale=in_color_matrix=bt709:in_range=tv:out_range=pc,format=rgb24', '-frames:v', '1', '-f', 'rawvideo', '-']);
        const before = decode(direct), after = decode(composite);
        assert.equal(after.length, outWidth * outHeight * 3);
        for (const [zone, alpha] of [0, 128 / 255, 1].entries()) {
          const x = Math.floor((zone + .5) * outWidth / 3);
          for (const y of [16, 80, 128, 224]) for (let c = 0; c < 3; c++) {
            const offset = (outWidth * y + x) * 3 + c;
            const expected = before[offset] * (1 - alpha) + color[c] * alpha;
            assert.ok(Math.abs(after[offset] - expected) <= 12, 'straight alpha at ' + x + ',' + y);
          }
        }
        await writeFile(layer, pixels.subarray(0, -1));
        await assert.rejects(deliver(join(dir, 'truncated.mp4'), layer));
      }

      const controller = new AbortController();
      await assert.rejects(runGrade(exe, source, join(dir, 'cancel.mp4'), table, plan, {
        ...options, signal: controller.signal, onFrames: () => controller.abort(),
      }), { name: 'AbortError' });
      await writeFile(table, plan.tables.subarray(0, -1));
      await assert.rejects(runGrade(exe, source, join(dir, 'broken.mp4'), table, plan, options));
    });
}
