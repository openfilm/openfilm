import { test } from 'node:test';
import assert from 'node:assert/strict';
import { execFileSync, spawnSync } from 'node:child_process';
import { closeSync, constants, mkdirSync, mkdtempSync, openSync, readdirSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { setTimeout as wait } from 'node:timers/promises';
import { createExports } from './exports.mjs';
import { probeSource } from './nle.mjs';

const mac = process.platform === 'darwin' && spawnSync('ffprobe', ['-version'], { stdio: 'ignore' }).status === 0;
async function until(check, ms) {
  const deadline = performance.now() + ms;
  while (!check() && performance.now() < deadline) await wait(25);
  return check();
}

test('Mac cancellation releases a batch of blocked media probes without waiting for the sources', { skip: !mac, timeout: 25000 }, async () => {
  const root = mkdtempSync(join(tmpdir(), 'of-probe-'));
  const out = join(root, 'delivery');
  const project = { id: 'p', name: 'blocked', path: root };
  const queue = createExports();
  const writers = [];
  const prefix = 'paused-' + process.pid + '-';
  const probes = () => {
    const r = spawnSync('pgrep', ['-P', String(process.pid), '-f', 'ffprobe.*' + prefix], { encoding: 'utf8' });
    assert.ok(r.status === 0 || r.status === 1);
    return r.stdout.trim().split('\n').filter(Boolean);
  };
  try {
    mkdirSync(out);
    writeFileSync(join(out, 'keep.txt'), 'previous');
    // A real probe with an input that cannot deliver a header until we close our writer.
    const names = Array.from({ length: 4 }, (_, i) => prefix + i + '.mov');
    for (const name of names) {
      const path = join(root, name);
      execFileSync('mkfifo', [path]);
      writers.push(openSync(path, constants.O_RDWR | constants.O_NONBLOCK));
    }
    writeFileSync(join(root, 'film.html'), '<section>' + names.map((src, i) =>
      '<video id="clip' + i + '" src="' + src + '#t=0,1" at="' + i + '"></video>').join('') + '</section>');
    const job = queue.start(project, { kind: 'nle', format: 'otio', media: 'copy', footage: 'source' }, { folder: out });
    const status = () => queue.list('p').find(j => j.id === job.id);
    assert.ok(await until(() => probes().length === names.length, 10000), 'the four probes must actually be waiting');
    queue.cancel(job.id);
    assert.ok(await until(() => status().status === 'cancelled', 2500), 'cancellation must not wait for source I/O');
    assert.deepEqual(probes(), []);
    assert.deepEqual(status().outputs, []);
    assert.equal(status().unavailableMedia, undefined);
    assert.deepEqual(readdirSync(out), ['keep.txt']);
  } finally {
    for (const writer of writers) closeSync(writer);
    await queue.stopAll();
    rmSync(root, { recursive: true, force: true });
  }
});

test('Mac probe cancellation is local to the caller and leaves later probes usable', { skip: !mac, timeout: 10000 }, async () => {
  const root = mkdtempSync(join(tmpdir(), 'of-probe-valid-'));
  try {
    const path = join(root, 'tiny.ppm');
    writeFileSync(path, Buffer.concat([Buffer.from('P6\n2 1\n255\n'), Buffer.from([0, 30, 240, 90, 20, 3])]));
    const cancelled = new AbortController();
    cancelled.abort();
    assert.deepEqual(await probeSource(path, false, cancelled.signal), {});
    const healthy = new AbortController();
    const actual = await probeSource(path, false, healthy.signal);
    assert.equal(actual.w, 2);
    assert.equal(actual.h, 1);
    healthy.abort();
    assert.deepEqual(await probeSource(path), actual);
  } finally {
    rmSync(root, { recursive: true, force: true });
  }
});
