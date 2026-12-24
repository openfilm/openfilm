import assert from 'node:assert/strict';
import { execFileSync, spawnSync } from 'node:child_process';
import { mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { basename, join } from 'node:path';
import test from 'node:test';
import { createExports } from './exports.mjs';
import { draftFile } from './jianying.mjs';

test('rendered draft footage at normal speed preserves every embedded stereo sample in the selected cut', {
  skip: spawnSync('ffmpeg', ['-version']).status !== 0,
  timeout: 90_000,
}, async (t) => {
  const root = mkdtempSync(join(tmpdir(), 'openfilm-draft-audio-'));
  t.after(() => rmSync(root, { recursive: true, force: true }));
  const rate = 48000, source = Buffer.alloc(2 * rate * 4);
  for (let n = 0; n < 2 * rate; n++) {
    // Nonperiodic impulses make even a one-sample change observable, independently on both channels.
    if (n % 1973 < 37) source.writeInt16LE(12000 - n % 1471, n * 4);
    if (n % 8011 < 41) source.writeInt16LE(-9000 + n % 113, n * 4 + 2);
  }
  execFileSync('ffmpeg', ['-v', 'error', '-f', 'lavfi', '-i', 'testsrc2=s=96x64:r=24:d=2',
    '-f', 's16le', '-ar', String(rate), '-ac', '2', '-i', 'pipe:0', '-c:v', 'libx264', '-pix_fmt', 'yuv420p',
    '-c:a', 'pcm_s16le', join(root, 'camera.mov')], { input: source });
  writeFileSync(join(root, 'film.html'), '<meta name="viewport" content="width=96,height=64"><section><video id="take" src="camera.mov#t=0.25,1.25" style="filter:grayscale(1)"></video></section>');
  const done = await new Promise((resolve) => {
    const queue = createExports({ drafts: () => null, onChange(job) {
      if (['done', 'failed', 'cancelled'].includes(job.status)) resolve(job);
    } });
    queue.start({ id: 'sample-accurate-draft', name: 'Sample cut', path: root },
      { kind: 'nle', format: 'capcut', footage: 'render', audio: 'clips', alpha: 'png', fps: 24 },
      { folder: join(root, 'out') });
  });
  assert.equal(done.status, 'done', done.error);
  const draft = JSON.parse(readFileSync(done.outputs.find(file => basename(file) === draftFile()), 'utf8'));
  const cut = draft.tracks[0].segments[0];
  const asset = draft.materials.videos.find(item => item.id === cut.material_id);
  assert.equal(cut.target_timerange.duration, 1000000);
  const media = done.outputs.find(file => basename(file) === basename(asset.path));
  const delivered = execFileSync('ffmpeg', ['-v', 'error', '-i', media, '-vn', '-ar', String(rate), '-ac', '2', '-f', 's16le', 'pipe:1']);
  const selected = source.subarray(rate / 4 * 4, (rate / 4 + rate) * 4);
  const firstSample = Math.round(cut.source_timerange.start * rate / 1_000_000);
  const active = delivered.subarray(firstSample * 4, firstSample * 4 + selected.length);
  assert.equal(active.length, selected.length);
  assert.ok(active.equals(selected), 'the rendered draft movie must carry the original cut without moving either sound channel');
});
