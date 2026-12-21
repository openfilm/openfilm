import assert from 'node:assert/strict';
import { mkdir, mkdtemp, readFile, rename, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { test } from 'node:test';
import { setImmediate as nextTurn } from 'node:timers/promises';
import { cloneFile } from 'openfilm/kernel/server/clone';
import { draftCache } from './draft-media.mjs';
import { draftCaches, openWithStills, writeNleMedia } from './nle-io.mjs';

const jobs = (...kinds) => kinds.map((kind, id) => ({ id, job: { kind } }));

test('draft conversion advances within a file, ignoring duplicate times and retries until the write finishes (#730)', async () => {
  const seen = [];
  const controller = new AbortController();
  await writeNleMedia(jobs('copy', 'copy', 'transcode', 'remux'), controller.signal, async ({ job }, partial) => {
    if (job.kind === 'transcode') {
      for (const fraction of [0, 0.25, 0.25, NaN, 0.1, 0.5, 1.02]) partial(fraction);
      assert.ok(seen.at(-1) < 3, 'finishing the container still belongs to the current file');
    } else if (job.kind === 'remux') partial(0.5);
  }, n => seen.push(n), 'win32');
  assert.deepEqual(seen, [1, 2, 2.25, 2.5, 2.999, 3, 3.5, 4]);
  await assert.rejects(writeNleMedia(jobs('transcode'), controller.signal, async (_, partial) => {
    partial(0.1);
    controller.abort();
    partial(0.4);
  }, n => seen.push(n)), /cancelled/);
  assert.equal(seen.at(-1), 0.1);
});

test('still facts overlap opening, at most four at a time, closing on cancellation and draining on error', async () => {
  for (const outcome of ['ok', 'cancel', 'open error', 'probe error']) {
    const controller = new AbortController();
    let active = 0, peak = 0, closed = 0, overlap = false;
    const tab = { close: async () => { closed++; } };
    const opening = nextTurn().then(() => {
      overlap = active > 0;
      if (outcome === 'open error') throw new Error(outcome);
      if (outcome === 'cancel') controller.abort();
      return tab;
    });
    const result = openWithStills(opening, new Set(['a', 'b', 'c', 'd', 'e', 'a']), async path => {
      peak = Math.max(peak, ++active);
      await nextTurn();
      active--;
      if (path === 'a' && outcome === 'probe error') throw new Error(outcome);
    }, controller.signal);
    if (outcome === 'ok') assert.equal(await result, tab);
    else await assert.rejects(result, outcome === 'cancel' ? { name: 'AbortError' } : { message: outcome });
    assert.equal(overlap, true);
    assert.equal(peak, 4);
    assert.equal(active, 0);
    assert.equal(closed, Number(outcome === 'cancel' || outcome === 'probe error'));
  }
});

test('Windows draft cache scans only for rendered media, once per export and with each browser version', async () => {
  let scans = 0;
  const version = async () => `engine-${++scans}`;
  const cacheFor = await draftCaches(version, 'win32');
  assert.equal(await cacheFor('one', 'browser-a', jobs('copy', 'link', 'stem', 'transcode', 'raster')), null);
  assert.equal(scans, 0);
  const rendered = jobs('copy', 'render');
  const a = await cacheFor('two', 'browser-a', rendered);
  const b = await cacheFor('three', 'browser-b', rendered);
  assert.equal(scans, 1);
  assert.equal(a.keyOf('clip'), draftCache('two', 'engine-1:browser-a').keyOf('clip'));
  assert.notEqual(a.keyOf('clip'), b.keyOf('clip'));
  const next = await draftCaches(version, 'win32');
  assert.notEqual((await next('two', 'browser-a', rendered)).keyOf('clip'), a.keyOf('clip'));
  assert.equal(scans, 2);
});

test('only consecutive Windows copies overlap, keeping conversion order and monotonic progress', async () => {
  const files = jobs('copy', 'stem', 'copy', 'transcode', 'raster', 'copy', 'copy', 'draft-audio-slice');
  for (const platform of ['win32', 'darwin', 'linux']) {
    const progress = [], started = [];
    let busy = 0, peak = 0;
    await writeNleMedia(files, new AbortController().signal, async ({ id, job }) => {
      started.push(id);
      peak = Math.max(peak, ++busy);
      const copy = ['copy', 'stem'].includes(job.kind);
      if (!copy) assert.equal(busy, 1);
      await nextTurn();
      if (!id) await nextTurn();
      if (!copy) assert.equal(busy, 1);
      busy--;
    }, (n) => progress.push(n), platform);
    assert.equal(peak, platform === 'win32' ? 2 : 1);
    assert.deepEqual(started, files.map((file) => file.id));
    assert.deepEqual(progress, files.map((file) => file.id + 1));
  }
});

test('a failed or cancelled Windows copy drains the other writer before cleanup and starts no more files', async () => {
  for (const cancel of [false, true]) {
    const controller = new AbortController();
    const started = [], finished = [];
    const full = Object.assign(new Error('disk full'), { code: 'ENOSPC' });
    await assert.rejects(writeNleMedia(jobs('copy', 'copy', 'copy', 'transcode'), controller.signal, async ({ id }) => {
      started.push(id);
      if (id === 0) {
        await Promise.resolve();
        if (!cancel) throw full;
        controller.abort();
      } else {
        await nextTurn();
        finished.push(id);
      }
    }, () => {}, 'win32'), (e) => cancel ? e.message === 'cancelled' : e === full);
    assert.deepEqual(started, [0, 1]);
    assert.deepEqual(finished, [1]);
  }
});

test('moved NLE copies keep every byte and editing them leaves the originals untouched', async (t) => {
  const root = await mkdtemp(join(tmpdir(), 'of-nle-io-'));
  t.after(() => rm(root, { recursive: true, force: true }));
  const stage = join(root, 'stage'), moved = join(root, 'moved');
  await mkdir(stage);
  const files = jobs('copy', 'copy', 'copy', 'stem').map((file) => ({
    ...file, name: `素材 ${file.id}.bin`, bytes: Buffer.alloc((64 << 10) + file.id, file.id),
  }));
  for (const file of files) await writeFile(join(root, file.name), file.bytes);
  await writeNleMedia(files, new AbortController().signal, ({ name }) => cloneFile(join(root, name), join(stage, name)), () => {}, 'win32');
  await rename(stage, moved);
  for (const { name, bytes } of files) {
    assert.deepEqual(await readFile(join(moved, name)), bytes);
    await writeFile(join(moved, name), 'edited');
    assert.deepEqual(await readFile(join(root, name)), bytes);
  }
});
