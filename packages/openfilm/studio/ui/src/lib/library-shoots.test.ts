import { test } from 'node:test';
import assert from 'node:assert/strict';
import { shootsOf, whenOf } from './library-shoots.ts';
import type { OwnFile } from './library-wall.ts';

const at = (day: number, hour = 12) => new Date(2026, 11, day, hour).getTime();
const file = (path: string, takenMs: number): OwnFile => ({ path: `saved/${path}`, name: path.split('/').at(-1)!, dir: path.split('/').slice(0, -1).join('/'), size: 1, kind: 'image', mtimeMs: takenMs, takenMs });

test('a folder is a shoot by its name, the newest shoot and the newest file first', () => {
  const shoots = shootsOf([file('Trip/a.jpg', at(3)), file('Trip/b.jpg', at(4)), file('Cafe/c.jpg', at(20)), file('Trip/Day 2/d.jpg', at(5))]);
  assert.deepEqual(shoots.map((s) => [s.name, s.dir, s.files.map((f) => f.name)]), [['Cafe', 'Cafe', ['c.jpg']], ['Day 2', 'Trip/Day 2', ['d.jpg']], ['Trip', 'Trip', ['b.jpg', 'a.jpg']]]);
});

test('files in no folder, and those where new ones land, are told apart by the day', () => {
  const shoots = shootsOf([file('a.jpg', at(20, 9)), file('Mine/b.jpg', at(20, 15)), file('Mine/c.jpg', at(18))], 'Mine');
  assert.deepEqual(shoots.map((s) => [s.name, s.files.map((f) => f.name)]), [[null, ['b.jpg', 'a.jpg']], [null, ['c.jpg']]]);
});

test('a folder of many days and many files is told apart by the day; a trip of many files is not', () => {
  const roll = Array.from({ length: 90 }, (_, i) => file(`Roll/${i}.jpg`, at(1 + (i % 9))));
  assert.equal(shootsOf(roll).length, 9);
  const trip = Array.from({ length: 90 }, (_, i) => file(`Trip/${i}.jpg`, at(1 + (i % 3))));
  assert.deepEqual(shootsOf(trip).map((s) => [s.name, s.files.length]), [['Trip', 90]]);
});

test('when it was, as one says it', () => {
  const now = at(22, 10);
  assert.equal(whenOf(at(22, 1), at(22, 9), 'zh-CN', now), '今天');
  assert.equal(whenOf(at(21), at(21), 'en', now), 'Yesterday');
  assert.equal(whenOf(at(16), at(16), 'zh-CN', now), '12月16日');
  assert.match(whenOf(at(3), at(5), 'en', now), /^December 3\s?–\s?5$/);
  assert.match(whenOf(new Date(2025, 2, 2).getTime(), new Date(2025, 2, 2).getTime(), 'zh-CN', now), /^2025年3月2日$/);
});
