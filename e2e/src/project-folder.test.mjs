import { test } from 'node:test';
import assert from 'node:assert/strict';
import { existsSync, mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { isProjectFolder, outerProject, projectAround, projectMarks, projectParts, settleEarlierDir } from '../../packages/openfilm/src/project-folder.mjs';

test('a project is a folder Studio has (its id) or one holding a film; the one around a folder is the nearest above', (t) => {
  const root = mkdtempSync(join(tmpdir(), 'of-project-folder-'));
  t.after(() => rmSync(root, { recursive: true, force: true }));
  /* Studio's: an id, and no film yet */
  const made = join(root, 'boards');
  mkdirSync(join(made, '.openfilm'), { recursive: true });
  writeFileSync(join(made, '.openfilm', 'id'), 'abc123\n');
  mkdirSync(join(made, 'notes', 'deep'), { recursive: true });
  assert.equal(isProjectFolder(made), true);
  assert.equal(projectAround(join(made, 'notes', 'deep')), made);
  /* a film cloned or copied, which Studio has not shown yet */
  const cloned = join(root, 'cloned');
  mkdirSync(join(cloned, 'scenes'), { recursive: true });
  writeFileSync(join(cloned, 'film.html'), '<!doctype html>');
  assert.equal(projectAround(join(cloned, 'scenes')), cloned);
  /* a .openfilm/ folder alone (a look at a page outside any project keeps its pictures there) is no project */
  const page = join(root, 'pages');
  mkdirSync(join(page, '.openfilm', 'cache'), { recursive: true });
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
  assert.deepEqual(projectMarks(), ['.openfilm/canvas.json', 'film.html']);
});

test('a project in a folder a plugin says holds parts of the project around it is a part of that one, out to the outermost', (t) => {
  const root = mkdtempSync(join(tmpdir(), 'of-project-parts-'));
  t.after(() => rmSync(root, { recursive: true, force: true }));
  /* OpenFilm's own: the film library says a compound clip's film, a cover and a timeline are parts of the film's
     project */
  assert.deepEqual(projectParts(), ['covers', 'parts', 'timelines']);
  const film = join(root, 'film');
  const part = join(film, 'parts', 'shot');
  const inner = join(part, 'parts', 'detail');
  for (const dir of [film, part, inner, join(film, 'covers', 'square'), join(film, 'scenes', 'one')]) {
    mkdirSync(dir, { recursive: true });
    writeFileSync(join(dir, 'film.html'), '<!doctype html>');
  }
  assert.equal(outerProject(part), film);
  assert.equal(outerProject(inner), film, 'a part of a part is the outermost project\'s');
  assert.equal(outerProject(join(film, 'covers', 'square')), film);
  /* a project in another folder of it is its own, as is one whose parent holds no project */
  assert.equal(outerProject(join(film, 'scenes', 'one')), join(film, 'scenes', 'one'));
  assert.equal(outerProject(film), film);
  const loose = join(root, 'loose', 'parts', 'x');
  mkdirSync(loose, { recursive: true });
  writeFileSync(join(loose, 'film.html'), '<!doctype html>');
  assert.equal(outerProject(loose), loose);
  /* no plugin saying so: no parts */
  const none = join(root, 'no-plugins');
  mkdirSync(none);
  assert.deepEqual(projectParts(none), []);
});

test('a project of an earlier OpenFilm: its .film/ moved into .openfilm/, the earlier files kept where both have one, its history whole', (t) => {
  const root = mkdtempSync(join(tmpdir(), 'of-earlier-'));
  t.after(() => rmSync(root, { recursive: true, force: true }));
  const write = (path, text) => { mkdirSync(join(root, path, '..'), { recursive: true }); writeFileSync(join(root, path), text); };
  const read = (path) => readFileSync(join(root, path), 'utf8');
  /* alone: the folder renamed, all in it */
  const alone = join(root, 'alone');
  write('alone/.film/id', 'old-id\n');
  write('alone/.film/chat/sessions.json', '{"a":1}');
  assert.equal(isProjectFolder(alone), true, 'its id, read where it is now');
  assert.deepEqual([existsSync(join(alone, '.film')), read('alone/.openfilm/id'), read('alone/.openfilm/chat/sessions.json')], [false, 'old-id\n', '{"a":1}']);
  /* met by a newer OpenFilm first: what it wrote stays where the earlier has nothing; where both have a file, the earlier's */
  const both = join(root, 'both');
  write('both/.film/id', 'old-id\n');
  write('both/.film/chat/sessions.json', '{"kept":true}');
  write('both/.film/chat/turns/1.json', 'turn');
  write('both/.film/history/HEAD', 'ref: refs/heads/main');
  write('both/.film/history/objects/ab/old', 'old object');
  write('both/.openfilm/chat/sessions.json', '{}');
  write('both/.openfilm/chat/new.json', 'new');
  write('both/.openfilm/history/HEAD', 'ref: refs/heads/fresh');
  write('both/.openfilm/history/objects/cd/fresh', 'fresh object');
  write('both/.openfilm/media.json', '[]');
  settleEarlierDir(both);
  assert.equal(existsSync(join(both, '.film')), false);
  assert.deepEqual(['id', 'chat/sessions.json', 'chat/turns/1.json', 'chat/new.json', 'history/HEAD', 'history/objects/ab/old', 'media.json'].map((p) => read(`both/.openfilm/${p}`)),
    ['old-id\n', '{"kept":true}', 'turn', 'new', 'ref: refs/heads/main', 'old object', '[]']);
  /* a history is the earlier's whole, never two mixed */
  assert.equal(existsSync(join(both, '.openfilm/history/objects/cd/fresh')), false);
  /* a folder with neither, a file (a project looked for around it), and one met again, are left as they are */
  settleEarlierDir(join(root, 'none'));
  write('a-file.svg', '<svg/>');
  settleEarlierDir(join(root, 'a-file.svg'));
  settleEarlierDir(both);
  assert.equal(existsSync(join(root, 'none')), false);
});
