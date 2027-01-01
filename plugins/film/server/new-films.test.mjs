import assert from 'node:assert/strict';
import test from 'node:test';
import { mkdir, mkdtemp, rm, utimes, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { filmChanges, newFilms } from './new-films.mjs';

const HOUR = 3_600_000;
const film = (clip = '<img src="a.png#t=0,3" id="a">', w = 1080, h = 1920) =>
  `<!doctype html>\n<html>\n<head>\n<meta charset="utf-8">\n<meta name="viewport" content="width=${w}, height=${h}">\n</head>\n<body>\n<section>\n${clip}\n</section>\n</body>\n</html>\n`;

async function place(t) {
  const dir = await mkdtemp(join(tmpdir(), 'of-new-films-'));
  t.after(() => rm(dir, { recursive: true, force: true }));
  const now = Date.now();
  return {
    dir, now,
    async project(id, text, at) {
      const path = join(dir, id);
      await mkdir(path, { recursive: true });
      if (text != null) {
        await writeFile(join(path, 'a.png'), 'x');
        await writeFile(join(path, 'film.html'), text);
        for (const file of ['a.png', 'film.html']) await utimes(join(path, file), new Date(at), new Date(at));
      }
      return { id, name: 'Film ' + id, path, duration: 3 };
    },
  };
}

test('films changed since then, the newest first; empty, unread, untouched and missing ones left out', async (t) => {
  const { now, project } = await place(t);
  const projects = [
    await project('older', film(), now - 5 * HOUR),
    await project('newer', film(), now - HOUR),
    await project('untouched', film(), now - 50 * HOUR),
    await project('empty', film(''), now - HOUR),
    await project('halfway', film().slice(0, 90), now - HOUR),
    await project('none', null, 0),
    { ...await project('gone', film(), now - HOUR), missing: true },
  ];
  const films = await newFilms(now - 10 * HOUR, projects);
  assert.deepEqual(films.map((f) => f.id), ['newer', 'older']);
  assert.deepEqual(films[0].stage, { w: 1080, h: 1920 });
  assert.equal(films[0].name, 'Film newer');
  assert.equal(films[0].duration, 3);
  assert.ok(Math.abs(films[0].changed - (now - HOUR)) < 2);
});

test('the index keeps every project at the same time, and a batch only opens its requested films', async (t) => {
  const { now, project } = await place(t);
  const projects = await Promise.all(Array.from({ length: 43 }, (_, i) => project('p' + String(i).padStart(2, '0'), film(), now - HOUR)));
  const changes = await filmChanges(now - 2 * HOUR, [...projects].reverse());
  assert.equal(changes.length, 43);
  assert.deepEqual(changes.map(c => c.id), projects.map(p => p.id));
  assert.deepEqual(Object.keys(changes[0]), ['id', 'changed']);
  assert.equal((await newFilms(now - 2 * HOUR, projects)).length, 40);
  const tail = await newFilms(now - 2 * HOUR, projects, ['p40', 'p41', 'p42', 'missing', 'p41']);
  assert.deepEqual(tail.map(f => f.id), ['p40', 'p41', 'p42']);
});
