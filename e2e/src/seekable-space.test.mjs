import assert from 'node:assert/strict';
import { execFileSync } from 'node:child_process';
import { chmodSync, mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { test } from 'node:test';
import { browserCopies } from '../../packages/openfilm/src/seekable.mjs';
import { launch, serve } from '../../plugins/film/lib/host.mjs';

test('cache ENOSPC blocks a required browser proxy while an optional fast-seek copy can use the source', { skip: process.platform === 'win32', timeout: 30000 }, async (t) => {
  let ffmpeg;
  try { ffmpeg = execFileSync('which', ['ffmpeg'], { encoding: 'utf8' }).trim(); } catch { t.skip('no ffmpeg'); return; }
  const dir = mkdtempSync(join(tmpdir(), 'of-copy-space-'));
  t.after(() => rmSync(dir, { recursive: true, force: true }));
  const prores = join(dir, 'camera.mov'), avc = join(dir, 'playable.mp4');
  const args = ['-v', 'error', '-f', 'lavfi', '-i', 'testsrc2=size=96x64:rate=24:duration=4'];
  execFileSync(ffmpeg, [...args, '-c:v', 'prores_ks', '-threads', '1', prores]);
  execFileSync(ffmpeg, [...args, '-c:v', 'libx264', '-g', '48', '-sc_threshold', '0', '-pix_fmt', 'yuv420p', avc]);
  const shim = join(dir, 'ffmpeg');
  writeFileSync(shim, '#!/bin/sh\nfor last do :; done\ncase "$last" in *.part-*) echo "No space left on device" >&2; exit 28;; esac\nexec "$OF_TEST_FFMPEG" "$@"\n');
  chmodSync(shim, 0o755);
  const old = process.env.PATH, oldFFmpeg = process.env.OF_TEST_FFMPEG;
  process.env.PATH = dir + ':' + old;
  process.env.OF_TEST_FFMPEG = ffmpeg;
  t.after(() => {
    process.env.PATH = old;
    if (oldFFmpeg == null) delete process.env.OF_TEST_FFMPEG;
    else process.env.OF_TEST_FFMPEG = oldFFmpeg;
  });
  const site = await serve(dir);
  t.after(() => site.close());
  const browser = await launch();
  t.after(() => browser.close());
  await assert.rejects(browserCopies(browser, site.url, dir, [prores], { requirePlayable: true, fine: true }), {
    code: 'ENOSPC', message: /playable copy of camera\.mov/,
  });
  const missed = [];
  assert.equal((await browserCopies(browser, site.url, dir, [avc], { requirePlayable: true, slow: true, fine: true, failed: (file) => missed.push(file) })).size, 0);
  assert.deepEqual(missed, [avc], 'the optional copy was actually attempted');
  assert.equal((await browserCopies(browser, site.url, dir, [prores], { fine: true })).size, 0, 'a preview remains best effort');
});
