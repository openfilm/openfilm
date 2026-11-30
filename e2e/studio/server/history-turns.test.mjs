// An agent's turns kept in the project's history (history-turns.mjs), as the app hands each over when it settles:
// undone whenever, any of them, taking back what the turn changed and keeping what changed since.
import { test, before } from 'node:test';
import assert from 'node:assert/strict';
import { existsSync, linkSync, mkdirSync, mkdtempSync, readFileSync, readdirSync, rmSync, statSync, symlinkSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { dirname, join } from 'node:path';
import { keepTurn, mergeFile, sweepMedia, turnHold, turnPath, turnsKept, undoTurn } from '../../../packages/openfilm/studio/server/history-turns.mjs';
import { git, log, saveVersion } from '../../../packages/openfilm/studio/server/history.mjs';

let trash;
before(() => {
  trash = mkdtempSync(join(tmpdir(), 'of-turns-trash-'));
  process.env.OPENFILM_TRASH_DIR = trash;
  /* the plugins on as OpenFilm comes (the edit, so the film library; the canvas), not as this computer's person has them */
  process.env.OPENFILM_HOME = mkdtempSync(join(tmpdir(), 'of-turns-home-'));
});

const film = (...clips) => `<!doctype html>\n<html>\n<head>\n<meta charset="utf-8">\n<meta name="viewport" content="width=1920, height=1080">\n</head>\n<body>\n<section>\n${clips.join('\n')}\n</section>\n</body>\n</html>\n`;
const clip = (id, at = 0, extra = '') => `  <iframe id="${id}" src="${id}.html" at="${at}"${extra}></iframe>`;
const FOOTAGE = Buffer.alloc(200 * 1024, 7);

function project() {
  const root = mkdtempSync(join(tmpdir(), 'of-turns-'));
  mkdirSync(join(root, '.openfilm'));
  mkdirSync(join(root, 'media'));
  writeFileSync(join(root, 'film.html'), film(clip('title')));
  writeFileSync(join(root, 'title.html'), 'line 1\nline 2\nline 3\nline 4\nline 5\nline 6\nline 7\nline 8\n');
  writeFileSync(join(root, 'media', 'shot.mp4'), FOOTAGE);
  writeFileSync(join(root, 'media', 'bed.wav'), FOOTAGE.subarray(0, 5000));
  return root;
}

/**
 * A turn as the app runs one (apps/desktop file-changes.mjs): as it begins, every text kept and every other file
 * linked in the turn's hold; `work` changes the folder; as it settles, what changed (a text by its text, another file
 * by its size and time), the texts of those written into the hold, and the turn handed over with how each was kept.
 */
async function runTurn(root, turn, work, { agent = 'claude' } = {}) {
  const hold = join(root, turnHold(turn));
  const read = () => {
    /** @type {Map<string, { text?: string, size: number, mtimeMs: number }>} */
    const out = new Map();
    const walk = (rel) => {
      for (const e of readdirSync(join(root, rel), { withFileTypes: true })) {
        const path = rel ? `${rel}/${e.name}` : e.name;
        if (e.name.startsWith('.')) continue;
        if (e.isDirectory()) { walk(path); continue; }
        const { size, mtimeMs } = statSync(join(root, path));
        out.set(path, { size, mtimeMs, ...(/\.(html|txt|json|md)$/.test(path) ? { text: readFileSync(join(root, path), 'utf8') } : {}) });
      }
    };
    walk('');
    if (existsSync(join(root, '.openfilm', 'canvas.json'))) out.set('.openfilm/canvas.json', { size: 0, mtimeMs: 0, text: readFileSync(join(root, '.openfilm', 'canvas.json'), 'utf8') });
    return out;
  };
  const seen = read();
  /* links left from before are let go first (the app drops those of turns it does not know) */
  rmSync(hold, { recursive: true, force: true });
  for (const [path, was] of seen) {
    if (was.text != null) continue;
    mkdirSync(dirname(join(hold, path)), { recursive: true });
    linkSync(join(root, path), join(hold, path));
  }
  await work();
  const now = read();
  const files = [];
  for (const path of new Set([...seen.keys(), ...now.keys()])) {
    const was = seen.get(path), is = now.get(path);
    if (was && is && (was.text != null ? was.text === is.text : was.size === is.size && was.mtimeMs === is.mtimeMs)) continue;
    if (!was) { files.push({ path, before: null }); continue; }
    if (was.text != null) {
      mkdirSync(dirname(join(hold, path)), { recursive: true });
      writeFileSync(join(hold, path), was.text);
      files.push({ path, before: { kind: 'text' } });
    } else files.push({ path, before: { kind: 'held', size: was.size, mtimeMs: was.mtimeMs } });
  }
  return keepTurn(root, turn, { agent, session: 's1', files });
}

test('a turn kept as it settles is undone after a restart: changed, removed and media put back, what it made to the trash', async () => {
  const root = project();
  const kept = await runTurn(root, 'local:t1', async () => {
    writeFileSync(join(root, 'film.html'), film(clip('title'), clip('end', 3)));
    writeFileSync(join(root, 'end.html'), 'the end');
    rmSync(join(root, 'media', 'shot.mp4'));
    rmSync(join(root, 'media', 'bed.wav'));
    writeFileSync(join(root, 'media', 'bed.wav'), 'a sound of the agent\'s');
  });
  assert.deepEqual(kept, { files: 4 });
  assert.deepEqual((await turnsKept(root)).map(({ turn, undone }) => [turn, undone]), [['local:t1', false]]);
  assert.deepEqual((await log(root)).versions, [], 'no version is made: the person\'s list is theirs');
  /* the app let go of its links: the record holds what it needs */
  rmSync(join(root, '.openfilm', 'cache', 'turn-files'), { recursive: true });
  let replaced = 0;
  const done = await undoTurn(root, 'local:t1', { replacing: (paths) => { if (paths.includes('film.html')) replaced += 1; } });
  assert.deepEqual(done, { restored: 4, missed: [], kept: [], state: [] });
  assert.equal(replaced, 1, 'Studio is told before film.html goes back');
  assert.equal(readFileSync(join(root, 'film.html'), 'utf8'), film(clip('title')));
  assert.deepEqual(readFileSync(join(root, 'media', 'shot.mp4')), FOOTAGE, 'footage from the store');
  assert.deepEqual(readFileSync(join(root, 'media', 'bed.wav')), FOOTAGE.subarray(0, 5000));
  assert.ok(!existsSync(join(root, 'end.html')) && readdirSync(trash).some((n) => n.startsWith('end')), 'what it made is in the trash');
  assert.deepEqual((await turnsKept(root)).map(({ turn, undone }) => [turn, undone]), [['local:t1', true]]);
  await assert.rejects(undoTurn(root, 'local:t1'), (e) => e.code === 'gone', 'once');
  await assert.rejects(undoTurn(root, 'local:never'), (e) => e.code === 'gone');
});

test('undoing keeps what changed since: the person\'s edits of the film and of a page stay, a clash is named', async () => {
  const root = project();
  await runTurn(root, 'local:t2', async () => {
    writeFileSync(join(root, 'film.html'), film(clip('title'), clip('end', 3)));
    writeFileSync(join(root, 'title.html'), 'line 1 by the agent\nline 2\nline 3\nline 4\nline 5\nline 6\nline 7\nline 8\n');
    writeFileSync(join(root, 'notes.md'), 'the agent\'s notes');
  });
  /* the person, in Studio, after the turn: a clip's look, the page's last line, and the notes the agent made */
  writeFileSync(join(root, 'film.html'), film(clip('title', 0, ' style="opacity: 0.5"'), clip('end', 3)));
  writeFileSync(join(root, 'title.html'), 'line 1 by the agent\nline 2\nline 3\nline 4\nline 5\nline 6\nline 7\nline 8, the person\'s\n');
  writeFileSync(join(root, 'notes.md'), 'the agent\'s notes, and the person\'s');
  const done = await undoTurn(root, 'local:t2');
  assert.deepEqual(done, { restored: 2, missed: [], kept: ['notes.md'], state: [] });
  assert.equal(readFileSync(join(root, 'film.html'), 'utf8'), film(clip('title', 0, ' style="opacity: 0.5"')), 'the turn\'s clip gone, the person\'s look kept');
  assert.equal(readFileSync(join(root, 'title.html'), 'utf8'), 'line 1\nline 2\nline 3\nline 4\nline 5\nline 6\nline 7\nline 8, the person\'s\n');
  assert.equal(readFileSync(join(root, 'notes.md'), 'utf8'), 'the agent\'s notes, and the person\'s', 'a file it made, changed since: left');
});

test('a turn picked up again keeps its files as it first found them; one back as it was is no change', async () => {
  const root = project();
  await runTurn(root, 'local:t3', async () => { writeFileSync(join(root, 'title.html'), 'first'); writeFileSync(join(root, 'a.txt'), 'a'); });
  await runTurn(root, 'local:t3', async () => { writeFileSync(join(root, 'title.html'), 'second'); writeFileSync(join(root, 'b.txt'), 'b'); rmSync(join(root, 'a.txt')); });
  const done = await undoTurn(root, 'local:t3');
  assert.deepEqual(done, { restored: 2, missed: [], kept: [], state: [] });
  assert.equal(readFileSync(join(root, 'title.html'), 'utf8'), 'line 1\nline 2\nline 3\nline 4\nline 5\nline 6\nline 7\nline 8\n', 'as the turn first found it');
  assert.ok(!existsSync(join(root, 'b.txt')) && !existsSync(join(root, 'a.txt')));
  const quiet = await runTurn(root, 'local:t4', async () => { writeFileSync(join(root, 'title.html'), 'x'); writeFileSync(join(root, 'title.html'), 'line 1\nline 2\nline 3\nline 4\nline 5\nline 6\nline 7\nline 8\n'); });
  assert.deepEqual(quiet, { files: 0 });
  assert.ok(!(await turnsKept(root)).some((t) => t.turn === 'local:t4'));
});

test('the boards are a turn\'s too; media not kept as it began is named, and a link in the way is never followed', { skip: process.platform === 'win32' }, async () => {
  const root = project();
  writeFileSync(join(root, '.openfilm', 'canvas.json'), '{"nodes":[],"edges":[]}');
  await runTurn(root, 'local:t5', async () => {
    writeFileSync(join(root, '.openfilm', 'canvas.json'), '{"nodes":[{"id":"a","x":0,"y":0,"text":"hi"}],"edges":[]}');
    writeFileSync(join(root, 'media', 'shot.mp4'), 'written in its place');
  });
  const done = await undoTurn(root, 'local:t5');
  assert.deepEqual(done, { restored: 1, missed: ['media/shot.mp4'], kept: [], state: ['.openfilm/canvas.json'] });
  assert.equal(readFileSync(join(root, '.openfilm', 'canvas.json'), 'utf8'), '{"nodes":[],"edges":[]}');
  const elsewhere = mkdtempSync(join(tmpdir(), 'of-turns-elsewhere-'));
  await runTurn(root, 'local:t6', async () => { writeFileSync(join(root, 'title.html'), 'changed'); });
  rmSync(join(root, 'title.html'));
  symlinkSync(join(elsewhere, 'x.html'), join(root, 'title.html'));
  assert.deepEqual(await undoTurn(root, 'local:t6'), { restored: 0, missed: ['title.html'], kept: [], state: [] });
  assert.ok(!existsSync(join(elsewhere, 'x.html')), 'nothing written through the link');
});

test('what a turn\'s record may name: the folder\'s files and the boards, never Studio\'s own or a way out', async () => {
  for (const ok of ['film.html', 'media/a.mp4', '.openfilm/canvas.json', '.openfilm/canvases/b2.json']) assert.ok(turnPath(ok), ok);
  for (const bad of ['', '/etc/passwd', '../x', 'a/../b', 'a//b', '.openfilm/history/HEAD', '.openfilm/cache/x', '.git/config', 'node_modules/x/y.js', 'a\\b', 'a\nb']) assert.ok(!turnPath(bad), bad);
  const root = project();
  assert.throws(() => keepTurn(root, 'bad id!', { files: [] }), /which turn/);
  assert.throws(() => keepTurn(root, 'local:t7', { files: [{ path: '../out', before: null }] }), /which files/);
});

test('merging a text back: the turn\'s lines out, the lines changed since in; a clash keeps what is there now', async () => {
  const found = 'a\nb\nc\nd\ne\nf\n';
  const left = 'a\nB\nc\nd\ne\nf\n';
  assert.deepEqual(await mergeFile('x.txt', left, left, found), { text: found, clash: false });
  assert.deepEqual(await mergeFile('x.txt', left, 'a\nB\nc\nd\ne\nF\n', found), { text: 'a\nb\nc\nd\ne\nF\n', clash: false });
  assert.deepEqual(await mergeFile('x.txt', left, 'a\nBB\nc\nd\ne\nf\n', found), { text: 'a\nBB\nc\nd\ne\nf\n', clash: true });
});

test('a board is merged back by its nodes: the turn\'s note out, one the person added or moved since in', async () => {
  const board = (...nodes) => `${JSON.stringify({ nodes, edges: [] }, null, 1)}\n`;
  const a = { id: 'a', x: 0, y: 0, text: 'the person\'s' };
  const found = board(a);
  const left = board(a, { id: 'n', x: 100, y: 0, text: 'the agent\'s' });
  const now = board({ ...a, x: 40 }, { id: 'n', x: 100, y: 0, text: 'the agent\'s' }, { id: 'p', x: 0, y: 200, text: 'added since' });
  assert.deepEqual(await mergeFile('.openfilm/canvas.json', left, now, found), { text: board({ ...a, x: 40 }, { id: 'p', x: 0, y: 200, text: 'added since' }), clash: false });
  const edited = board(a, { id: 'n', x: 100, y: 0, text: 'the agent\'s, edited by the person' });
  assert.deepEqual(await mergeFile('.openfilm/canvases/b2.json', left, edited, found), { text: edited, clash: true }, 'a note of the turn\'s the person changed since stays');
  assert.equal((await mergeFile('.openfilm/canvas.json', left, 'not a board', found))?.clash, true, 'one that does not read as a board is merged by its lines');
});

test('media only a turn let go held is swept from the store; what a version holds stays', async () => {
  const root = project();
  writeFileSync(join(root, 'film.html'), film('  <video id="shot" src="media/shot.mp4" at="0"></video>'));
  await saveVersion(root, { message: 'With the shot' });
  await runTurn(root, 'local:t9', async () => { rmSync(join(root, 'media', 'bed.wav')); });
  const store = join(root, '.openfilm', 'history', 'media');
  assert.equal(readdirSync(store).length, 2, 'the shot, by the version; the sound, by the turn');
  assert.equal(await sweepMedia(root), 0, 'both named');
  await git(root, ['update-ref', '-d', 'refs/openfilm/turns/local-t9']);
  assert.equal(await sweepMedia(root), 1);
  assert.equal(readdirSync(store).length, 1);
  await assert.rejects(undoTurn(root, 'local:t9'), (e) => e.code === 'gone');
  /* the version still comes back whole */
  rmSync(join(root, 'media', 'shot.mp4'));
  const { checkoutVersion } = await import('../../../packages/openfilm/studio/server/history.mjs');
  const [version] = (await log(root)).versions;
  await checkoutVersion(root, version.commit, { discard: true });
  assert.deepEqual(readFileSync(join(root, 'media', 'shot.mp4')), FOOTAGE);
});
