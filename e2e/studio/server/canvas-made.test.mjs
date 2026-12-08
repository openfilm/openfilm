// What the canvas made before media-made.mjs kept a record of it (its .openfilm/canvas-made.json) is told as made:
// the kernel asks the canvas's `made` hook, which its program answers while Studio runs it (program-hooks.mjs).
import { test, after } from 'node:test';
import assert from 'node:assert/strict';
import { mkdirSync, mkdtempSync, realpathSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';

const scratch = realpathSync(mkdtempSync(join(tmpdir(), 'of-canvas-made-')));
process.env.OPENFILM_HOME = join(scratch, 'home');
process.env.OPENFILM_SHARED_HOME = join(scratch, 'shared');
process.env.OPENFILM_LIBRARY = join(scratch, 'Projects');
process.env.OPENFILM_SKILLS = join(scratch, 'Skills');
process.env.OPENFILM_NO_UPDATE_CHECK = '1';
after(() => rmSync(scratch, { recursive: true, force: true }));

const { madeView, noteMade, wordsByFingerprint } = await import('../../../packages/openfilm/studio/server/media-made.mjs');
const { createProject } = await import('../../../packages/openfilm/studio/server/projects.mjs');
const { startStudio } = await import('../../../packages/openfilm/studio/server/server.mjs');

/** A media file of its own bytes: `seed` tells files apart. */
function media(root, rel, seed, size = 100_000) {
  const bytes = Buffer.alloc(size);
  for (let i = 0; i < size; i++) bytes[i] = (i * 7 + seed * 13 + (i >> 9)) & 255;
  mkdirSync(join(root, rel, '..'), { recursive: true });
  writeFileSync(join(root, rel), bytes);
  return rel;
}
/** A picture made as `openfilm get image` makes one. */
const picture = (root, out, seed, args, at) => noteMade(root, { verb: 'image', args: { out, ratio: '16:9', ...args }, paths: ['ref', 'mask', 'markup'],
  via: 'fal', by: 'fal.ai', model: 'flux-2', files: [media(root, `assets/image/${out}.png`, seed)], now: at });

test('what a canvas made before there was a record says its words and who made it, and is not asked again', { skip: process.platform === 'win32', timeout: 90_000 }, async (t) => {
  const studio = await startStudio({ port: 0, openBrowser: () => {} });
  t.after(() => studio.close());
  const { path: root } = await createProject('Canvas');
  media(root, 'assets/image/a.png', 1);
  media(root, 'assets/image/b.png', 2);
  mkdirSync(join(root, '.openfilm'), { recursive: true });
  writeFileSync(join(root, '.openfilm/canvas-made.json'), JSON.stringify({ made: [
    { path: 'assets/image/a.png', make: 'image', prompt: 'a red door', via: 'fal', model: 'flux-2', at: 1000 },
    { path: 'assets/image/b.png', make: 'image', prompt: 'a red door', via: 'fal', model: 'flux-2', at: 2000 },
    { path: 'assets/image/gone.png', make: 'image', prompt: 'a blue door', at: 3000 },
  ] }));
  const view = await madeView(root);
  assert.deepEqual(Object.keys(view).sort(), ['assets/image/a.png', 'assets/image/b.png']);
  assert.deepEqual(view['assets/image/b.png'], { verb: 'image', found: false, words: 'a red door', by: 'fal.ai', model: 'flux-2', at: 2000, args: {}, refs: [],
    versions: ['assets/image/a.png', 'assets/image/b.png'] });
  /* made again with a record of its own: that is what is said of it */
  await picture(root, 'a', 1, { prompt: 'a red door, open' }, 5000);
  assert.equal((await madeView(root))['assets/image/a.png'].words, 'a red door, open');
  assert.deepEqual([...(await wordsByFingerprint()).values()].sort(), ['a red door', 'a red door, open']);
});
