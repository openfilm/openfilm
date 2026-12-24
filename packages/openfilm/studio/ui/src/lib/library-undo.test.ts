import { after, test } from 'node:test';
import assert from 'node:assert/strict';
import { forgetSteps, say, undoLast } from './library-undo.ts';

after(forgetSteps);
const words = { undone: 'Undone', failed: 'Could not undo' };

test('the last change is taken back first; what changed nothing is no step', async () => {
  const back: string[] = [];
  say('Put in', { undo: () => { back.push('put'); } });
  say('Moved', { undo: async () => { back.push('moved'); } });
  say('Already there');
  assert.equal(await undoLast(words), true);
  assert.equal(await undoLast(words), true);
  assert.equal(await undoLast(words), false);
  assert.deepEqual(back, ['moved', 'put']);
});

test('one that cannot be taken back is said, and is not tried again', async () => {
  say('Gone', { undo: () => { throw new Error('no'); } });
  assert.equal(await undoLast(words), true);
  assert.equal(await undoLast(words), false);
});
