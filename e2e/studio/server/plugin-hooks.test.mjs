// The kernel's history knows no plugin: versions, their summaries, a lost file and three-way merges come from the
// plugins on (plugin-hooks.mjs). With every plugin off the folder is still kept and a turn still undone, file by file
// and line by line; the film library on, the film is kept whole and merged by its clips.
import { test, before } from 'node:test';
import assert from 'node:assert/strict';
import { mkdirSync, mkdtempSync, readFileSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { PLUGINS, setPluginOn } from '../../../packages/openfilm/src/plugins.mjs';
import { historyHooks } from '../../../packages/openfilm/studio/server/plugin-hooks.mjs';
import { saveVersion, status, versionFiles } from '../../../packages/openfilm/studio/server/history.mjs';
import { mergeFile } from '../../../packages/openfilm/studio/server/history-turns.mjs';

before(() => {
  process.env.OPENFILM_HOME = mkdtempSync(join(tmpdir(), 'of-hooks-home-'));
  process.env.OPENFILM_TRASH_DIR = mkdtempSync(join(tmpdir(), 'of-hooks-trash-'));
  /* Studio, for the canvas's code in the plugin host: nothing of this computer's person */
  process.env.OPENFILM_SHARED_HOME = mkdtempSync(join(tmpdir(), 'of-hooks-shared-'));
  process.env.OPENFILM_LIBRARY = mkdtempSync(join(tmpdir(), 'of-hooks-library-'));
  process.env.OPENFILM_SKILLS = mkdtempSync(join(tmpdir(), 'of-hooks-skills-'));
  process.env.OPENFILM_NO_UPDATE_CHECK = '1';
});

const film = (...clips) => `<!doctype html>\n<html>\n<head>\n<meta charset="utf-8">\n</head>\n<body>\n<section>\n${clips.join('\n')}\n</section>\n</body>\n</html>\n`;
const clip = (id, extra = '') => `  <iframe id="${id}" src="${id}.html" at="0"${extra}></iframe>`;

function project() {
  const root = mkdtempSync(join(tmpdir(), 'of-hooks-'));
  mkdirSync(join(root, '.openfilm'));
  mkdirSync(join(root, 'assets'));
  writeFileSync(join(root, 'film.html'), film(clip('title'), '  <video src="assets/shot.mp4" at="2"></video>'));
  writeFileSync(join(root, 'title.html'), 'title');
  writeFileSync(join(root, 'notes.md'), 'notes');
  writeFileSync(join(root, 'assets', 'shot.mp4'), Buffer.alloc(4000, 3));
  return root;
}

test('as OpenFilm comes, the film library and the canvas bring their history; the film is kept whole and merged by its clips', async (t) => {
  /* the film library's in Studio's process; the canvas's from the plugin host, for a project, while Studio runs it */
  assert.deepEqual((await historyHooks()).map((h) => h.id), ['film']);
  const root = project();
  assert.ok((await versionFiles(root)).has('assets/shot.mp4'), 'the footage the film uses');
  assert.deepEqual(Object.keys((await status(root)).changes.summary).sort(), ['other', 'scenes', 'sounds', 'stage'], 'told as the film');
  const base = film(clip('title'), clip('end'));
  const merged = await mergeFile('film.html', base, film(clip('title', ' style="opacity: 0.5"'), clip('end')), film(clip('title')));
  assert.deepEqual(merged, { text: film(clip('title', ' style="opacity: 0.5"')), clash: false });

  const { startStudio } = await import('../../../packages/openfilm/studio/server/server.mjs');
  const studio = await startStudio({ port: 0, openBrowser: () => {} });
  t.after(() => studio.close());
  assert.deepEqual((await historyHooks(undefined, root)).map((h) => h.id), ['film', 'openfilm/canvas']);
  /* a board on one line, two of its notes changed apart: by lines a clash, by its notes none */
  const board = (...xs) => JSON.stringify({ nodes: xs.map((x, i) => ({ id: `n${i}`, x, y: 0, text: `note ${i}` })), edges: [] });
  const boardMerged = await mergeFile('.openfilm/canvas.json', board(0, 0), board(5, 0), board(0, 9), root);
  assert.equal(boardMerged?.clash, false);
  assert.deepEqual(JSON.parse(boardMerged?.text ?? '{}').nodes.map((n) => n.x), [5, 9]);
});

test('every plugin off: the kernel keeps the folder and undoes by lines, knowing no film', async () => {
  for (const p of PLUGINS) if (!p.library && !p.chat && !p.soon) setPluginOn(p.id, false);
  try {
    assert.deepEqual(await historyHooks(), [], 'no plugin on, no library needed');
    const root = project();
    const kept = await versionFiles(root);
    assert.deepEqual([...kept.keys()].sort(), ['film.html', 'notes.md', 'title.html'], 'its files but media: no plugin says the film uses the footage');
    const now = await status(root);
    assert.deepEqual(now.changes.summary, {}, 'nothing to tell in a plugin\'s terms');
    assert.ok(await saveVersion(root, { kind: 'auto' }), 'any change is worth a version on its own');
    writeFileSync(join(root, 'notes.md'), 'more notes');
    assert.ok(await saveVersion(root, { kind: 'auto' }), 'notes too: no plugin says they are not');
    /* film.html is a text like any: merged by its lines */
    const base = 'a\nb\nc\nd\ne\nf\n';
    assert.deepEqual(await mergeFile('film.html', base, 'a\nb\nc\nd\ne\nF\n', 'A\nb\nc\nd\ne\nf\n'), { text: 'A\nb\nc\nd\ne\nF\n', clash: false });
    assert.equal(readFileSync(join(root, 'notes.md'), 'utf8'), 'more notes');
  } finally {
    for (const p of PLUGINS) if (!p.library && !p.chat && !p.soon) setPluginOn(p.id, p.on);
  }
});
