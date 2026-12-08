// A chat turn undone: the app reads the folder as the turn begins (file-changes.mjs), hands what the turn changed to
// Studio as it settles, and Studio keeps it in the project's history and undoes it whenever (history-turns.mjs).
import { test, before } from 'node:test';
import assert from 'node:assert/strict';
import { existsSync, mkdirSync, mkdtempSync, readdirSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { holdDir } from './file-changes.mjs';
import { registerChatIpc } from './chat-ipc.mjs';
import { keepTurn, turnsKept, undoTurn } from '../../../packages/openfilm/studio/server/history-turns.mjs';

before(() => {
  process.env.OPENFILM_TRASH_DIR = mkdtempSync(join(tmpdir(), 'openfilm-turn-undo-trash-'));
  /* Studio's plugins on as OpenFilm comes (the film library merges film.html by its clips), not as this computer's person has them */
  process.env.OPENFILM_HOME = mkdtempSync(join(tmpdir(), 'openfilm-turn-undo-home-'));
});

const project = () => mkdtempSync(join(tmpdir(), 'openfilm-turn-undo-'));
const FOOTAGE = Buffer.alloc(64 * 1024, 7);
const pause = (ms) => new Promise((done) => setTimeout(done, ms));

/** Studio as the app reaches it (main.mjs `turns`): its record of the turns, on the folder. */
const studio = { keep: (dir, turnId, body) => keepTurn(dir, turnId, body), undo: (dir, turnId) => undoTurn(dir, turnId), list: (dir) => turnsKept(dir) };

/** The chat's IPC as the window's page calls it, on a project of Studio's. */
function chatIpc(dir, turns = studio) {
  const handlers = new Map();
  registerChatIpc({ handle: (channel, fn) => handlers.set(channel, fn) }, {
    trusted: () => true, projects: async () => [dir], dataDir: join(dir, '.app'), reveal: () => {}, trash: async () => {}, tell: () => {}, turns, log: () => {},
  });
  return (channel, opts) => handlers.get(channel)({}, opts);
}

/** A project with its film, footage in a folder, a sound, and a page. */
function filled() {
  const dir = project();
  mkdirSync(join(dir, 'media'));
  writeFileSync(join(dir, 'film.html'), '<section><iframe src="title.html"></iframe></section>');
  writeFileSync(join(dir, 'media', 'shot.mp4'), FOOTAGE);
  writeFileSync(join(dir, 'bed.wav'), FOOTAGE.subarray(0, 1000));
  writeFileSync(join(dir, 'title.html'), '<h1>Title</h1>\n<p>one</p>\n<p>two</p>\n<p>three</p>\n<p>four</p>\n<p>five</p>\n');
  return dir;
}

test('a turn is undone after the app starts again: removed and changed back, footage from its record, what it made to the trash', async () => {
  const dir = filled();
  try {
    const invoke = chatIpc(dir);
    await invoke('desktop:chat:snapshot', { project: dir, turnId: 'local:t1' });
    rmSync(join(dir, 'film.html'));
    rmSync(join(dir, 'media'), { recursive: true });
    writeFileSync(join(dir, 'title.html'), '<h1>Another</h1>');
    writeFileSync(join(dir, 'end.html'), '<h1>End</h1>');
    const found = await invoke('desktop:chat:changes', { project: dir, turnId: 'local:t1', agent: 'claude', session: 's1' });
    assert.equal(found.undoable, true, 'kept by Studio');
    assert.deepEqual(found.files.map((f) => [f.path, f.change]), [['end.html', 'added'], ['film.html', 'removed'], ['media/shot.mp4', 'removed'], ['title.html', 'changed']]);
    await invoke('desktop:chat:turn', { project: dir, turn: { id: 'local:t1', createdAt: '2026-11-26T10:00:00.000Z' }, items: [] });
    /* the app starts again: its snapshots and links are gone, the record is in the project's history */
    rmSync(join(dir, '.openfilm', 'cache', 'turn-files'), { recursive: true, force: true });
    const again = chatIpc(dir);
    assert.equal((await again('desktop:chat:load', { project: dir })).turns[0].turn.undoable, true, 'it says it can be undone');
    assert.deepEqual(await again('desktop:chat:undo', { project: dir, turnId: 'local:t1' }), { ok: true, restored: 4, missed: [], kept: [] });
    assert.equal(readFileSync(join(dir, 'film.html'), 'utf8'), '<section><iframe src="title.html"></iframe></section>');
    assert.deepEqual(readFileSync(join(dir, 'media', 'shot.mp4')), FOOTAGE, 'footage from the record');
    assert.match(readFileSync(join(dir, 'title.html'), 'utf8'), /^<h1>Title<\/h1>/);
    assert.ok(!existsSync(join(dir, 'end.html')) && readdirSync(process.env.OPENFILM_TRASH_DIR).some((n) => n.startsWith('end')), 'what it made is in the trash');
    const after = (await again('desktop:chat:load', { project: dir })).turns[0].turn;
    assert.deepEqual([after.undoable, after.changesUndone], [undefined, true], 'undone: not again, and said so');
    assert.deepEqual(await again('desktop:chat:undo', { project: dir, turnId: 'local:t1' }), { ok: false, code: 'gone' });
  } finally { rmSync(dir, { recursive: true, force: true }); }
});

test('undoing keeps the person\'s edits made since: the turn\'s lines go, theirs stay', async () => {
  const dir = filled();
  try {
    const invoke = chatIpc(dir);
    await invoke('desktop:chat:snapshot', { project: dir, turnId: 'local:t2' });
    writeFileSync(join(dir, 'title.html'), '<h1>The agent\'s title</h1>\n<p>one</p>\n<p>two</p>\n<p>three</p>\n<p>four</p>\n<p>five</p>\n');
    assert.equal((await invoke('desktop:chat:changes', { project: dir, turnId: 'local:t2' })).undoable, true);
    writeFileSync(join(dir, 'title.html'), '<h1>The agent\'s title</h1>\n<p>one</p>\n<p>two</p>\n<p>three</p>\n<p>four</p>\n<p>five, the person\'s</p>\n');
    assert.deepEqual(await invoke('desktop:chat:undo', { project: dir, turnId: 'local:t2' }), { ok: true, restored: 1, missed: [], kept: [] });
    assert.equal(readFileSync(join(dir, 'title.html'), 'utf8'), '<h1>Title</h1>\n<p>one</p>\n<p>two</p>\n<p>three</p>\n<p>four</p>\n<p>five, the person\'s</p>\n');
  } finally { rmSync(dir, { recursive: true, force: true }); }
});

test('two writers at once: the turn shows and undoes its own lines alone, and a file only the other wrote is not its', async () => {
  const dir = filled();
  try {
    const TITLE = readFileSync(join(dir, 'title.html'), 'utf8');
    const agent = TITLE.replace('<p>one</p>', '<p>one, the agent\'s</p>');
    const both = agent.replace('<p>five</p>', '<p>five, the person\'s</p>');
    const told = [];
    /* Studio's journal (turn-journal.mjs) said who wrote what: title.html's line five and end.html are someone else's */
    const journal = {
      ...studio,
      start: async (_dir, turnId) => { told.push(['start', turnId]); },
      end: async (_dir, turnId) => { told.push(['end', turnId]); },
      keep: (d, turnId, body) => keepTurn(d, turnId, { ...body, own: async (path) => (path === 'end.html' ? { as: 'none' } : path === 'title.html' ? { as: 'part', text: agent } : { as: 'all' }) }),
    };
    const invoke = chatIpc(dir, journal);
    await invoke('desktop:chat:snapshot', { project: dir, turnId: 'local:t3' });
    assert.deepEqual(told, [['start', 'local:t3']], 'the journal told the turn began');
    writeFileSync(join(dir, 'title.html'), both);
    writeFileSync(join(dir, 'end.html'), '<h1>Another conversation\'s</h1>');
    const found = await invoke('desktop:chat:changes', { project: dir, turnId: 'local:t3' });
    assert.equal(found.undoable, true);
    assert.deepEqual(found.files.map((f) => [f.path, f.change, f.added, f.removed]), [['title.html', 'changed', 1, 1]], 'its own line alone');
    assert.deepEqual(found.files[0].hunks.flatMap((h) => h.lines.filter((l) => l[0] !== ' ')), ['-<p>one</p>', '+<p>one, the agent\'s</p>']);
    assert.deepEqual(await invoke('desktop:chat:undo', { project: dir, turnId: 'local:t3' }), { ok: true, restored: 1, missed: [], kept: [] });
    assert.equal(readFileSync(join(dir, 'title.html'), 'utf8'), TITLE.replace('<p>five</p>', '<p>five, the person\'s</p>'), 'the other\'s line stays');
    assert.equal(readFileSync(join(dir, 'end.html'), 'utf8'), '<h1>Another conversation\'s</h1>', 'the other\'s file stays');
  } finally { rmSync(dir, { recursive: true, force: true }); }
});

test('a turn that changed nothing keeps nothing; one Studio could not keep is not offered; Studio failing is said', async () => {
  const dir = filled();
  try {
    /* left by a launch that closed on a turn */
    mkdirSync(join(dir, '.openfilm', 'cache', 'turn-files', 'old'), { recursive: true });
    let failing = true;
    const invoke = chatIpc(dir, { ...studio, keep: async (...a) => { if (failing) throw new Error('Studio is restarting'); return studio.keep(...a); } });
    await invoke('desktop:chat:snapshot', { project: dir, turnId: 't1' });
    assert.deepEqual(readdirSync(join(dir, '.openfilm', 'cache', 'turn-files')), ['t1']);
    const quiet = await invoke('desktop:chat:changes', { project: dir, turnId: 't1' });
    assert.deepEqual([quiet.files, quiet.undoable], [[], undefined], 'nothing changed: nothing to undo');
    await pause(50);
    assert.ok(!existsSync(holdDir(dir, 't1')), 'its links are gone');
    await invoke('desktop:chat:snapshot', { project: dir, turnId: 't2' });
    writeFileSync(join(dir, 'title.html'), 'changed');
    const unkept = await invoke('desktop:chat:changes', { project: dir, turnId: 't2' });
    assert.deepEqual([unkept.files.length, unkept.undoable], [1, undefined], 'not kept: not offered');
    assert.deepEqual(await invoke('desktop:chat:undo', { project: dir, turnId: 't2' }), { ok: false, code: 'gone' });
    const down = chatIpc(dir, { ...studio, undo: async () => { throw new Error('Studio is restarting'); } });
    assert.deepEqual(await down('desktop:chat:undo', { project: dir, turnId: 't2' }), { ok: false, code: 'failed', error: 'Studio is restarting' });
    failing = false;
  } finally { rmSync(dir, { recursive: true, force: true }); }
});

test('an id that names no folder holds nothing', () => {
  assert.equal(holdDir('/p', '../x'), null);
  assert.equal(holdDir('/p', 'local:t1'), join('/p', '.openfilm', 'cache', 'turn-files', 'local-t1'));
});

test('a canvas-only chat turn is undone: all boards return, with unrelated Studio state left alone', async () => {
  const dir = filled();
  try {
    const boards = join(dir, '.openfilm', 'canvases');
    mkdirSync(boards, { recursive: true });
    const original = JSON.stringify({ nodes: [{ id: 'old', x: 1, y: 2, text: 'Before' }], edges: [] });
    writeFileSync(join(dir, '.openfilm', 'canvas.json'), original);
    writeFileSync(join(boards, 'oldboard.json'), original);
    writeFileSync(join(dir, '.openfilm', 'canvas-made.json'), 'generation history');
    const invoke = chatIpc(dir);
    await invoke('desktop:chat:snapshot', { project: dir, turnId: 'canvas' });
    writeFileSync(join(dir, '.openfilm', 'canvas.json'), JSON.stringify({ nodes: [{ id: 'new', x: 20, y: 30, text: 'After' }], edges: [] }));
    rmSync(join(boards, 'oldboard.json'));
    writeFileSync(join(boards, 'newboard.json'), original);
    writeFileSync(join(dir, '.openfilm', 'settings.json'), 'later settings');
    const changed = await invoke('desktop:chat:changes', { project: dir, turnId: 'canvas' });
    assert.equal(changed.undoable, true);
    assert.deepEqual(changed.files.map((f) => f.path), ['.openfilm/canvas.json', '.openfilm/canvases/newboard.json', '.openfilm/canvases/oldboard.json']);
    assert.deepEqual(await invoke('desktop:chat:undo', { project: dir, turnId: 'canvas' }), { ok: true, restored: 3, missed: [], kept: [] });
    assert.equal(readFileSync(join(dir, '.openfilm', 'canvas.json'), 'utf8'), original);
    assert.equal(readFileSync(join(boards, 'oldboard.json'), 'utf8'), original);
    assert.equal(existsSync(join(boards, 'newboard.json')), false);
    assert.equal(readFileSync(join(dir, '.openfilm', 'canvas-made.json'), 'utf8'), 'generation history');
    assert.equal(readFileSync(join(dir, '.openfilm', 'settings.json'), 'utf8'), 'later settings');
  } finally { rmSync(dir, { recursive: true, force: true }); }
});
