// A project's canvases are the project's, whichever of its timelines is shown (River, 2026-12-10: "the canvas should be
// the project's, not bound to a timeline"). A timeline is a part of its project (timelines/<folder>/, a project of its
// own to Studio, as the film library declares), whose page names the project's files from where it is: the boards are
// kept in the project's folder, named as it names them, and given to a timeline's page as that one names them. What a
// timeline kept as its own before is brought into the project's once (adopt.mjs).
import { test, after } from 'node:test';
import assert from 'node:assert/strict';
import { existsSync, mkdirSync, mkdtempSync, readFileSync, readdirSync, realpathSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { Readable } from 'node:stream';

const scratch = realpathSync(mkdtempSync(join(tmpdir(), 'of-project-canvas-')));
process.env.OPENFILM_HOME = join(scratch, 'home');
process.env.OPENFILM_SHARED_HOME = join(scratch, 'shared');
process.env.OPENFILM_LIBRARY = join(scratch, 'library');
process.env.OPENFILM_SKILLS = join(scratch, 'Skills');
process.env.OPENFILM_TRASH_DIR = join(scratch, 'trash');
process.env.OPENFILM_NO_UPDATE_CHECK = '1';
after(() => rmSync(scratch, { recursive: true, force: true }));

const { filesOf, intoPart, intoProject, named, stepsNamed, homeOf } = await import('../home.mjs');
const { agentCanvasRoute, canvasRoute, listBoards, readCanvas, writeCanvas } = await import('../boards.mjs');
const { takePartBoards, TAKEN_FILE } = await import('../adopt.mjs');
const { MADE_FILE, readMade } = await import('../made.mjs');

const PAGE = '<!doctype html><html><head></head><body></body></html>\n';
let made = 0;
/** A project with a second timeline (timelines/<folder>), each with its film and Studio's folder. */
function twoTimelines(folder = 'Vertical') {
  const root = join(process.env.OPENFILM_LIBRARY, `Project ${++made}`);
  const part = join(root, 'timelines', folder);
  for (const at of [root, part]) {
    mkdirSync(join(at, '.openfilm'), { recursive: true });
    writeFileSync(join(at, 'film.html'), PAGE);
  }
  mkdirSync(join(root, 'assets'), { recursive: true });
  writeFileSync(join(root, 'assets', 'a.png'), 'a');
  return { root, part };
}
const write = (/** @type {string} */ file, /** @type {unknown} */ value) => {
  mkdirSync(join(file, '..'), { recursive: true });
  writeFileSync(file, `${JSON.stringify(value, null, 1)}\n`);
};
/** a route of the boards' answered in this process, as the plugin's server code calls it */
async function call(/** @type {Function} */ route, /** @type {string} */ method, /** @type {unknown} */ body, /** @type {unknown[]} */ ...rest) {
  const req = Object.assign(Readable.from(body === undefined ? [] : [Buffer.from(JSON.stringify(body))]), { method });
  const res = { status: 0, body: '', writeHead(/** @type {number} */ s) { res.status = s; }, end(/** @type {string} */ b) { res.body = b; } };
  await route(req, res, ...rest);
  return JSON.parse(res.body);
}

test('a timeline names the project\'s files from where it is; the board keeps them as the project names them', () => {
  assert.equal(intoProject('timelines/Vertical', '../../assets/a.png'), 'assets/a.png');
  assert.equal(intoProject('timelines/Vertical', 'still.png'), 'timelines/Vertical/still.png', 'its own, from itself');
  assert.equal(intoProject('timelines/Vertical', '../../../outside.png'), null, 'out of the project');
  assert.equal(intoProject('timelines/Vertical', '/etc/hosts'), '/etc/hosts', 'left for the board\'s check to refuse');
  assert.equal(intoProject('', 'assets/a.png'), 'assets/a.png');
  assert.equal(intoPart('timelines/Vertical', 'assets/a.png'), '../../assets/a.png');
  assert.equal(intoPart('timelines/Vertical', 'timelines/Vertical/still.png'), 'still.png');
  assert.equal(intoPart('', 'assets/a.png'), 'assets/a.png');

  const board = {
    nodes: [
      { id: 'f', x: 0, y: 0, path: '../../assets/a.png' },
      { id: 'm', x: 0, y: 0, make: 'image', path: 'assets/image/b.png', versions: ['../../assets/image/a.png', 'assets/image/b.png'], opts: { mask: '../../assets/mask.png', ratio: '1:1' } },
      { id: 't', x: 0, y: 0, text: 'words', versions: ['earlier words.png'] },
      { id: 'g', x: 0, y: 0, group: 'Group', color: 'blue' },
    ],
    edges: [],
  };
  assert.deepEqual(named(board, (p) => intoProject('timelines/Vertical', p)).nodes, [
    { id: 'f', x: 0, y: 0, path: 'assets/a.png' },
    { id: 'm', x: 0, y: 0, make: 'image', path: 'timelines/Vertical/assets/image/b.png', versions: ['assets/image/a.png', 'timelines/Vertical/assets/image/b.png'], opts: { mask: 'assets/mask.png', ratio: '1:1' } },
    { id: 't', x: 0, y: 0, text: 'words', versions: ['earlier words.png'] },
    { id: 'g', x: 0, y: 0, group: 'Group', color: 'blue' },
  ], 'a note\'s earlier words are words, not files');
  assert.deepEqual(stepsNamed([{ op: 'add', kind: 'file', path: '../../assets/a.png' }, { op: 'set', id: 'm', opts: { markup: '../../assets/m.png' } }, { op: 'remove', id: 'x' }], (p) => intoProject('timelines/Vertical', p)),
    [{ op: 'add', kind: 'file', path: 'assets/a.png' }, { op: 'set', id: 'm', opts: { markup: 'assets/m.png' } }, { op: 'remove', id: 'x' }]);
});

test('a timeline\'s page reads and writes the project\'s boards, its files named from there', async () => {
  const { root, part } = twoTimelines();
  const home = homeOf(part);
  assert.deepEqual({ root: home.root, part: home.part }, { root, part: 'timelines/Vertical' });
  assert.deepEqual(homeOf(root).part, '', 'the project itself');
  await writeCanvas(root, { nodes: [{ id: 'a', x: 0, y: 0, path: 'assets/a.png' }], edges: [] });

  const read = await call(canvasRoute, 'GET', undefined, root, 'canvas', home);
  assert.deepEqual(read.nodes, [{ id: 'a', x: 0, y: 0, path: '../../assets/a.png' }], 'the project\'s board, as the timeline names its files');
  /* written from the timeline: kept in the project's folder as it names them; none in the timeline's own */
  const wrote = await call(canvasRoute, 'PUT', { nodes: [...read.nodes, { id: 'b', x: 400, y: 0, path: '../../assets/a.png' }], edges: [], base: read.rev }, root, 'canvas', home);
  assert.equal(wrote.stale, undefined);
  assert.deepEqual(wrote.nodes.map((n) => n.path), ['../../assets/a.png', '../../assets/a.png']);
  assert.deepEqual((await readCanvas(root)).nodes.map((n) => n.path), ['assets/a.png', 'assets/a.png']);
  assert.equal(existsSync(join(part, '.openfilm', 'canvas.json')), false);
  /* the project's page sees it so too; written over an old revision from the timeline, it is given back named from there */
  const fromProject = await call(canvasRoute, 'GET', undefined, root, 'canvas', homeOf(root));
  assert.deepEqual(fromProject.nodes.map((n) => n.id), ['a', 'b']);
  const stale = await call(canvasRoute, 'PUT', { nodes: [], edges: [], base: read.rev }, root, 'canvas', home);
  assert.equal(stale.stale, true);
  assert.deepEqual(stale.canvas.nodes.map((n) => n.path), ['../../assets/a.png', '../../assets/a.png']);
});

test('an agent in a timeline\'s folder works on the project\'s boards, its files named from there', async () => {
  const { root, part } = twoTimelines();
  /** @type {string[]} */
  const ready = [];
  /** @type {string[]} */
  const changed = [];
  const base = (await call(agentCanvasRoute, 'POST', { folder: part }, () => {})).rev;
  const answer = await call(agentCanvasRoute, 'POST', { folder: part, base, ops: [{ op: 'add', kind: 'file', path: '../../assets/a.png' }] },
    (/** @type {string} */ at) => { changed.push(at); }, { ready: async (/** @type {string} */ at) => { ready.push(at); } });
  assert.equal(answer.ok, true, answer.text);
  assert.deepEqual(answer.canvas.nodes.map((n) => n.path), ['../../assets/a.png']);
  assert.deepEqual((await readCanvas(root)).nodes.map((n) => n.path), ['assets/a.png']);
  assert.deepEqual(ready, [root]);
  assert.deepEqual(changed, [root], 'told as the project\'s');
  const refused = await call(agentCanvasRoute, 'POST', { folder: part, base: answer.rev, ops: [{ op: 'add', kind: 'file', path: '../../assets/none.png' }] }, () => {});
  assert.equal(refused.ok, false);
});

test('a board\'s media that a page\'s list has not (another timeline\'s own) is described for it, nothing outside the project', async () => {
  const { root, part } = twoTimelines();
  const other = join(root, 'timelines', 'Square');
  mkdirSync(join(other, 'assets'), { recursive: true });
  writeFileSync(join(other, 'assets', 'b.png'), 'bb');
  writeFileSync(join(part, 'notes.txt'), 'words');
  writeFileSync(join(root, '..', 'outside.png'), 'o');
  const fromProject = await filesOf(homeOf(root), ['timelines/Square/assets/b.png', 'timelines/Square/assets/gone.png', '.openfilm/canvas.json', 'timelines/Vertical/notes.txt', '../outside.png', 'timelines', 7]);
  assert.deepEqual(fromProject.map((f) => [f.path, f.name, f.dir, f.kind, f.size]), [['timelines/Square/assets/b.png', 'b.png', 'timelines/Square/assets', 'image', 2]], 'a picture there and the project\'s; no dot folder, no words, nothing gone or outside');
  const fromTimeline = await filesOf(homeOf(part), ['../Square/assets/b.png', '../../../outside.png']);
  assert.deepEqual(fromTimeline.map((f) => f.path), ['../Square/assets/b.png'], 'named as the timeline names it');
});

test('what a timeline kept as its own is brought into the project\'s canvases once, named after it', async () => {
  const { root, part } = twoTimelines('Vertical');
  const square = join(root, 'timelines', 'Square');
  mkdirSync(join(square, '.openfilm'), { recursive: true });
  writeFileSync(join(square, 'film.html'), PAGE);
  write(join(root, '.openfilm', 'timelines.json'), { names: { Vertical: 'Cut 02' }, order: ['', 'Vertical', 'Square'] });
  await writeCanvas(root, { nodes: [{ id: 'p', x: 0, y: 0, text: 'the project\'s' }], edges: [] });
  /* the timeline's own: a picture in its folder, a picture it made there, a note; a second board with nothing on it */
  mkdirSync(join(part, 'assets', 'image'), { recursive: true });
  writeFileSync(join(part, 'still.png'), 's');
  writeFileSync(join(part, 'assets', 'image', 'made.png'), 'm');
  const own = { nodes: [
    { id: 'n', x: 0, y: 0, text: 'mine' },
    { id: 's', x: 400, y: 0, path: 'still.png' },
    { id: 'm', x: 800, y: 0, make: 'image', prompt: 'a dawn', versions: ['assets/image/made.png'], path: 'assets/image/made.png' },
  ], edges: [{ id: 'e', from: 'n', to: 'm' }] };
  write(join(part, '.openfilm', 'canvas.json'), own);
  const ownText = readFileSync(join(part, '.openfilm', 'canvas.json'), 'utf8');
  write(join(part, '.openfilm', 'canvases', 'mpabc0000.json'), { nodes: [], edges: [], name: 'Empty' });
  write(join(part, '.openfilm', 'canvas-made.json'), { made: [{ path: 'assets/image/made.png', make: 'image', prompt: 'a dawn', at: 1000 }] });
  /* another timeline's that holds what the project's first board holds already: not brought twice */
  write(join(square, '.openfilm', 'canvas.json'), { nodes: [{ id: 'p', x: 0, y: 0, text: 'the project\'s' }], edges: [] });

  await takePartBoards(root);
  const boards = await listBoards(root);
  assert.deepEqual(boards.map((b) => b.name ?? b.id), ['main', 'Cut 02'], 'the timeline\'s, after the project\'s, by its tab\'s name');
  const brought = await readCanvas(root, boards[1].id);
  assert.deepEqual(brought.nodes.map((n) => ('text' in n ? n.text : n.path)), ['mine', 'timelines/Vertical/still.png', 'timelines/Vertical/assets/image/made.png']);
  assert.deepEqual(/** @type {any} */ (brought.nodes[2]).versions, ['timelines/Vertical/assets/image/made.png']);
  assert.deepEqual(brought.edges, [{ id: 'e', from: 'n', to: 'm' }]);
  assert.deepEqual((await readMade(root)).map((m) => m.path), ['timelines/Vertical/assets/image/made.png'], 'what it made, in the project\'s record');
  /* the timeline's own are no longer there to be read: in the trash */
  for (const file of ['canvas.json', 'canvases/mpabc0000.json', 'canvas-made.json']) assert.equal(existsSync(join(part, '.openfilm', file)), false, file);
  assert.equal(existsSync(join(square, '.openfilm', 'canvas.json')), false);
  assert.ok(readdirSync(process.env.OPENFILM_TRASH_DIR ?? '').includes('canvas.json'));
  assert.ok(existsSync(join(part, 'still.png')), 'its files stay');

  /* put back as it was (a version of the timeline restored): not brought again */
  writeFileSync(join(part, '.openfilm', 'canvas.json'), ownText);
  await takePartBoards(root);
  assert.equal((await listBoards(root)).length, 2);
  assert.equal(existsSync(join(part, '.openfilm', 'canvas.json')), false);
  assert.equal(JSON.parse(readFileSync(join(root, TAKEN_FILE), 'utf8')).taken.length, 2);
  assert.ok(existsSync(join(root, MADE_FILE)));
});

test('through Studio: every timeline of a project lists the same canvases, the project\'s, and reads them named from where it is', { timeout: 60_000 }, async (t) => {
  const { root, part } = twoTimelines('Vertical');
  writeFileSync(join(part, 'still.png'), 's');
  write(join(part, '.openfilm', 'canvas.json'), { nodes: [{ id: 's', x: 0, y: 0, path: 'still.png' }], edges: [] });
  await writeCanvas(root, { nodes: [{ id: 'a', x: 0, y: 0, path: 'assets/a.png' }], edges: [] });
  write(join(root, MADE_FILE), { made: [{ path: 'assets/a.png', make: 'image', prompt: 'a dawn', at: 1000 }] });
  const { openProject } = await import('openfilm/plugin-server');
  const { startStudio } = await import('openfilm/server');
  const project = await openProject(root);
  const timeline = await openProject(part);
  const studio = await startStudio({ port: 0, openBrowser: () => {} });
  t.after(() => studio.close());
  const get = async (/** @type {string} */ path) => {
    const answer = await fetch(`${studio.origin}/api/plugins/canvas/${path}`, { headers: { 'x-studio-key': studio.key } });
    assert.equal(answer.status, 200, path);
    return answer.json();
  };
  const fromTimeline = await get(`projects/${timeline.id}/boards`);
  const fromProject = await get(`projects/${project.id}/boards`);
  assert.deepEqual(fromTimeline, fromProject, 'the same list from either');
  assert.equal(fromTimeline.home, project.id, 'the project\'s');
  assert.deepEqual(fromTimeline.boards.map((/** @type {{ name?: string }} */ b) => b.name ?? 'main'), ['main', 'Vertical']);
  assert.deepEqual((await get(`projects/${timeline.id}/boards/main`)).nodes.map((/** @type {{ path: string }} */ n) => n.path), ['../../assets/a.png']);
  assert.deepEqual((await get(`projects/${project.id}/boards/main`)).nodes.map((/** @type {{ path: string }} */ n) => n.path), ['assets/a.png']);
  const brought = fromTimeline.boards[1].id;
  assert.deepEqual((await get(`projects/${timeline.id}/boards/${brought}`)).nodes.map((/** @type {{ path: string }} */ n) => n.path), ['still.png']);
  assert.deepEqual((await get(`projects/${project.id}/boards/${brought}`)).nodes.map((/** @type {{ path: string }} */ n) => n.path), ['timelines/Vertical/still.png']);
  assert.equal(existsSync(join(part, '.openfilm', 'canvas.json')), false);
  /* what its canvases made: the project's, named from where it is asked */
  assert.deepEqual((await get(`projects/${timeline.id}/made`)).made.map((/** @type {{ path: string }} */ m) => m.path), ['../../assets/a.png']);
  assert.deepEqual((await get(`projects/${project.id}/made`)).made.map((/** @type {{ path: string }} */ m) => m.path), ['assets/a.png']);
  const file = await fetch(`${studio.origin}/api/plugins/canvas/projects/${timeline.id}/made/file?path=${encodeURIComponent('../../assets/a.png')}`, { headers: { 'x-studio-key': studio.key } });
  assert.equal(file.status, 200);
  assert.equal(await file.text(), 'a');
  /* the timeline's own picture, on the board from the project's page, which Studio does not list there */
  const beyond = await get(`projects/${project.id}/files?path=${encodeURIComponent('timelines/Vertical/still.png')}&path=${encodeURIComponent('assets/a.png')}`);
  assert.deepEqual(beyond.files.map((/** @type {{ path: string, kind: string }} */ f) => [f.path, f.kind]), [['timelines/Vertical/still.png', 'image'], ['assets/a.png', 'image']]);
});
