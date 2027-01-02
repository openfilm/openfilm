// @ts-check
import assert from 'node:assert/strict';
import { test } from 'node:test';
import { upstream, downstream, topoOrder, hasCycle, cycleOf, layers, criticalPath, resourcesOf } from './graph.mjs';

/** A plan from pairs of [id, deps]; extra fields per task as given. */
const plan = (/** @type {Record<string, { deps?: string[], status?: string, outputs?: string[], resources?: string[] }>} */ tasks) => ({
  tasks: Object.entries(tasks).map(([id, t]) => ({ id, deps: t.deps ?? [], ...t })),
});

test('upstream is transitive and excludes the task itself', () => {
  const p = plan({ a: {}, b: { deps: ['a'] }, c: { deps: ['b'] }, d: { deps: ['a', 'c'] } });
  assert.deepEqual(upstream(p, 'd'), ['a', 'c', 'b']);
  assert.deepEqual(upstream(p, 'a'), []);
  assert.deepEqual(upstream(p, 'nope'), []);
});

test('downstream is the reverse of upstream', () => {
  const p = plan({ a: {}, b: { deps: ['a'] }, c: { deps: ['b'] } });
  assert.deepEqual(downstream(p, 'a'), ['b', 'c']);
  assert.deepEqual(downstream(p, 'c'), []);
  assert.deepEqual(downstream(p, 'ghost'), []);
});

test('topoOrder puts every task after its deps, ties in plan order', () => {
  const p = plan({ a: {}, b: {}, c: { deps: ['a', 'b'] }, d: { deps: ['c'] } });
  assert.deepEqual(topoOrder(p), ['a', 'b', 'c', 'd']);
});

test('topoOrder is null on a cycle', () => {
  const p = plan({ a: { deps: ['c'] }, b: { deps: ['a'] }, c: { deps: ['b'] } });
  assert.equal(topoOrder(p), null);
  assert.equal(hasCycle(p), true);
  /* a rotation of the loop: a waits on c, b on a, c on b */
  assert.deepEqual(cycleOf(p), ['c', 'b', 'a']);
});

test('a task that waits on itself is a cycle of one', () => {
  const p = plan({ a: { deps: ['a'] }, b: {} });
  assert.deepEqual(cycleOf(p), ['a']);
  assert.equal(hasCycle(p), true);
});

test('layers put sources at 0 and a task below its deepest dep', () => {
  const p = plan({ a: {}, b: {}, c: { deps: ['a'] }, d: { deps: ['a', 'c'] } });
  const layer = layers(p);
  assert.equal(layer.get('a'), 0);
  assert.equal(layer.get('b'), 0);
  assert.equal(layer.get('c'), 1);
  assert.equal(layer.get('d'), 2);
});

test('layers survive a broken plan (the loop held tasks take one)', () => {
  const p = plan({ a: {}, b: { deps: ['a'] }, x: { deps: ['y'] }, y: { deps: ['x'] } });
  const layer = layers(p);
  assert.equal(layer.get('a'), 0);
  assert.equal(layer.get('b'), 1);
  assert.equal(typeof layer.get('x'), 'number');
});

test('criticalPath is the longest chain, first task first, done tasks weighing nothing', () => {
  const p = plan({
    top: {},
    left: { deps: ['top'] },
    leftDeep: { deps: ['left'] },
    right: { deps: ['top'] },
    rightDeep: { deps: ['right'] },
    end: { deps: ['leftDeep', 'rightDeep'] },
  });
  assert.deepEqual(criticalPath(p), ['top', 'left', 'leftDeep', 'end'], 'the two chains tie; the plan\'s order keeps the left');
  /* the same graph with leftDeep done: the chain goes the right way now */
  const done = plan({
    top: {},
    left: { deps: ['top'] },
    leftDeep: { deps: ['left'], status: 'done' },
    right: { deps: ['top'] },
    rightDeep: { deps: ['right'] },
    end: { deps: ['leftDeep', 'rightDeep'] },
  });
  assert.deepEqual(criticalPath(done), ['top', 'right', 'rightDeep', 'end']);
});

test('criticalPath keeps the plan order among equals and takes a weightOf', () => {
  const p = plan({ a: {}, b: {}, c: { deps: ['a', 'b'] } });
  const weightOf = (/** @type {{ id: string }} */ t) => (t.id === 'b' ? 5 : 1);
  assert.deepEqual(criticalPath(p, weightOf), ['b', 'c']);
  assert.deepEqual(criticalPath(p), ['a', 'c']);
});

test('resourcesOf derives from outputs: timelines and the shared project', () => {
  const p = plan({});
  assert.deepEqual(resourcesOf({ id: 't-1', outputs: ['film.html'] }, p), ['timeline:main']);
  assert.deepEqual(resourcesOf({ id: 't-2', outputs: ['timelines/Part1/film.html'] }, p), ['timeline:Part1']);
  assert.deepEqual(resourcesOf({ id: 't-3', outputs: ['assets/image/dawn.png'] }, p), ['shared:project']);
  assert.deepEqual(resourcesOf({ id: 't-4', outputs: ['.openfilm/settings.json'] }, p), ['shared:project']);
  assert.deepEqual(
    resourcesOf({ id: 't-5', outputs: ['film.html', 'assets/x.png', 'timelines/Part1/film.html'] }, p),
    ['timeline:main', 'shared:project', 'timeline:Part1'],
  );
  assert.deepEqual(resourcesOf({ id: 't-6' }, p), []);
});

test('resourcesOf takes what the task declares over what its outputs say', () => {
  const p = plan({});
  assert.deepEqual(resourcesOf({ id: 't-1', resources: ['timeline:Part2'], outputs: ['film.html'] }, p), ['timeline:Part2']);
});
