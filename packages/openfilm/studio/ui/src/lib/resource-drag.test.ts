import { test } from 'node:test';
import assert from 'node:assert/strict';
import { clearResourceDrag, dragLocalMedia, dragSaid, localMediaOf, localMediaPaths, peekResourceDrag, peekResourceDragItems, readResourceDragData, readResourceDragItems, RESOURCE_DRAG_ITEMS_TYPE, RESOURCE_DRAG_TYPE, saidOf, setResourceDragData } from './resource-drag.ts';

test('multi-drag carries every picked file while a single drag writes only the single payload', () => {
  const values = new Map<string, string>();
  const data = { setData: (k: string, v: string) => values.set(k, v), getData: (k: string) => values.get(k) ?? '' };
  const a = { path: 'assets/a.mp4', name: 'a.mp4', kind: 'video' as const, durationMs: 2000 };
  const b = { path: 'assets/b.mp4', name: 'b.mp4', kind: 'video' as const, durationMs: 3000 };
  setResourceDragData(data, a);
  assert.equal(values.has(RESOURCE_DRAG_ITEMS_TYPE), false);
  assert.deepEqual([...values.keys()].sort(), [RESOURCE_DRAG_TYPE, 'text/plain'].sort());
  assert.deepEqual(readResourceDragItems(data).map((f) => f.path), ['assets/a.mp4']);
  assert.deepEqual(peekResourceDragItems().map((f) => f.path), ['assets/a.mp4']);

  setResourceDragData(data, b, [a, b]);
  assert.equal(readResourceDragData(data)!.path, b.path, 'single-item reader still sees the primary item');
  assert.equal(peekResourceDrag()!.path, b.path);
  assert.deepEqual(readResourceDragItems(data).map((f) => f.path), [a.path, b.path], 'in the order given, whichever is held');
  assert.deepEqual(peekResourceDragItems().map((f) => f.path), [a.path, b.path]);

  // untrusted array entries are filtered like the single payload
  values.set(RESOURCE_DRAG_ITEMS_TYPE, JSON.stringify([{ path: 'assets/ok.png', kind: 'image' }, { path: '' }, null]));
  assert.deepEqual(readResourceDragItems(data).map((f) => f.path), ['assets/ok.png']);
  clearResourceDrag();
  assert.deepEqual(peekResourceDragItems(), []);
});

test('a library drag keeps disk paths inside its window and resolves only safe relative paths', async () => {
  const values = new Map<string, string>();
  const source = { setData: (k: string, v: string) => values.set(k, v), getData: (k: string) => values.get(k) ?? '' };
  let reads = 0;
  dragLocalMedia(source, async () => {
    reads++;
    return localMediaPaths('/library', ['saved/旅行 #1', 'assets/other', 'saved/../other', 'saved//other', 'saved/x\\y'], true);
  });
  assert.equal(reads, 0);
  assert.ok([...values.values()].every(v => !v.includes('library')));
  assert.equal(localMediaOf({ getData: () => '/other' }), null);
  const resolve = localMediaOf(source);
  clearResourceDrag();
  assert.equal(localMediaOf(source), null);
  assert.deepEqual(await resolve!(), ['/library/旅行 #1']);
  assert.deepEqual(localMediaPaths('D:\\shoot', ['assets/scene', 'D:/folder', '/etc', '../elsewhere'], false), ['D:\\shoot\\assets\\scene']);
});

test('the words a title is to say survive a drag, none of its own too', () => {
  const values = new Map<string, string>();
  const carried = (words?: string) => {
    setResourceDragData({ setData: (k, v) => values.set(k, v) }, { path: 'openfilm/a/files/a.html', kind: 'mg', name: 'A', saved: 'openfilm/a', ...(words == null ? {} : { words }) });
    return readResourceDragData({ getData: (k) => values.get(k) ?? '' })?.words;
  };
  assert.deepEqual([carried('Summer'), carried(''), carried()], ['Summer', '', undefined]);
  clearResourceDrag();
});

test('a source range survives drag serialization', () => {
  const values = new Map<string, string>();
  setResourceDragData({ setData: (k, v) => values.set(k, v) }, { path: 'assets/a.mp4', kind: 'video', name: 'a.mp4', durationMs: 30000, range: { inMs: 4750, outMs: 7125 } });
  const file = readResourceDragData({ getData: (k) => values.get(k) ?? '' })!;
  assert.deepEqual(file.range, { inMs: 4750, outMs: 7125 });
  assert.deepEqual(peekResourceDrag(), file);
  clearResourceDrag();
  assert.equal(peekResourceDrag(), null);
});

test('untrusted drag ranges are validated and clamped to the known source duration', () => {
  const read = (range: unknown) => readResourceDragData({ getData: () => JSON.stringify({ path: 'a.mp4', durationMs: 10000, range }) })!;
  assert.deepEqual(read({ inMs: 2000, outMs: 12000 }).range, { inMs: 2000, outMs: 10000 });
  for (const range of [{ inMs: -1, outMs: 2000 }, { inMs: 2000, outMs: 2000 }, { inMs: '0', outMs: 2000 }, { inMs: 10001, outMs: 12000 }]) assert.equal(read(range).range, undefined);
});

test('a file of another project says which one through a drag, with its length, and nothing else is taken as one', () => {
  const values = new Map<string, string>();
  setResourceDragData({ setData: (k, v) => values.set(k, v) }, { path: 'assets/sky.mp4', kind: 'video', name: 'sky.mp4', durationMs: 12000, fromProject: 'p-last-week' });
  const file = readResourceDragData({ getData: (k) => values.get(k) ?? '' })!;
  assert.equal(file.fromProject, 'p-last-week');
  assert.equal(file.durationMs, 12000, 'it lands as long as it is');
  const plain = new Map<string, string>();
  setResourceDragData({ setData: (k, v) => plain.set(k, v) }, { path: 'assets/a.png', kind: 'image', name: 'a.png', fromProject: '' } as never);
  assert.equal(readResourceDragData({ getData: (k) => plain.get(k) ?? '' })!.fromProject, undefined);
  clearResourceDrag();
});

test('what something is said to the AI by is asked for only once it is let go of there, and only in its own window', async () => {
  const values = new Map<string, string>();
  const source = { setData: (k: string, v: string) => values.set(k, v), getData: (k: string) => values.get(k) ?? '' };
  const one = { id: 'library:filter/film', owner: 'studio', kind: 'library', label: 'Film', facts: 'a filter' };
  let asked = 0;
  dragSaid(source, async () => { asked += 1; return [one]; });
  assert.equal(asked, 0);
  assert.equal(saidOf({ getData: () => 'made up elsewhere' }), null);
  const said = saidOf(source);
  clearResourceDrag();
  assert.equal(saidOf(source), null, 'the drag is over');
  assert.deepEqual(await said!(), [one], 'what was let go of is still said');
  assert.equal(asked, 1);
});
