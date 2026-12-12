import { test } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs/promises';
import { syncBuiltinESMExports } from 'node:module';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { setImmediate as nextTurn } from 'node:timers/promises';
import { confirmBlenderMovieClocks } from './otio-blender.mjs';

test('cancelling optional Blender clock verification returns while a filesystem read is still outstanding', async (t) => {
  const folder = await fs.mkdtemp(join(tmpdir(), 'openfilm-otio-clock-'));
  const path = join(folder, 'media', 'clip.mov');
  const ref = { target_url: 'media/clip.mov', metadata: {}, available_range: { duration: { rate: 30, value: 60 } } };
  const doc = { metadata: { openfilm: { fps: 25 } }, tracks: { children: [{ kind: 'Video', children: [{
    media_references: { MAIN: ref }, metadata: { openfilm: { link_group: 'clip' } }, effects: [],
    source_range: { start_time: { value: 6 }, duration: { value: 30 } },
  }] }] } };
  const realStat = fs.stat;
  const entered = Promise.withResolvers();
  const release = Promise.withResolvers();
  const returned = Promise.withResolvers();
  const mocked = t.mock.method(fs, 'stat', async (location, ...args) => {
    if (location === path) {
      entered.resolve();
      await release.promise;
      returned.resolve();
    }
    return realStat(location, ...args);
  });
  syncBuiltinESMExports();
  const controller = new AbortController();
  try {
    const pending = confirmBlenderMovieClocks(doc, folder, controller.signal)
      .then(() => 'completed', (error) => error.name);
    await entered.promise;
    controller.abort();
    const atCancel = await Promise.race([pending, nextTurn().then(() => 'still reading')]);
    release.resolve();
    await returned.promise;
    await pending;
    await nextTurn();
    assert.equal(atCancel, 'AbortError');
    assert.deepEqual(ref.metadata, {});
  } finally {
    release.resolve();
    mocked.mock.restore();
    syncBuiltinESMExports();
    await fs.rm(folder, { recursive: true, force: true });
  }
});
