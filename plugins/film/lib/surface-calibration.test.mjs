import assert from 'node:assert/strict';
import test from 'node:test';
import { mkdtemp, readFile, readdir, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { surfaceCalibration } from './surface-calibration.mjs';
import { surfaceWorkerLimit } from './windows-schedule.mjs';

async function fixture(t) {
  const dir = await mkdtemp(join(tmpdir(), 'of-surface-rates-'));
  t.after(() => rm(dir, { recursive: true, force: true }));
  const pick = (extra = {}) => surfaceCalibration({
    dir, adapter: ['test GPU', '123'], workload: [1080, 30, 2], edit: 'private-film.html',
    initial: 2, upper: 2, frames: 120, ...extra,
  });
  return { dir, pick };
}

test('WebCodecs calibration compares matched edits, persists by GPU and leaves a small gain on fewer workers', async t => {
  const { dir, pick } = await fixture(t);
  for (const [card, single, expected] of [['fast', 1600, 2], ['constrained', 800, 1], ['close', 1030, 1]]) {
    const adapter = [card, '123'];
    for (const n of [2, 1, 2, 1]) {
      const plan = await pick({ adapter });
      assert.equal(plan.decision.workers, n);
      assert.equal(await plan.record(n === 2 ? 1000 : single), true);
      if (n === 2) assert.equal((await pick({ adapter, edit: 'different.html' })).decision.mode, 'baseline');
    }
    const { decision } = await pick({ adapter, edit: 'similar.html' });
    assert.equal(decision.mode, 'calibrated');
    assert.equal(decision.workers, expected);
    assert.equal((await pick({ adapter: [card, '124'] })).decision.mode, 'baseline');
    assert.equal((await pick({ adapter, workload: [2160, 30, 2] })).decision.mode, 'baseline');
  }
  for (const file of await readdir(dir)) {
    const text = await readFile(join(dir, file), 'utf8');
    assert.doesNotMatch(text, /private-film|fast|constrained|close/);
  }
});

test('WebCodecs calibration can advance the three-worker threshold only under the live safety limits', async t => {
  const { pick } = await fixture(t);
  const sample = { gpu: { free: 5200, total: 8192, compute: 20, memory: 25, decoder: 12, encoder: 20 } };
  const trial = { pair: 2, third: 12 };
  const initial = surfaceWorkerLimit(450, 30, 5, sample);
  const upper = surfaceWorkerLimit(450, 30, 5, sample, trial);
  assert.equal(initial, 2);
  assert.equal(upper, 3);
  for (const n of [2, 3, 2, 3]) {
    const plan = await pick({ initial, upper, frames: 450 });
    assert.equal(plan.decision.workers, n);
    await plan.record(n === 3 ? 800 : 1000);
  }
  assert.equal((await pick({ initial, upper, frames: 450 })).decision.workers, 3);
  // The shortest measured win lowers the default 24-second threshold.
  // Lengths below it still need their own measurement.
  assert.equal((await pick({ initial, upper, frames: 480 })).decision.fromFrameCount, 450);
  assert.equal((await pick({ initial, upper, frames: 420 })).decision.mode, 'baseline');
  assert.equal(surfaceWorkerLimit(450, 30, 4, sample, trial), 2);
  assert.equal(surfaceWorkerLimit(450, 30, 5, undefined, trial), 2);
  assert.equal(surfaceWorkerLimit(450, 30, 5, { gpu: { ...sample.gpu, encoder: 99 } }, trial), 1);
  assert.equal((await pick({ upper: 2 })).decision.mode, 'baseline');
});

test('WebCodecs calibration raises the crossover after a loss and requires a matched pair', async t => {
  const { pick } = await fixture(t);
  const run = (edit, frames) => pick({ edit, frames, initial: 2, upper: 2 });
  await (await run('heavy', 180)).record(1500);
  await (await run('light', 180)).record(500);
  assert.equal((await run('heavy', 180)).decision.mode, 'trial');
  for (const ms of [1000, 1500, 1000]) await (await run('heavy', 180)).record(ms);
  const shorter = (await run('other', 150)).decision;
  assert.equal(shorter.throughFrameCount, 180);
  assert.equal(shorter.workers, 1);
  assert.equal((await run('other', 210)).decision.mode, 'baseline');
});

test('WebCodecs calibration separates page edits and backs off after a throttled trial without timing it', async t => {
  const { dir, pick } = await fixture(t);
  const version = digest => pick({ edit: ['film.html', [['mark.html', digest]]], upper: 3, frames: 450 });
  await (await version('first')).record(1200);
  assert.equal((await version('changed')).decision.mode, 'baseline');
  const three = await version('first');
  assert.equal(three.decision.workers, 3);
  assert.equal(await three.defer(), true);
  const held = await version('first');
  assert.deepEqual(held.decision, { mode: 'deferred', workers: 2 });
  assert.equal(await held.record(6000), false);
  assert.equal((await pick()).decision.mode, 'baseline');
  const file = join(dir, (await readdir(dir))[0]);
  const data = JSON.parse(await readFile(file, 'utf8'));
  assert.equal(data.samples.length, 1);
  assert.equal(data.samples[0].fps, 375);
  data.samples[0].retryAt = Date.now() - 1;
  await writeFile(file, JSON.stringify(data));
  assert.equal((await version('first')).decision.workers, 3);
});

test('WebCodecs calibration rejects invalid times, requests a third sample for noise and ignores stale or broken data', async t => {
  const { dir, pick } = await fixture(t);
  const first = await pick();
  for (const ms of [0, NaN, -1, Infinity]) assert.equal(await first.record(ms), false);
  // Merely planning an interrupted delivery never contributes a measurement.
  assert.deepEqual(await readdir(dir), []);
  for (const [n, ms] of [[2, 5000], [1, 1400], [2, 1000], [1, 1450], [2, 1000]]) {
    const plan = await pick();
    assert.equal(plan.decision.workers, n);
    assert.notEqual(plan.decision.mode, 'calibrated');
    await plan.record(ms);
  }
  assert.equal((await pick()).decision.workers, 2);
  const path = join(dir, (await readdir(dir))[0]);
  const saved = JSON.parse(await readFile(path, 'utf8'));
  for (const at of [0, Date.now() + 60000]) {
    await writeFile(path, JSON.stringify({ ...saved, samples: saved.samples.map(s => ({ ...s, at })) }));
    assert.equal((await pick()).decision.mode, 'baseline');
  }
  await writeFile(path, 'invalid');
  assert.equal((await pick()).decision.mode, 'baseline');
  assert.equal(await (await pick({ dir: path })).record(1000), false);
});
