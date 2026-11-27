import { test } from 'node:test';
import assert from 'node:assert/strict';
import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { isProjectFolder, projectAround, projectMarks } from './project-folder.mjs';

test('a project is a folder Studio has (its id) or one holding a film; the one around a folder is the nearest above', (t) => {
  const root = mkdtempSync(join(tmpdir(), 'of-project-folder-'));
  t.after(() => rmSync(root, { recursive: true, force: true }));
  /* Studio's: an id, and no film yet */
  const made = join(root, 'boards');
  mkdirSync(join(made, '.film'), { recursive: true });
  writeFileSync(join(made, '.film', 'id'), 'abc123\n');
  mkdirSync(join(made, 'notes', 'deep'), { recursive: true });
  assert.equal(isProjectFolder(made), true);
  assert.equal(projectAround(join(made, 'notes', 'deep')), made);
  /* a film cloned or copied, which Studio has not shown yet */
  const cloned = join(root, 'cloned');
  mkdirSync(join(cloned, 'scenes'), { recursive: true });
  writeFileSync(join(cloned, 'film.html'), '<!doctype html>');
  assert.equal(projectAround(join(cloned, 'scenes')), cloned);
  /* a .film/ folder alone (a look at a page outside any project keeps its pictures there) is no project */
  const page = join(root, 'pages');
  mkdirSync(join(page, '.film', 'cache'), { recursive: true });
  assert.equal(isProjectFolder(page), false);
  assert.equal(projectAround(page), null);
  /* nor is a plain folder */
  assert.equal(projectAround(root), null);
});

test('what marks a project besides its id is what the installed plugins open: none with no plugin, a pattern never', (t) => {
  const root = mkdtempSync(join(tmpdir(), 'of-project-marks-'));
  t.after(() => rmSync(root, { recursive: true, force: true }));
  const cloned = join(root, 'cloned');
  mkdirSync(cloned, { recursive: true });
  writeFileSync(join(cloned, 'film.html'), '<!doctype html>');
  /* no plugin: only Studio's id makes a project */
  const none = join(root, 'no-plugins');
  mkdirSync(none);
  assert.deepEqual(projectMarks(none), []);
  /* a plugin that opens a file, and one whose `opens` is a pattern or leaves the folder */
  const some = join(root, 'plugins');
  for (const [id, opens] of [['boards', ['boards/main.json', 'boards/*.json']], ['odd', ['stage/**', '../out.html', '/abs.html']]]) {
    mkdirSync(join(some, id), { recursive: true });
    writeFileSync(join(some, id, 'plugin.json'), JSON.stringify({ $schema: 'https://agent-plugins.org/schemas/1.0.0/plugin.schema.json', name: id, extensions: { 'dev.openfilm': { title: { en: id }, opens } } }));
  }
  assert.deepEqual(projectMarks(some), ['boards/main.json']);
  const saved = process.env.OPENFILM_PLUGINS;
  t.after(() => { if (saved === undefined) delete process.env.OPENFILM_PLUGINS; else process.env.OPENFILM_PLUGINS = saved; });
  process.env.OPENFILM_PLUGINS = none;
  assert.equal(isProjectFolder(cloned), false, 'film.html marks nothing without a plugin that opens it');
  process.env.OPENFILM_PLUGINS = some;
  assert.equal(isProjectFolder(cloned), false);
  mkdirSync(join(cloned, 'boards'));
  writeFileSync(join(cloned, 'boards', 'main.json'), '{}');
  assert.equal(isProjectFolder(cloned), true, 'a file a plugin opens makes it one');
  /* OpenFilm's own: the edit opens film.html, the canvas its board */
  delete process.env.OPENFILM_PLUGINS;
  assert.deepEqual(projectMarks(), ['.film/canvas.json', 'film.html']);
});
