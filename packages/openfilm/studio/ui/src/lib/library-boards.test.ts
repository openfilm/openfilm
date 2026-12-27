/* What two windows change of one mood board at the same time (library-boards.ts): nobody's change is lost. */
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { endsOf } from './board-layout.ts';
import { mergedThings, settled, thingId, withInside, type BoardArrow, type BoardThing } from './library-boards.ts';

const at = (id: string, x = 0): BoardThing => ({ id, kind: 'picture', path: `saved/${id}.jpg`, x, y: 0, w: 100, h: 100 });
const said = (things: readonly BoardThing[]) => things.map(({ id, x }) => `${id}${x}`).join(' ');

test('what was changed here is put on what was changed there', () => {
  const base = [at('a'), at('b'), at('c'), at('d')];
  /* here: a moved, c taken off, n new. There: b moved, d taken off, m new */
  assert.equal(said(mergedThings(base, [at('a', 5), at('b'), at('d'), at('n')], [at('a'), at('b', 7), at('c'), at('m')])), 'a5 b7 n0 m0');
  assert.equal(said(mergedThings(base, [at('a', 5), ...base.slice(1)], [at('a', 9), ...base.slice(1)])), 'a5 b0 c0 d0', 'changed in both places: ours');
  assert.equal(said(mergedThings(base, base, [at('c')])), 'c0', 'nothing changed here: as they have it');
});

test('each thing is called something of its own that the server takes', () => {
  const ids = Array.from({ length: 500 }, thingId);
  assert.equal(new Set(ids).size, 500);
  assert.ok(ids.every((id) => /^[a-z0-9]{10}$/.test(id)));
});

test('an arrow follows what it holds on to, and stays where it was once that is gone', () => {
  const arrow: BoardArrow = { id: 'v', kind: 'arrow', x: 0, y: 0, w: 10, h: 0, turn: 'se', size: 2, tail: 'a', head: 'b' };
  const [, , first] = settled([at('a'), at('b', 300), arrow]) as [BoardThing, BoardThing, BoardArrow];
  assert.deepEqual(endsOf(first), { from: { x: 108, y: 50 }, to: { x: 292, y: 50 } });
  const there = [at('a'), at('b', 300), first];
  assert.equal(settled(there), there, 'nothing moved: the same list');
  const [, , turned] = settled([at('a', 900), at('b', 300), first]) as [BoardThing, BoardThing, BoardArrow];
  assert.deepEqual(endsOf(turned), { from: { x: 892, y: 50 }, to: { x: 408, y: 50 } });
  const [, left] = settled([at('a'), first]) as [BoardThing, BoardArrow];
  assert.deepEqual([left.tail, left.head, endsOf(left).to], ['a', undefined, { x: 292, y: 50 }]);
});

test('what stands in a part goes where it goes', () => {
  const part: BoardThing = { id: 'p', kind: 'part', name: 'Light', size: 16, x: -10, y: -10, w: 230, h: 120 };
  const small: BoardThing = { ...part, id: 'q', x: 0, y: 0, w: 60, h: 60 };
  const things = [part, small, at('a'), at('b', 160), at('c', 500)];
  assert.deepEqual([...withInside(new Set(['p']), things)].sort(), ['a', 'b', 'p', 'q'], 'whatever has its middle in it, and a smaller part');
  const arrow: BoardThing = { id: 'v', kind: 'arrow', x: 100, y: 50, w: 60, h: 0, turn: 'se', size: 2, tail: 'a', head: 'b' };
  assert.ok(withInside(new Set(['p']), [...things, arrow]).has('v'), 'an arrow between two of them');
  assert.ok(!withInside(new Set(['p']), [...things, { ...arrow, head: 'c' }]).has('v'), 'one that goes to something else follows by itself');
  const one = new Set(['a']);
  assert.equal(withInside(one, things), one);
});
