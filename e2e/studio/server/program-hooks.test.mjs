// A plugin someone made answers the kernel's questions by its server code's exports in the plugin host, as OpenFilm's
// own plugins' server code does (internal/plugin-spec.md §17.3, §17.6): an agent's turn undone merges its files as it says, a version's summary says its
// changes in its terms, what it made is known, and what the person did in it is told to the next agent. Not let run,
// not let write, or turned off, the kernel does as it does without it.
import { test, after } from 'node:test';
import assert from 'node:assert/strict';
import { mkdirSync, mkdtempSync, realpathSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';

const scratch = realpathSync(mkdtempSync(join(tmpdir(), 'of-program-hooks-')));
process.env.OPENFILM_HOME = join(scratch, 'home');
process.env.OPENFILM_SHARED_HOME = join(scratch, 'shared');
process.env.OPENFILM_LIBRARY = join(scratch, 'library');
process.env.OPENFILM_SKILLS = join(scratch, 'Skills');
process.env.OPENFILM_NO_UPDATE_CHECK = '1';
after(() => rmSync(scratch, { recursive: true, force: true }));

/* the person's plugin: boards it writes, and server code that answers four hooks (one merge pattern it may not write) */
const folder = join(process.env.OPENFILM_SKILLS, 'board');
mkdirSync(join(folder, 'skills', 'board'), { recursive: true });
writeFileSync(join(folder, 'plugin.json'), JSON.stringify({
  $schema: 'https://agent-plugins.org/schemas/1.0.0/plugin.schema.json', name: 'board', version: '1.0.0',
  extensions: { 'dev.openfilm': {
    title: { en: 'Board' }, summary: { en: 'Boards of cards.' },
    permissions: { files: { patterns: ['boards/*.json'] } },
    hooks: { merge: ['boards/*.json', 'film.html'], summary: ['boards/*.json'], made: ['boards/made.json'], notes: true },
  } },
}));
writeFileSync(join(folder, 'skills', 'board', 'SKILL.md'), '---\nname: board\ndescription: Boards of cards.\n---\n');
writeFileSync(join(folder, 'package.json'), JSON.stringify({ name: 'board' }));
writeFileSync(join(folder, 'server.mjs'), `export const history = {
  merge: {
    'boards/*.json': (base, ours, theirs, path) => ({ text: 'by cards: ' + path + ' ' + ours + '|' + base + '|' + theirs, clash: true }),
    /* one it may not write: never asked */
    'film.html': () => ({ text: 'never', clash: false }),
  },
  summary: async ({ after, paths }) => ({ boards: paths, cards: (await after(paths[0])).length, changed: true }),
};
export const made = () => [{ path: 'boards/hero.png', make: 'image', at: 5, model: 'seedream' }, { path: '../outside.png', make: 'image', at: 5 }, { path: 'x' }];
export const notes = { for: () => ({ line: 'The person moved two cards on the board.', id: 'n1' }), said: (id) => id === 'n1' };
`);
/* a project, and the person's leave for the plugin to run and change its files */
const film = join(process.env.OPENFILM_LIBRARY, 'Film');
mkdirSync(join(film, 'boards'), { recursive: true });
writeFileSync(join(film, 'film.html'), '<!doctype html><html><head></head><body></body></html>\n');
writeFileSync(join(film, 'boards', 'main.json'), '{"cards":[]}\n');
const { listSkills, setPluginRuns, setPluginWrites, setSkillOn } = await import('../../../packages/openfilm/src/skills.mjs');
const plugin = { uid: 'local/board', source: 'mine' };
setPluginRuns(plugin, null, true);
setPluginWrites(plugin, null, true);
const { startStudio } = await import('../../../packages/openfilm/studio/server/server.mjs');
const { mergeFile } = await import('../../../packages/openfilm/studio/server/history-turns.mjs');
const { madeByPlugins, noteFor, noteSaid } = await import('../../../packages/openfilm/studio/server/plugin-hooks.mjs');
const { holds } = await import('../../../packages/openfilm/studio/server/program-hooks.mjs');
const { saveVersion, status } = await import('../../../packages/openfilm/studio/server/history.mjs');

/* a project's list of answering plugins is kept a moment (program-hooks.mjs LISTED_MS) */
const listedAgain = () => new Promise((done) => setTimeout(done, 2_100));

test('a plugin\'s server code answers merge, summary, made and notes; not let, or off, the kernel does without it', { skip: process.platform === 'win32', timeout: 90_000 }, async (t) => {
  /* what it says it answers: a file it may not write is left out of its merge */
  const board = listSkills().find((k) => k.uid === 'local/board');
  assert.deepEqual(board?.hooks, { merge: ['boards/*.json'], summary: ['boards/*.json'], made: ['boards/made.json'], notes: true });

  const studio = await startStudio({ port: 0, openBrowser: () => {} });
  t.after(() => studio.close());

  /* nothing has asked it yet: no note from a plugin the host has not loaded */
  assert.equal(await noteFor(film, 'codex'), null);

  /* an agent's turn undone: its board merged as its code says, loaded for it */
  assert.deepEqual(await mergeFile('boards/main.json', 'B', 'O', 'T', film), { text: 'by cards: boards/main.json O|B|T', clash: true });
  /* a file it may not write is merged by its lines, as without it */
  assert.deepEqual(await mergeFile('film.html', 'a\n', 'a\n', 'b\n', film), { text: 'b\n', clash: false });
  assert.equal((await mergeFile('film.html', 'a\nb\n', 'a\nc\n', 'x\nb\n', film))?.text, 'x\nc\n');

  /* what it made: not asked of a project without the file it keeps that in (its `made`), as VS Code starts an
     extension only for a folder holding its files */
  assert.deepEqual((await madeByPlugins(film)).filter((m) => m.path.startsWith('boards/')), []);
  writeFileSync(join(film, 'boards', 'made.json'), '{}\n');
  assert.equal(holds(film, ['boards/made.json']), true);
  assert.equal(holds(film, ['boards/*.json']), true);
  assert.equal(holds(film, ['**/main.json']), true);
  assert.equal(holds(film, ['boards/*.png', 'cards/*.json', 'nothing.json']), false);
  /* there: each well-formed one inside the project */
  const made = await madeByPlugins(film);
  assert.deepEqual(made.filter((m) => m.path.startsWith('boards/') || m.path.includes('..') || m.path === 'x'), [{ path: 'boards/hero.png', make: 'image', at: 5, model: 'seedream' }]);

  /* running now: what the person did in it is told to the next agent, and said told */
  const note = await noteFor(film, 'codex');
  assert.deepEqual(note, { line: 'The person moved two cards on the board.', id: 'local/board#n1' });
  assert.equal(await noteSaid('local/board#n1'), true);
  assert.equal(await noteSaid('local/board#n1'), false, 'told once');

  /* a version's summary: its changes in its terms */
  await saveVersion(film, { message: 'first' });
  writeFileSync(join(film, 'boards', 'main.json'), '{"cards":[1,2]}\n');
  const summary = /** @type {Record<string, unknown>} */ ((await status(film)).changes?.summary);
  /* beside the film library's own (its scenes and sounds) */
  assert.deepEqual([summary.boards, summary.cards], [['boards/main.json'], 16]);

  /* no longer let change the project's files: its merge is not asked */
  setPluginWrites(plugin, null, false);
  await listedAgain();
  assert.equal((await mergeFile('boards/main.json', 'a\n', 'a\n', 'b\n', film))?.text, 'b\n');
  setPluginWrites(plugin, null, true);

  /* turned off: none of it is asked */
  setSkillOn('local/board', false);
  await listedAgain();
  assert.equal((await mergeFile('boards/main.json', 'a\n', 'a\n', 'b\n', film))?.text, 'b\n');
  assert.equal(await noteFor(film, 'codex'), null);
  assert.deepEqual((await madeByPlugins(film)).filter((m) => m.path.startsWith('boards/')), []);
});
