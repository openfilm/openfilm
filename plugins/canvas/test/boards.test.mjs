import { test } from 'node:test';
import assert from 'node:assert/strict';
import { mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import fsPromises from 'node:fs/promises';
import { syncBuiltinESMExports } from 'node:module';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { Readable } from 'node:stream';
import { BOARDS_DIR, CANVAS_FILE, CanvasOpError, agentCanvasRoute, applyCanvasOps, canvasRoute, parseCanvas, readCanvas, readCanvasRev, writeCanvas } from '../boards.mjs';
import { mergeBoard } from '../board-merge.mjs';

test('a canvas keeps notes and project files as nodes, and edges between nodes it has', () => {
  assert.deepEqual(parseCanvas({
    nodes: [
      { id: 'a', x: 10.4, y: -20.6, w: 300, text: 'Opening: the city wakes' },
      { id: 'b', x: 400, y: 0, w: 5, path: 'assets/dawn.mp4' },
      { id: 'a', x: 0, y: 0, text: 'same id again' },
      { id: 'c', x: 0, y: 0, path: '../outside.png' },
      { id: 'd', x: 0, y: 0, path: '.openfilm/canvas.json' },
      { id: 'e', x: Infinity, y: 0, text: 'nowhere' },
      { id: 'f', x: 0, y: 0 },
      null,
    ],
    edges: [
      { id: 'e1', from: 'a', to: 'b' },
      { id: 'e2', from: 'a', to: 'b' },
      { id: 'e3', from: 'b', to: 'b' },
      { id: 'e4', from: 'a', to: 'c' },
    ],
  }), {
    nodes: [
      { id: 'a', x: 10, y: -21, w: 300, text: 'Opening: the city wakes' },
      { id: 'b', x: 400, y: 0, w: 40, path: 'assets/dawn.mp4' },
    ],
    edges: [{ id: 'e1', from: 'a', to: 'b' }],
  });
  assert.deepEqual(parseCanvas([]), { nodes: [], edges: [] });
});

test('a note keeps its color, and none for gray or one it does not know', () => {
  assert.deepEqual(parseCanvas({
    nodes: [
      { id: 'a', x: 0, y: 0, text: 'tinted', color: 'blue' },
      { id: 'b', x: 0, y: 0, text: 'plain', color: 'gray' },
      { id: 'c', x: 0, y: 0, text: 'odd', color: 'teal' },
    ],
    edges: [],
  }).nodes, [
    { id: 'a', x: 0, y: 0, text: 'tinted', color: 'blue' },
    { id: 'b', x: 0, y: 0, text: 'plain' },
    { id: 'c', x: 0, y: 0, text: 'odd' },
  ]);
});

test('a group has a name and a color of the board\'s; a node is in a group only when that group is there', () => {
  assert.deepEqual(parseCanvas({
    nodes: [
      { id: 'g', x: 0, y: 0, w: 600, h: 400, group: ' Opening ', color: 'blue' },
      { id: 'h', x: 0, y: 500, group: 'Ending', color: 'mauve', parent: 'g' },
      { id: 'a', x: 20, y: 40, text: 'in it', parent: 'g' },
      { id: 'b', x: 20, y: 40, path: 'assets/a.mp4', parent: 'gone' },
      { id: 'c', x: 20, y: 40, text: 'in a note', parent: 'a' },
    ],
    edges: [],
  }).nodes, [
    { id: 'g', x: 0, y: 0, w: 600, h: 400, group: 'Opening', color: 'blue' },
    { id: 'h', x: 0, y: 500, group: 'Ending', color: 'gray' },
    { id: 'a', x: 20, y: 40, parent: 'g', text: 'in it' },
    { id: 'b', x: 20, y: 40, path: 'assets/a.mp4' },
    { id: 'c', x: 20, y: 40, text: 'in a note' },
  ]);
});

test('a project keeps its canvas in .openfilm/canvas.json, outside film.html', async () => {
  const root = mkdtempSync(join(tmpdir(), 'of-canvas-'));
  try {
    assert.deepEqual(await readCanvas(root), { nodes: [], edges: [] }, 'none yet');
    const kept = await writeCanvas(root, { nodes: [{ id: 'n', x: 1, y: 2, text: 'hi' }], edges: [] });
    assert.deepEqual(kept, { nodes: [{ id: 'n', x: 1, y: 2, text: 'hi' }], edges: [] });
    assert.deepEqual(JSON.parse(readFileSync(join(root, CANVAS_FILE), 'utf8')), kept);
    assert.deepEqual(await readCanvas(root), kept);
    await assert.rejects(writeCanvas(root, 'nope'), /canvas: \{ nodes/);
    /* a file written wrong reads as an empty board */
    mkdirSync(join(root, '.openfilm'), { recursive: true });
    writeFileSync(join(root, CANVAS_FILE), '{ not json');
    assert.deepEqual(await readCanvas(root), { nodes: [], edges: [] });
  } finally {
    rmSync(root, { recursive: true, force: true });
  }
});

test('long words are kept whole: a note, what it said before, a making node; a board too big is refused, not cut', async () => {
  const root = mkdtempSync(join(tmpdir(), 'of-canvas-long-'));
  const put = async (body) => {
    const req = Object.assign(Readable.from([Buffer.from(JSON.stringify(body))]), { method: 'PUT' });
    await canvasRoute(/** @type {any} */ (req), /** @type {any} */ ({ writeHead() {}, end() {} }), root, 'canvas');
  };
  try {
    const long = 'a line of the script. '.repeat(10_000);
    const nodes = [{ id: 'n', x: 0, y: 0, text: long, versions: [`${long}before`] }, { id: 'v', x: 0, y: 0, make: 'video', prompt: long }];
    await put({ nodes, edges: [] });
    const kept = (await readCanvas(root)).nodes;
    assert.deepEqual([kept[0].text.length, kept[0].versions[0].length, kept[1].prompt.length], [long.length, long.length + 6, long.length]);
    /* more than 4 MB in all */
    const many = Array.from({ length: 30 }, (_, i) => ({ id: `n${i}`, x: 0, y: 0, text: long }));
    await put({ nodes: many, edges: [] });
    assert.equal((await readCanvas(root)).nodes.reduce((all, n) => all + n.text.length, 0), 30 * long.length);
    await assert.rejects(put({ nodes: [{ id: 'n', x: 0, y: 0, text: 'x'.repeat(33 << 20) }], edges: [] }), { status: 413 });
    assert.equal((await readCanvas(root)).nodes.length, 30, 'the board as it was');
    const { canvas } = await applyCanvasOps({ nodes: [], edges: [] }, [{ op: 'add', kind: 'note', text: long }], {});
    assert.equal(canvas.nodes[0].text.length, long.length, "an agent's too");
  } finally { rmSync(root, { recursive: true, force: true }); }
});

test('a making node keeps what it made in the project, the one shown among them; an edge its place', async () => {
  const kept = parseCanvas({
    nodes: [
      { id: 'm', x: 0, y: 0, make: 'video', prompt: 'dawn', model: 'seedance', opts: { sec: 6, frames: true },
        versions: ['assets/video/a.mp4', '../out.mp4', 'assets/video/b.mp4'], path: 'assets/video/a.mp4', by: { agent: 'codex' } },
      { id: 'n', x: 0, y: 0, text: 'cold' },
      { id: 'q', x: 0, y: 0, make: 'hologram', path: 'assets/a.png' },
    ],
    edges: [{ id: 'e', from: 'n', to: 'm', order: 2 }, { id: 'f', from: 'q', to: 'm', order: -1 }],
  });
  assert.deepEqual(kept.nodes[0], { id: 'm', x: 0, y: 0, make: 'video', prompt: 'dawn', model: 'seedance', opts: { sec: 6, frames: true },
    versions: ['assets/video/a.mp4', 'assets/video/b.mp4'], path: 'assets/video/a.mp4', by: { agent: 'codex' } });
  assert.deepEqual(kept.nodes[2], { id: 'q', x: 0, y: 0, path: 'assets/a.png' }, 'not a kind it can make: a file');
  assert.deepEqual(kept.edges, [{ id: 'e', from: 'n', to: 'm', order: 2 }, { id: 'f', from: 'q', to: 'm' }]);
  /* an agent's unknown opts field is an error, not quietly left out */
  await assert.rejects(applyCanvasOps({ nodes: [{ id: 'v', x: 0, y: 0, make: 'video' }], edges: [] },
    [{ op: 'set', id: 'v', opts: { sec: 6, x: 1 } }], { exists: async () => false }), /opts has no x;.*ratio, sec/);
});

test("an agent's steps: added where they go, wired in order, kept as its", async () => {
  const exists = async (/** @type {string} */ path) => ['assets/a.png', 'assets/image/b.png'].includes(path);
  const { canvas, added } = await applyCanvasOps({ nodes: [{ id: 'n0', x: 0, y: 0, w: 240, h: 140, text: 'there' }], edges: [] }, [
    { op: 'add', kind: 'note', id: 'mood', text: 'cold blue dawn' },
    { op: 'add', kind: 'file', id: 'ref', path: 'assets/a.png', x: 400, y: 220 },
    { op: 'add', kind: 'video', id: 'shot', prompt: 'a slow push in', inputs: ['ref', 'mood'], opts: { sec: 6 } },
    { op: 'version', id: 'shot', path: 'assets/image/b.png' },
    { op: 'add', kind: 'group', id: 'g', name: 'Opening', color: 'blue', around: ['mood', 'ref'] },
    { op: 'set', id: 'mood', text: 'warm dusk' },
  ], { by: { agent: 'codex', session: 's1' }, exists });
  assert.deepEqual(added, ['mood', 'ref', 'shot', 'g']);
  const by = (/** @type {string} */ id) => /** @type {any} */ (canvas.nodes.find((n) => n.id === id));
  assert.deepEqual({ x: by('mood').x + by('g').x, y: by('mood').y + by('g').y }, { x: 0, y: 220 }, 'below what was there, where it stays in its group');
  assert.equal(by('mood').text, 'warm dusk');
  assert.equal(by('mood').parent, 'g');
  assert.deepEqual(by('mood').by, { agent: 'codex', session: 's1' });
  assert.equal(by('n0').by, undefined, 'what was there is as it was');
  assert.equal(by('shot').x, 400 + 622 + 80, 'right of its inputs: a picture is 622 wide (350 high, 16:9) until resized');
  assert.deepEqual(by('shot').versions, ['assets/image/b.png']);
  assert.deepEqual(canvas.edges.map((e) => [e.from, e.to, e.order]), [['ref', 'shot', 0], ['mood', 'shot', 1]]);
});

test("an agent's steps are all taken or none, and a wrong one says which and why", async () => {
  const exists = async () => false;
  const board = { nodes: [{ id: 'a', x: 0, y: 0, text: '' }], edges: [] };
  const wrong = async (/** @type {unknown[]} */ ops, /** @type {RegExp} */ said) =>
    assert.rejects(applyCanvasOps(board, ops, { exists }), (e) => e instanceof CanvasOpError && said.test(e.message));
  await wrong([{ op: 'add', kind: 'note', id: 'b' }, { op: 'wire', from: 'b', to: 'zzz' }], /step 2: there is no node "zzz"/);
  await wrong([{ op: 'add', kind: 'file', path: 'assets/none.png' }], /step 1: assets\/none.png is not in the project/);
  await wrong([{ op: 'add', kind: 'hologram' }], /kind is one of/);
  await wrong([{ op: 'set', id: 'a', prompt: 'x' }], /a note node has no prompt/);
  await wrong([{ op: 'version', id: 'a', path: 'assets/x.png' }], /does not make anything/);
  await wrong([{ op: 'add', kind: 'note', id: 'a' }], /there is a node a on the board already/);
  assert.deepEqual(board, { nodes: [{ id: 'a', x: 0, y: 0, text: '' }], edges: [] }, 'nothing was changed');
});

test('a cut keeps only that it is one, with its place', () => {
  assert.deepEqual(parseCanvas({ nodes: [{ id: 'c', x: 1, y: 2, w: 320, cut: true, text: 'ignored' }], edges: [] }).nodes, [{ id: 'c', x: 1, y: 2, w: 320, cut: true }]);
});

test('a project has as many canvases as are made: named, copied, renamed, the first one stays first, deleted into the trash', async () => {
  const root = mkdtempSync(join(tmpdir(), 'of-boards-'));
  const trash = mkdtempSync(join(tmpdir(), 'of-trash-'));
  const before = process.env.OPENFILM_TRASH_DIR;
  process.env.OPENFILM_TRASH_DIR = trash;
  const call = async (method, rest, body) => {
    const req = Object.assign(Readable.from(body === undefined ? [] : [Buffer.from(JSON.stringify(body))]), { method });
    const res = { status: 0, body: '', writeHead(s) { res.status = s; }, end(b) { res.body = b; } };
    const was = await canvasRoute(/** @type {any} */ (req), /** @type {any} */ (res), root, rest);
    return was ? JSON.parse(res.body) : null;
  };
  try {
    writeFileSync(join(root, 'film.html'), '<!doctype html>');
    await writeCanvas(root, { nodes: [{ id: 'n', x: 0, y: 0, text: 'first' }], edges: [] });
    assert.deepEqual(await call('GET', 'canvases'), { boards: [{ id: 'main', nodes: 1 }] });
    const copy = await call('POST', 'canvases', { name: 'Shots', from: 'main' });
    assert.equal(copy.name, 'Shots');
    const empty = await call('POST', 'canvases', {});
    assert.deepEqual((await call('GET', 'canvases')).boards, [{ id: 'main', nodes: 1 }, { id: copy.id, name: 'Shots', nodes: 1 }, { id: empty.id, nodes: 0 }]);
    /* written without a name, a board keeps its name */
    await call('PUT', `canvas/${copy.id}`, { nodes: [], edges: [] });
    const { rev, ...read } = await call('GET', `canvas/${copy.id}`);
    assert.deepEqual(read, { nodes: [], edges: [], name: 'Shots' });
    assert.match(rev, /^[0-9a-f]{16}$/);
    assert.deepEqual(await call('PATCH', `canvases/${copy.id}`, { name: 'Storyboard' }), { id: copy.id, name: 'Storyboard' });
    await assert.rejects(call('GET', 'canvas/nope'), (e) => e.status === 404);
    /* an agent's steps go to the board shown */
    let changed = '';
    const base = (await readCanvasRev(root, copy.id)).rev;
    const ask = Object.assign(Readable.from([Buffer.from(JSON.stringify({ folder: root, base, ops: [{ op: 'add', kind: 'note', text: 'from the agent' }] }))]), { method: 'POST' });
    const res = { body: '', writeHead() {}, end(b) { res.body = b; } };
    await agentCanvasRoute(/** @type {any} */ (ask), /** @type {any} */ (res), (r) => { changed = r; });
    assert.equal(changed, root);
    assert.deepEqual((await readCanvas(root, copy.id)).nodes.map((n) => n.text), ['from the agent']);
    assert.equal((await readCanvas(root)).nodes.length, 1);
    /* the first deleted: the next is made the first; the last one stays */
    const after = await call('DELETE', 'canvases/main');
    assert.deepEqual(after.boards, [{ id: 'main', name: 'Storyboard', nodes: 1 }, { id: empty.id, nodes: 0 }]);
    assert.equal(readFileSync(join(trash, 'canvas.json'), 'utf8').includes('first'), true);
    await call('DELETE', `canvases/${empty.id}`);
    await assert.rejects(call('DELETE', 'canvases/main'), (e) => e.status === 409);
  } finally {
    if (before === undefined) delete process.env.OPENFILM_TRASH_DIR; else process.env.OPENFILM_TRASH_DIR = before;
    rmSync(root, { recursive: true, force: true });
    rmSync(trash, { recursive: true, force: true });
  }
});

test('a picture node keeps its GIF, its SVG and what of its picture it redraws', async () => {
  const [n] = parseCanvas({ nodes: [{ id: 'p', x: 0, y: 0, make: 'image', opts: { format: 'gif', gifFrames: 6, frameMs: 120, mask: 'assets/mask.png', markup: 'assets/markup.png' } }], edges: [] }).nodes;
  assert.deepEqual(/** @type {any} */ (n).opts, { format: 'gif', gifFrames: 6, frameMs: 120, mask: 'assets/mask.png', markup: 'assets/markup.png' });
  /* what an agent writes out of range is refused, not silently left out */
  for (const opts of [{ format: 'jpg' }, { gifFrames: 40 }, { frameMs: 5 }, { markup: '../out.png' }]) {
    await assert.rejects(applyCanvasOps({ nodes: [{ id: 'q', x: 0, y: 0, make: 'image' }], edges: [] },
      [{ op: 'set', id: 'q', opts }], { exists: async () => false }), /bad value for opts\..*opts fields are ratio, sec/);
  }
});

test("an agent's nodes laid on each other are moved apart, and a group grows round what is in it", async () => {
  const exists = async () => true;
  const { canvas } = await applyCanvasOps({ nodes: [], edges: [] }, [
    { op: 'add', kind: 'group', id: 'g', name: 'Shots', x: 0, y: 0, w: 400, h: 300 },
    { op: 'add', kind: 'note', id: 'n', text: 'brief', group: 'g', x: 32, y: 52 },
    { op: 'add', kind: 'image', id: 'a', prompt: 'one', group: 'g', x: 600, y: 52 },
    { op: 'add', kind: 'image', id: 'b', prompt: 'two', group: 'g', x: 700, y: 52 },
  ], { by: { agent: 'claude' }, exists });
  const at = (id) => /** @type {any} */ (canvas.nodes.find((n) => n.id === id));
  assert.ok(at('b').x >= at('a').x + 622, 'the second picture is clear of the first (622 wide)');
  const g = at('g');
  for (const id of ['n', 'a', 'b']) assert.ok(at(id).x + (at(id).w ?? 622) <= g.w && at(id).y + (at(id).h ?? 350) <= g.h, `${id} is inside its group`);
});

test('two writers at once: the board is read and written one at a time, a write over an old revision is refused with the board as it is, and each conversation keeps its board', async () => {
  const root = mkdtempSync(join(tmpdir(), 'of-boards-at-once-'));
  const call = async (method, rest, body) => {
    const req = Object.assign(Readable.from(body === undefined ? [] : [Buffer.from(JSON.stringify(body))]), { method });
    const res = { status: 0, body: '', writeHead(s) { res.status = s; }, end(b) { res.body = b; } };
    const was = await canvasRoute(/** @type {any} */ (req), /** @type {any} */ (res), root, rest);
    return was ? JSON.parse(res.body) : null;
  };
  /** @type {string[]} */
  const told = [];
  const agent = async (body, tries = 0) => {
    const send = body.ops !== undefined && body.base === undefined ? { ...body, base: (await agent({ ...body, ops: undefined })).rev } : body;
    const ask = Object.assign(Readable.from([Buffer.from(JSON.stringify({ folder: root, ...send }))]), { method: 'POST' });
    const res = { body: '', writeHead() {}, end(b) { res.body = b; } };
    await agentCanvasRoute(/** @type {any} */ (ask), /** @type {any} */ (res), (_r, board) => { told.push(board); });
    const answer = JSON.parse(res.body);
    /* concurrent agents that read the same rev conflict with each other; an agent reads the new board and tries again */
    if (answer.stale && tries < 10) return agent({ ...body, base: undefined }, tries + 1);
    return answer;
  };
  try {
    writeFileSync(join(root, 'film.html'), '<!doctype html>');
    await writeCanvas(root, { nodes: [{ id: 'n', x: 0, y: 0, text: 'first' }], edges: [] });
    const read = await call('GET', 'canvas');
    /* the person's board, written over the revision read: kept, with the next revision */
    const moved = await call('PUT', 'canvas', { nodes: [{ id: 'n', x: 40, y: 0, text: 'first' }], edges: [], base: read.rev });
    assert.equal(moved.stale, undefined);
    assert.notEqual(moved.rev, read.rev);
    /* an agent's step lands; the person's next write, over the revision before it, is refused with the board as it is */
    assert.equal((await agent({ ops: [{ op: 'add', kind: 'note', id: 'a1', text: 'from the agent' }] })).ok, true);
    const late = await call('PUT', 'canvas', { nodes: [{ id: 'n', x: 80, y: 0, text: 'first' }], edges: [], base: moved.rev });
    assert.equal(late.stale, true);
    assert.deepEqual(late.canvas.nodes.map((n) => n.id), ['n', 'a1']);
    assert.equal((await readCanvas(root)).nodes.find((n) => n.id === 'n').x, 40, 'nothing written');
    /* merged as the page merges it (lib/canvas mergeCanvasDocs, as board-merge.mjs): both are there */
    const merged = JSON.parse(mergeBoard(JSON.stringify({ nodes: [{ id: 'n', x: 40, y: 0, text: 'first' }], edges: [] }),
      JSON.stringify({ nodes: [{ id: 'n', x: 80, y: 0, text: 'first' }], edges: [] }), JSON.stringify(late.canvas)).text);
    const again = await call('PUT', 'canvas', { ...merged, base: late.rev });
    assert.equal(again.stale, undefined);
    assert.deepEqual((await readCanvas(root)).nodes.map((n) => [n.id, n.x]), [['n', 80], ['a1', (await readCanvas(root)).nodes[1].x]]);
    /* two agents' steps sent at once: each read and written in turn, so neither is lost */
    const at = await Promise.all(Array.from({ length: 8 }, (_, i) => agent({ by: { agent: 'codex', session: `c${i % 2}` }, ops: [{ op: 'add', kind: 'note', id: `p${i}`, text: `at once ${i}` }] })));
    assert.ok(at.every((a) => a.ok));
    assert.deepEqual((await readCanvas(root)).nodes.map((n) => n.id).filter((id) => id.startsWith('p')).sort(), ['p0', 'p1', 'p2', 'p3', 'p4', 'p5', 'p6', 'p7']);
    /* a conversation keeps the board it first worked on, though the person then shows another */
    const other = await call('POST', 'canvases', { name: 'Shots' });
    assert.equal((await agent({ by: { agent: 'codex', session: 'c0' }, ops: [{ op: 'add', kind: 'note', id: 'c0a', text: 'mine' }] })).board.id, 'main');
    await call('GET', `canvas/${other.id}`);
    const kept = await agent({ by: { agent: 'codex', session: 'c0' }, ops: [{ op: 'add', kind: 'note', id: 'c0b', text: 'still mine' }] });
    assert.equal(kept.board.id, 'main');
    assert.equal(told.at(-1), 'main');
    /* a new conversation takes the one in front, and keeps it */
    const fresh = await agent({ by: { agent: 'claude', session: 'c9' }, ops: [{ op: 'add', kind: 'note', id: 'c9a', text: 'shots' }] });
    assert.equal(fresh.board.id, other.id);
    await call('GET', 'canvas');
    assert.equal((await agent({ by: { agent: 'claude', session: 'c9' } })).board.id, other.id);
    /* one named, by its name: that one, kept from then on; one not there says which there are */
    assert.equal((await agent({ by: { agent: 'codex', session: 'c0' }, board: 'shots', ops: [{ op: 'add', kind: 'note', id: 'c0c', text: 'there' }] })).board.id, other.id);
    assert.equal((await agent({ by: { agent: 'codex', session: 'c0' } })).board.id, other.id);
    const wrong = await agent({ by: { agent: 'codex', session: 'c0' }, board: 'nope' });
    assert.equal(wrong.ok, false);
    assert.match(wrong.text, /no canvas "nope".*main/);
    /* the board a conversation is on deleted: it goes to the one in front */
    await call('DELETE', `canvases/${other.id}`);
    assert.equal((await agent({ by: { agent: 'codex', session: 'c0' } })).board.id, 'main');
  } finally {
    rmSync(root, { recursive: true, force: true });
  }
});

const OPT_FIELDS = ['ratio', 'sec', 'frames', 'quality', 'mode', 'size', 'transparent', 'format', 'gifFrames', 'frameMs', 'mask', 'markup', 'count', 'voice', 'style', 'effect', 'camera'];

test("an agent's set on a making node changes only the opts fields it names, like the panel does", async () => {
  const opts = { ratio: '16:9', sec: 5, mode: 'text', size: '720p', quality: 'high', style: 'noir', camera: 'pan' };
  const board = { nodes: [{ id: 'm', x: 10, y: 20, make: 'video', prompt: 'dawn', opts }], edges: [] };
  const { canvas } = await applyCanvasOps(board, [{ op: 'set', id: 'm', opts: { sec: 8 } }], { exists: async () => false });
  assert.deepEqual(/** @type {any} */ (canvas.nodes[0]).opts, { ...opts, sec: 8 });
  assert.deepEqual(opts, { ratio: '16:9', sec: 5, mode: 'text', size: '720p', quality: 'high', style: 'noir', camera: 'pan' }, 'the board it was given is not mutated');
  /* through the agent route, as an agent's call reaches it */
  const root = mkdtempSync(join(tmpdir(), 'of-opts-merge-'));
  try {
    writeFileSync(join(root, 'film.html'), '<!doctype html>');
    await writeCanvas(root, board);
    const ask = Object.assign(Readable.from([Buffer.from(JSON.stringify({ folder: root, base: (await readCanvasRev(root)).rev, ops: [{ op: 'set', id: 'm', opts: { ratio: '9:16' } }] }))]), { method: 'POST' });
    const res = { body: '', writeHead() {}, end(b) { res.body = b; } };
    await agentCanvasRoute(/** @type {any} */ (ask), /** @type {any} */ (res), () => {});
    const answer = JSON.parse(res.body);
    assert.equal(answer.ok, true);
    assert.deepEqual(answer.canvas.nodes[0].opts, { ...opts, ratio: '9:16' });
    assert.deepEqual((await readCanvas(root)).nodes[0].opts, { ...opts, ratio: '9:16' });
  } finally { rmSync(root, { recursive: true, force: true }); }
});

test("an agent's set refuses unknown or invalid opts fields and says which fields are legal", async () => {
  const before = { nodes: [{ id: 'm', x: 0, y: 0, make: 'video', prompt: 'keep me', opts: { sec: 5, ratio: '16:9' } }], edges: [] };
  const bad = [
    [{ duration: 10 }, /opts has no duration/],
    [{ resolution: '1080p', sec: 6 }, /opts has no resolution/],
    [{ sec: 0 }, /bad value for opts\.sec/],
    [{ sec: 601 }, /bad value for opts\.sec/],
    [{ mode: 'magic' }, /bad value for opts\.mode/],
    [{ format: 'jpg' }, /bad value for opts\.format/],
    [{ count: 3 }, /bad value for opts\.count/],
    [{ frames: 0 }, /bad value for opts\.frames/],
    [{ transparent: 'false' }, /bad value for opts\.transparent/],
    [{ mask: '../outside.png' }, /bad value for opts\.mask/],
    [null, /opts is an object/],
    ['8', /opts is an object/],
  ];
  const hasAllFields = (/** @type {string} */ msg) => OPT_FIELDS.every((f) => msg.includes(f));
  for (const [opts, said] of bad) {
    await assert.rejects(applyCanvasOps(before, [{ op: 'set', id: 'm', opts }], { exists: async () => false }),
      (e) => e instanceof CanvasOpError && said.test(e.message) && hasAllFields(e.message));
  }
  await assert.rejects(applyCanvasOps(before, [{ op: 'set', id: 'm', opts: null }], { exists: async () => false }), /opts is an object/);
  /* all steps or none: an earlier good step is not written when a later opts field is bad */
  const root = mkdtempSync(join(tmpdir(), 'of-opts-bad-'));
  try {
    writeFileSync(join(root, 'film.html'), '<!doctype html>');
    await writeCanvas(root, before);
    const agent = async (ops) => {
      const base = (await readCanvasRev(root)).rev;
      const ask = Object.assign(Readable.from([Buffer.from(JSON.stringify({ folder: root, base, ops }))]), { method: 'POST' });
      const res = { body: '', writeHead() {}, end(b) { res.body = b; } };
      await agentCanvasRoute(/** @type {any} */ (ask), /** @type {any} */ (res), () => { throw new Error('must not announce a refused write'); });
      return JSON.parse(res.body);
    };
    const nope = await agent([{ op: 'set', id: 'm', prompt: 'changed' }, { op: 'set', id: 'm', opts: { duration: 8 } }]);
    assert.equal(nope.ok, false);
    assert.equal(nope.code, 2);
    assert.match(nope.text, /step 2: opts has no duration/);
    assert.ok(OPT_FIELDS.every((f) => nope.text.includes(f)), nope.text);
    assert.deepEqual(await readCanvas(root), before, 'the board on disk is untouched');
  } finally { rmSync(root, { recursive: true, force: true }); }
});

test("the person's whole-board PUT keeps writing opts as it did (not the agent's step rules)", async () => {
  const root = mkdtempSync(join(tmpdir(), 'of-opts-put-'));
  const call = async (method, body) => {
    const req = Object.assign(Readable.from([Buffer.from(JSON.stringify(body))]), { method });
    const res = { status: 0, body: '', writeHead(s) { res.status = s; }, end(b) { res.body = b; } };
    await canvasRoute(/** @type {any} */ (req), /** @type {any} */ (res), root, 'canvas');
    return JSON.parse(res.body);
  };
  try {
    const first = await call('PUT', { nodes: [{ id: 'm', x: 0, y: 0, make: 'video', prompt: 'a', opts: { sec: 5, ratio: '16:9' } }], edges: [] });
    assert.equal(first.rev !== undefined, true);
    /* the panel sends the whole merged board; a key an older file carried is still normalized by parseCanvas as before */
    const second = await call('PUT', { base: first.rev, nodes: [{ id: 'm', x: 0, y: 0, make: 'video', prompt: 'a', opts: { sec: 9, ratio: '16:9', legacy: 1 } }], edges: [] });
    assert.equal(second.stale, undefined);
    assert.deepEqual(second.nodes[0].opts, { sec: 9, ratio: '16:9' });
  } finally { rmSync(root, { recursive: true, force: true }); }
});

test('agent reads a grouped node at its board position, and a set of what it read plus a nudge lands there', async () => {
  const root = mkdtempSync(join(tmpdir(), 'of-boards-group-xy-'));
  const agent = async (/** @type {Record<string, unknown>} */ body) => {
    const send = body.ops !== undefined && body.base === undefined ? { ...body, base: (await readCanvasRev(root)).rev } : body;
    const req = Object.assign(Readable.from([Buffer.from(JSON.stringify({ folder: root, ...send }))]), { method: 'POST' });
    const res = { body: '', writeHead() {}, end(b) { res.body = b; } };
    await agentCanvasRoute(/** @type {any} */ (req), /** @type {any} */ (res), () => {});
    return JSON.parse(res.body);
  };
  const pageGet = async () => {
    const req = Object.assign(Readable.from([]), { method: 'GET' });
    const res = { body: '', writeHead(s) { res.status = s; }, end(b) { res.body = b; } };
    await canvasRoute(/** @type {any} */ (req), /** @type {any} */ (res), root, 'canvas');
    return JSON.parse(res.body);
  };
  try {
    writeFileSync(join(root, 'film.html'), '<!doctype html>');
    await writeCanvas(root, {
      nodes: [
        { id: 'tako', x: 120, y: 200, w: 900, h: 700, group: '章鱼娘', color: 'gray' },
        { id: 'ref', x: 32, y: 80, w: 200, h: 120, parent: 'tako', text: 'reference' },
      ],
      edges: [],
    });
    const read1 = await agent({});
    assert.equal(read1.ok, true);
    const seen = read1.canvas.nodes.find((/** @type {any} */ n) => n.id === 'ref');
    assert.equal(seen.parent, 'tako');
    assert.deepEqual({ x: seen.x, y: seen.y }, { x: 152, y: 280 }, 'read says where the node is on the board (group 120,200 + in-group 32,80)');

    /* the agent nudges it right 20 and down 40 from what read told it */
    const want = { x: seen.x + 20, y: seen.y + 40 };
    const wrote = await agent({ ops: [{ op: 'set', id: 'ref', x: want.x, y: want.y }] });
    assert.equal(wrote.ok, true);
    const afterWrite = wrote.canvas.nodes.find((/** @type {any} */ n) => n.id === 'ref');
    assert.deepEqual({ x: afterWrite.x, y: afterWrite.y }, want, 'the canvas sent back with apply is in the same coordinates too');

    const read2 = await agent({});
    const seen2 = read2.canvas.nodes.find((/** @type {any} */ n) => n.id === 'ref');
    assert.deepEqual({ x: seen2.x, y: seen2.y }, want, 'reading again finds the node where the nudge meant');

    /* storage format is unchanged: still parent + position from the group's corner */
    const onDisk = JSON.parse(readFileSync(join(root, CANVAS_FILE), 'utf8'));
    const gDisk = onDisk.nodes.find((/** @type {any} */ n) => n.id === 'tako');
    const refDisk = onDisk.nodes.find((/** @type {any} */ n) => n.id === 'ref');
    assert.equal(refDisk.parent, 'tako');
    assert.deepEqual({ x: refDisk.x, y: refDisk.y }, { x: want.x - gDisk.x, y: want.y - gDisk.y });
    assert.notEqual(refDisk.x, want.x, 'still relative on disk');

    /* the page's own route still reads the stored relative coordinates (human board untouched) */
    const page = await pageGet();
    const refPage = page.nodes.find((/** @type {any} */ n) => n.id === 'ref');
    assert.deepEqual({ x: refPage.x, y: refPage.y }, { x: refDisk.x, y: refDisk.y });
  } finally {
    rmSync(root, { recursive: true, force: true });
  }
});

test('agent add with group reads back at the board x, y it was given', async () => {
  const root = mkdtempSync(join(tmpdir(), 'of-boards-add-group-xy-'));
  const agent = async (/** @type {Record<string, unknown>} */ body) => {
    const send = body.ops !== undefined && body.base === undefined ? { ...body, base: (await readCanvasRev(root)).rev } : body;
    const req = Object.assign(Readable.from([Buffer.from(JSON.stringify({ folder: root, ...send }))]), { method: 'POST' });
    const res = { body: '', writeHead() {}, end(b) { res.body = b; } };
    await agentCanvasRoute(/** @type {any} */ (req), /** @type {any} */ (res), () => {});
    return JSON.parse(res.body);
  };
  try {
    writeFileSync(join(root, 'film.html'), '<!doctype html>');
    await writeCanvas(root, {
      nodes: [{ id: 'tako', x: 120, y: 200, w: 900, h: 700, group: '章鱼娘', color: 'gray' }],
      edges: [],
    });
    const put = await agent({ ops: [{ op: 'add', kind: 'note', id: 'n1', text: 'in group', group: 'tako', x: 600, y: 500 }] });
    assert.equal(put.ok, true);
    const read = await agent({});
    const n1 = read.canvas.nodes.find((/** @type {any} */ n) => n.id === 'n1');
    assert.equal(n1.parent, 'tako');
    assert.deepEqual({ x: n1.x, y: n1.y }, { x: 600, y: 500 });
    const onDisk = JSON.parse(readFileSync(join(root, CANVAS_FILE), 'utf8'));
    const n1Disk = onDisk.nodes.find((/** @type {any} */ n) => n.id === 'n1');
    assert.deepEqual({ x: n1Disk.x, y: n1Disk.y }, { x: 480, y: 300 }, 'on disk relative to group 120,200');
  } finally {
    rmSync(root, { recursive: true, force: true });
  }
});

test('set can restore making defaults and clear individual fields without losing the rest', async () => {
  const opts = { ratio: '16:9', count: 4, transparent: true, frames: true, mask: 'assets/mask.png' };
  const board = { nodes: [{ id: 'm', x: 0, y: 0, make: 'image', prompt: 'dawn', opts }], edges: [] };
  const set = (canvas, changes) => applyCanvasOps(canvas, [{ op: 'set', id: 'm', opts: changes }], { exists: async () => true });
  const partial = await set(board, { count: 1, transparent: false, frames: false, mask: null });
  assert.deepEqual(partial.canvas.nodes[0].opts, { ratio: '16:9' });
  const cleared = await set(partial.canvas, { ratio: null });
  assert.equal('opts' in cleared.canvas.nodes[0], false);
  assert.equal(opts.count, 4);
  await assert.rejects(set(board, { typo: null }), /opts has no typo/);
});

test('saving a board keeps picked picture ids only for mentions still in the prompt', () => {
  const picked = { name: 'Hill [night.png]', from: 'hill' };
  const board = parseCanvas({ nodes: [
    { id: 'hill', x: 0, y: 0, path: 'assets/changed.png' },
    { id: 'out', x: 1, y: 0, make: 'image', prompt: '@Hill [night.png]', pictureRefs: [picked, null, { name: 'Sun', from: 'sun' }] },
  ], edges: [{ id: 'e', from: 'hill', to: 'out' }] });
  assert.deepEqual(board.nodes[1].pictureRefs, [picked]);
});

/** `path` cannot be read the first `times` times, as while another program has it open on Windows. */
function heldFor(t, path, times, platform = 'win32') {
  const { readFile: read } = fsPromises;
  const was = Object.getOwnPropertyDescriptor(process, 'platform');
  Object.defineProperty(process, 'platform', { ...was, value: platform });
  t.mock.method(fsPromises, 'readFile', async (file, ...rest) => {
    if (String(file) === path && times-- > 0) throw Object.assign(new Error('the file is held'), { code: 'EBUSY' });
    return read(file, ...rest);
  });
  syncBuiltinESMExports();
  const letGo = () => { t.mock.restoreAll(); syncBuiltinESMExports(); Object.defineProperty(process, 'platform', was); };
  t.after(letGo);
  return letGo;
}

test('an agent\'s step on a canvas another program holds keeps what is on it; held for good, nothing is written', async (t) => {
  const root = mkdtempSync(join(tmpdir(), 'of-canvas-held-'));
  t.after(() => rmSync(root, { recursive: true, force: true }));
  mkdirSync(join(root, '.openfilm'), { recursive: true });
  await writeCanvas(root, { nodes: ['a', 'b', 'c'].map((id) => ({ id, x: 0, y: 0, text: id })), edges: [] });
  let base = (await readCanvasRev(root)).rev;
  const add = (text) => agentCanvasRoute(/** @type {any} */ (Object.assign(Readable.from([Buffer.from(JSON.stringify({ folder: root, base, ops: [{ op: 'add', kind: 'note', text }] }))]), { method: 'POST' })), /** @type {any} */ ({ writeHead() {}, end() {} }), () => {});
  const texts = async () => (await readCanvas(root)).nodes.map((n) => n.text);
  let letGo = heldFor(t, join(root, CANVAS_FILE), 2);
  await add('dawn');
  letGo();
  assert.deepEqual(await texts(), ['a', 'b', 'c', 'dawn']);
  base = (await readCanvasRev(root)).rev;
  letGo = heldFor(t, join(root, CANVAS_FILE), Infinity, 'linux');
  await assert.rejects(add('dusk'), { code: 'EBUSY' });
  letGo();
  assert.deepEqual(await texts(), ['a', 'b', 'c', 'dawn']);
  await writeCanvas(root, { name: 'Other', nodes: [], edges: [] }, 'other1');
  letGo = heldFor(t, join(root, BOARDS_DIR, 'other1.json'), Infinity, 'linux');
  await add('noon');
  letGo();
  assert.deepEqual(await texts(), ['a', 'b', 'c', 'dawn', 'noon'], 'another canvas that is held does not stop this one');
});
