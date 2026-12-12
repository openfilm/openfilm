import assert from 'node:assert/strict';
import { link, mkdtemp, readdir, readFile, rename, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import test from 'node:test';
import { publishCaption, recoverMoviePairs } from './movie-pair.mjs';

const part = '.Film.partial-123-abc';
async function setup(t) {
  const dir = await mkdtemp(join(tmpdir(), 'openfilm-movie-pair-'));
  t.after(() => rm(dir, { recursive: true, force: true }));
  const abandoned = [part + '.mp4', part + '.srt'];
  await writeFile(join(dir, abandoned[0]), 'finished movie');
  await writeFile(join(dir, abandoned[1]), 'caption');
  return { dir, caption: join(dir, abandoned[1]), recover: async () => recoverMoviePairs(dir, await readdir(dir), abandoned) };
}

test('a retry finishes the interrupted pair at its collision-free stem without replacing another movie', async t => {
  const { dir, caption, recover } = await setup(t);
  await writeFile(join(dir, 'Film.mp4'), 'existing movie');
  await publishCaption(caption, join(dir, 'Film 2.srt'));
  await recover();
  assert.equal(await readFile(join(dir, 'Film 2.mp4'), 'utf8'), 'finished movie');
  assert.equal(await readFile(join(dir, 'Film.mp4'), 'utf8'), 'existing movie');
  await recover();
  assert.equal(await readFile(join(dir, 'Film 2.srt'), 'utf8'), 'caption');
});

test('an identical but independently written subtitle and a renamed user file are left alone', async t => {
  const { dir, caption, recover } = await setup(t);
  await writeFile(join(dir, 'Film.srt'), 'caption');
  await link(caption, join(dir, 'Film 2.srt'));
  await rename(join(dir, 'Film 2.srt'), join(dir, 'My edited subtitles.srt'));
  await recover();
  assert.deepEqual((await readdir(dir)).filter(name => !name.startsWith('.')).sort(), ['Film.srt', 'My edited subtitles.srt']);
});

test('a movie created by the user before recovery keeps all of its bytes', async t => {
  const { dir, caption, recover } = await setup(t);
  await publishCaption(caption, join(dir, 'Film.srt'));
  await writeFile(join(dir, 'Film.mp4'), 'user-owned');
  await recover();
  assert.equal(await readFile(join(dir, 'Film.mp4'), 'utf8'), 'user-owned');
});
