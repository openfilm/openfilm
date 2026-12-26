import assert from 'node:assert/strict';
import { test } from 'node:test';
import { outNow, readAnew, throwOut, under, type Thrown } from './library-bin.ts';

const now = () => new Promise((done) => setImmediate(done));
/** A bin that answers when it is told to; what has `stuck` in its name does not go. */
function bin() {
  const back: string[][] = [];
  let answer: (() => void) | null = null;
  return {
    back,
    answer: async () => { answer!(); await now(); },
    send: (paths: readonly string[]) => new Promise<Thrown>((done) => { answer = () => done({ thrown: paths.filter((path) => !path.includes('stuck')).map((path) => ({ id: `id of ${path}`, path })), failed: paths.filter((path) => path.includes('stuck')).map((path) => ({ path })), at: performance.now() }); }),
    bring: async (ids: readonly string[]) => { back.push([...ids]); },
  };
}
const read = () => { const at = performance.now(); readAnew('files', at); readAnew('folders', at); };

test('a path is under a folder, never under one that only begins the same', () => {
  const is = under(['saved/a', 'saved/b/c.jpg']);
  assert.deepEqual(['saved/a', 'saved/a/x/y.jpg', 'saved/b/c.jpg', 'saved/ab.jpg', 'saved/b/c.jpg2', 'saved'].map(is), [true, true, true, false, false, false]);
});

test('thrown away: hidden at once, and until both lists were read without it', async () => {
  const one = bin();
  const ended: string[][] = [];
  throwOut(['saved/a.jpg', 'saved/trip'], { send: one.send, back: one.bring }, (failed) => ended.push(failed.map(({ path }) => path)));
  assert.equal(outNow()('saved/a.jpg'), true);
  assert.equal(outNow()('saved/trip/b.jpg'), true);
  read();
  assert.equal(outNow()('saved/a.jpg'), true, 'it was on its way as that was read');
  const early = performance.now();
  await one.answer();
  assert.deepEqual(ended, [[]]);
  readAnew('files', early);
  readAnew('folders', early);
  assert.equal(outNow()('saved/a.jpg'), true, 'that reading had begun before it was in the bin');
  readAnew('files', performance.now());
  assert.equal(outNow()('saved/a.jpg'), true, 'the folders were not read yet');
  readAnew('folders', performance.now());
  assert.equal(outNow()('saved/a.jpg'), false, 'what is there by that name now is something else');
});

test('undone: back by the names they have in the bin, and shown again', async () => {
  const one = bin();
  const undo = throwOut(['saved/c.jpg'], { send: one.send, back: one.bring }, () => {});
  const undone = undo();
  assert.equal(outNow()('saved/c.jpg'), true);
  await one.answer();
  await undone;
  assert.deepEqual(one.back, [['id of saved/c.jpg']]);
  assert.equal(outNow()('saved/c.jpg'), false);
});

test('what could not go is shown again, and the rest stays away', async () => {
  const one = bin();
  const ended: string[][] = [];
  const undo = throwOut(['saved/d.jpg', 'saved/stuck.jpg'], { send: one.send, back: one.bring }, (failed) => ended.push(failed.map(({ path }) => path)));
  await one.answer();
  assert.deepEqual(ended, [['saved/stuck.jpg']]);
  assert.equal(outNow()('saved/stuck.jpg'), false);
  assert.equal(outNow()('saved/d.jpg'), true);
  await undo();
  assert.deepEqual(one.back, [['id of saved/d.jpg']]);
});

test('nothing answered: all of it is shown again, and there is no way back', async () => {
  const ended: string[][] = [];
  const undo = throwOut(['saved/e.jpg'], { send: async () => { throw new Error('away'); }, back: async () => {} }, (failed) => ended.push(failed.map(({ path }) => path)));
  await now();
  assert.deepEqual(ended, [['saved/e.jpg']]);
  assert.equal(outNow()('saved/e.jpg'), false);
  await assert.rejects(undo());
});

test('thrown away, put back and thrown away again: each time for itself', async () => {
  const first = bin();
  const again = bin();
  const undo = throwOut(['saved/f.jpg'], { send: first.send, back: first.bring }, () => {});
  await first.answer();
  await undo();
  throwOut(['saved/f.jpg'], { send: again.send, back: again.bring }, () => {});
  read();
  assert.equal(outNow()('saved/f.jpg'), true);
  await again.answer();
  read();
  assert.equal(outNow()('saved/f.jpg'), false);
});
