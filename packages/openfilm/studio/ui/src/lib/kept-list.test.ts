/* A list the service keeps (kept-list.ts): what is shown while changes and readings cross on their way. */
import test from 'node:test';
import assert from 'node:assert/strict';
import { keptList } from './kept-list.ts';

/** A service that answers when it is let: `list` as it has it, each question with what it is and how it is let go on. */
function made(first: string[]) {
  const service = { list: first };
  const asked: { what: string; go(): Promise<void> }[] = [];
  const held = <T>(what: string, answer: () => T) => new Promise<T>((done) => {
    asked.push({ what, go: async () => { done(answer()); await new Promise((next) => setImmediate(next)); } });
  });
  const kept = keptList({
    /* read as it is now, answered later */
    read: () => { const had = [...service.list]; return held('read', () => had); },
    tell: (ids, on) => held(`${on ? '+' : '-'}${ids.join('+')}`, () => {
      service.list = on ? [...new Set([...service.list, ...ids])] : service.list.filter((id) => !ids.includes(id));
      return [...service.list];
    }),
  });
  const next = async (what: string) => { const at = asked.findIndex((one) => one.what === what); assert.ok(at >= 0, `${what} was not asked: ${asked.map((one) => one.what)}`); await asked.splice(at, 1)[0]!.go(); };
  return { service, kept, next, waiting: () => asked.map((one) => one.what) };
}

test('it is read once, however many ask', async () => {
  const { kept, next, waiting } = made(['a']);
  kept.first(); kept.first();
  assert.equal(kept.now(), null);
  await next('read');
  kept.first();
  assert.deepEqual([kept.now(), waiting()], [['a'], []]);
});

test('a change is shown at once, and a reading begun before it does not take it back', async () => {
  const { kept, next, waiting } = made(['a']);
  kept.first();
  await next('read');
  void kept.read();
  const done = kept.change(['b'], true);
  assert.deepEqual(kept.now(), ['a', 'b']);
  await next('+b');
  await done;
  await next('read');
  assert.deepEqual(kept.now(), ['a', 'b']);
  /* how it is after all that is asked once more */
  assert.deepEqual(waiting(), ['read']);
  await next('read');
  assert.deepEqual([kept.now(), waiting()], [['a', 'b'], []]);
});

test('of several changes at once each stays, whichever arrives first', async () => {
  const { kept, next, waiting } = made(['a']);
  kept.first();
  await next('read');
  void kept.change(['b'], true); void kept.change(['c'], true); void kept.change(['a'], false);
  assert.deepEqual(kept.now(), ['b', 'c']);
  await next('+c');
  assert.deepEqual(kept.now(), ['b', 'c']);
  await next('+b');
  assert.deepEqual([kept.now(), waiting()], [['b', 'c'], ['-a']]);
  await next('-a');
  await next('read');
  assert.deepEqual([kept.now(), waiting()], [['c', 'b'], []]);
});

test('what another window changed meanwhile is there with the answer', async () => {
  const { service, kept, next } = made(['a']);
  kept.first();
  await next('read');
  service.list = ['a', 'theirs'];
  void kept.change(['mine'], true);
  await next('+mine');
  assert.deepEqual(kept.now(), ['a', 'theirs', 'mine']);
});

test('a change the service did not take is taken back, and nobody is told of what is as it was', async () => {
  let told = 0, reads = 0;
  const kept = keptList({ read: async () => { reads += 1; return ['a']; }, tell: async () => { throw new Error('away'); } });
  await kept.read();
  kept.subscribe(() => { told += 1; });
  await kept.read();
  assert.equal(told, 0);
  await assert.rejects(kept.change(['b'], true), /away/);
  await new Promise((next) => setImmediate(next));
  assert.deepEqual([kept.now(), told, reads], [['a'], 2, 3]);
});
