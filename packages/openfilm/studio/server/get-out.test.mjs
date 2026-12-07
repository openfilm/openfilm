import test from 'node:test';
import assert from 'node:assert/strict';
import { join } from 'node:path';
import { outLeaves, outName } from './get.mjs';

test('--out given with a folder or an extension is taken by its name: a kind\'s files land in its own folder', () => {
  assert.equal(outName('vo/1'), '1');
  assert.equal(outName('assets/audio/vo/intro.mp3'), 'intro');
  assert.equal(outName('vo\\2'), '2');
  assert.equal(outName('intro.wav'), 'intro');
  assert.equal(outName('intro'), 'intro');
  assert.equal(outName('旁白 1'), '旁白 1');
});

test('--out whose path leaves the project is not a name of it: refused, not taken by its name', () => {
  const root = join(process.cwd(), 'project');
  for (const out of ['../outside', '..\\outside', 'vo/../../outside', '..', '/tmp/outside', join(root, '..', 'outside.mp3')]) {
    assert.equal(outLeaves(root, out), true, out);
  }
  for (const out of ['intro', 'vo/1', 'vo\\2', 'assets/audio/vo/intro.mp3', 'vo/../intro', '..intro', 'a..b', join(root, 'assets/audio/vo/intro.mp3')]) {
    assert.equal(outLeaves(root, out), false, out);
  }
});
