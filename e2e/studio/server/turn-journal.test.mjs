// Who wrote what while an agent's turns ran in a project (turn-journal.mjs): a turn's record holds its own writes and
// nobody else's, so undoing it takes back its own alone (River, 2026-12-04: "多会话并行修改一个项目…"; "都开做").
import { test, before } from 'node:test';
import assert from 'node:assert/strict';
import { mkdirSync, mkdtempSync, readFileSync, readdirSync, rmSync, statSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { dirname, join } from 'node:path';
import { createTurnJournal, ownChange, writersOf, TOUCH_BEFORE_MS } from '../../../packages/openfilm/studio/server/turn-journal.mjs';
import { replaceFile, writingFor } from '../../../packages/openfilm/studio/server/atomic.mjs';
import { keepTurn, turnHold, undoTurn } from '../../../packages/openfilm/studio/server/history-turns.mjs';
import { checkoutVersion, discardChanges, saveVersion } from '../../../packages/openfilm/studio/server/history.mjs';

before(() => {
  process.env.OPENFILM_TRASH_DIR = mkdtempSync(join(tmpdir(), 'of-journal-trash-'));
  process.env.OPENFILM_HOME = mkdtempSync(join(tmpdir(), 'of-journal-home-'));
});

const LINES = 'line 1\nline 2\nline 3\nline 4\nline 5\nline 6\nline 7\nline 8\n';
const edit = (text, n, to) => text.replace(`line ${n}\n`, `${to}\n`);

function project() {
  const root = mkdtempSync(join(tmpdir(), 'of-journal-'));
  mkdirSync(join(root, '.openfilm'));
  writeFileSync(join(root, 'title.html'), LINES);
  writeFileSync(join(root, 'a.txt'), LINES);
  writeFileSync(join(root, 'b.txt'), LINES);
  return root;
}

/**
 * The journal on a folder whose watch the test speaks for (`heard(paths)`: the change of those files, as watch.mjs
 * says it once they settle), on a clock of its own.
 */
function journalOn() {
  /** @type {Map<string, Set<(e: any) => void>>} */
  const listeners = new Map();
  const emitted = [];
  const clock = { t: 1_000_000 };
  const journal = createTurnJournal({
    subscribe: (root, listener) => {
      const set = listeners.get(root) ?? new Set();
      set.add(listener);
      listeners.set(root, set);
      return () => set.delete(listener);
    },
    emit: (root, e) => emitted.push(e),
    now: () => clock.t,
  });
  const heard = (root, paths) => { for (const l of listeners.get(root) ?? []) l({ type: 'files', paths }); };
  return { journal, heard, emitted, clock, listeners };
}

/** Studio writing a file (atomic.mjs), as the person's edit is written */
async function studioWrites(root, path, text, follows = false) {
  const tmp = join(root, `.${path.replaceAll('/', '_')}.tmp`);
  writeFileSync(tmp, text);
  await replaceFile(tmp, join(root, path), { follows });
}

test('writersOf: the one turn running; with several, the one whose tool named the file nearest its time', () => {
  const turns = new Map([
    ['t1', { at: 0, touches: [{ path: 'a.txt', at: 1000 }] }],
    ['t2', { at: 0, touches: [{ path: 'b.txt', at: 1000 }, { path: '*', at: 1500 }] }],
    ['t3', { at: 0, touches: [{ path: 'a.txt', at: 1500 }] }],
  ]);
  assert.deepEqual(writersOf({ path: 'a.txt', at: 2000, person: false, turns: ['t1'] }, turns), ['t1'], 'one running: it');
  assert.deepEqual(writersOf({ path: 'a.txt', at: 2000, person: true, turns: [] }, turns), [], 'the person');
  assert.deepEqual(writersOf({ path: 'b.txt', at: 1200, person: false, turns: ['t1', 't2'] }, turns), ['t2'], 'the tool that named it');
  assert.deepEqual(writersOf({ path: 'a.txt', at: 1600, person: false, turns: ['t1', 't2'] }, turns), ['t1'], 'a named file over a command');
  assert.deepEqual(writersOf({ path: 'c.txt', at: 1600, person: false, turns: ['t1', 't2'] }, turns), ['t2'], 'a command, when nobody named it');
  assert.deepEqual(writersOf({ path: 'a.txt', at: 1250, person: false, turns: ['t1', 't3'] }, turns), ['t1', 't3'], 'two as near: both');
  assert.deepEqual(writersOf({ path: 'a.txt', at: 1000 + TOUCH_BEFORE_MS + 60_000, person: false, turns: ['t1', 't3'] }, turns), ['t1', 't3'], 'none named it lately: all');
});

test('writersOf: a command that ended as the file was written, over another turn\'s tool that named the file seconds before', () => {
  /* bench 2026-12-07: Codex wrote the titles into film.html with a command 10 s after DeepSeek's turn, in another
     conversation, had edited film.html; undoing DeepSeek's turn took the titles back out */
  const turns = new Map([
    ['t1', { at: 0, touches: [{ path: 'film.html', at: 0 }, { path: 'film.html', at: 40 }] }],
    ['t2', { at: 0, touches: [{ path: '*', at: 7000 }, { path: '*', at: 10_000 }] }],
  ]);
  assert.deepEqual(writersOf({ path: 'film.html', at: 9900, person: false, turns: ['t1', 't2'] }, turns), ['t2']);
  assert.deepEqual(writersOf({ path: 'film.html', at: 300, person: false, turns: ['t1', 't2'] }, turns), ['t1'], 'its own tool\'s write, still');
  assert.deepEqual(writersOf({ path: 'film.html', at: 12_000, person: false, turns: ['t1', 't2'] }, turns), ['t2'], 'seen late, none running then: the nearest, a command counting for less');
});

test('writersOf: the tool calls running as the file was written, a command\'s too, not the nearest', () => {
  /* bench 2026-12-07, as the app told the calls (ms): Codex's command wrote the titles into film.html while DeepSeek's
     turn, in another conversation, ran read-only commands just before and just after it; by the nearest, both were
     as near, the file was shared, and undoing DeepSeek's turn took the titles back out */
  const codex = { at: 0, touches: [{ path: '*', at: 39_320, call: 'c1' }, { path: '*', at: 48_900, call: 'c1', ends: true }] };
  const deepseek = { at: 0, touches: [
    { path: 'film.html', at: 20_320, call: 'w1' }, { path: 'film.html', at: 20_360, call: 'w1', ends: true },
    { path: '*', at: 36_550, call: 'd1' }, { path: '*', at: 38_180, call: 'd1', ends: true },
    { path: '*', at: 40_220, call: 'd2' }, { path: '*', at: 40_250, call: 'd2', ends: true },
  ] };
  const turns = new Map([['codex', codex], ['deepseek', deepseek]]);
  const seen = { path: 'film.html', at: 39_550, person: false, turns: ['codex', 'deepseek'] };
  assert.deepEqual(writersOf(seen, turns), ['codex']);
  assert.deepEqual(writersOf({ ...seen, wrote: 39_400 }, turns), ['codex'], 'by its file\'s time');
  const running = new Map([['codex', { at: 0, touches: codex.touches.slice(0, 1) }], ['deepseek', deepseek]]);
  assert.deepEqual(writersOf(seen, running), ['codex'], 'its command still running');
  const shuffled = new Map([['codex', { at: 0, touches: [...codex.touches].reverse() }], ['deepseek', deepseek]]);
  assert.deepEqual(writersOf(seen, shuffled), ['codex'], 'its end told before its start');
  const named = new Map([['codex', codex], ['deepseek', { at: 0, touches: [{ path: 'film.html', at: 39_300, call: 'w2' }, { path: 'film.html', at: 39_420, call: 'w2', ends: true }] }]]);
  assert.deepEqual(writersOf(seen, named), ['deepseek'], 'a call that named the file, over a command running then');
  /* seen seconds late (the watch's scan): a call begun between its write and then may have written it too */
  assert.deepEqual(writersOf({ ...seen, at: 41_400, wrote: 39_400 }, turns), ['codex', 'deepseek'], 'seen late: shared');
});

test('ownChange takes the others\' writes back out of the file, newest first; a file only they wrote is none of the turn\'s', async () => {
  const turns = new Map([['t1', { at: 100, touches: [] }]]);
  const agent = edit(LINES, 2, 'agent 2');
  const person = edit(agent, 7, 'person 7');
  const later = edit(person, 8, 'person 8');
  const entries = [
    { path: 'a.txt', at: 200, before: LINES, after: agent, person: false, turns: ['t1'] },
    { path: 'a.txt', at: 300, before: agent, after: person, person: true, turns: [] },
    { path: 'a.txt', at: 400, before: person, after: later, person: true, turns: [] },
    { path: 'b.txt', at: 300, before: LINES, after: edit(LINES, 1, 'person 1'), person: true, turns: [] },
  ];
  assert.deepEqual(await ownChange({ path: 'a.txt', now: later, entries, turn: 't1', turns }), { as: 'part', text: agent });
  assert.deepEqual(await ownChange({ path: 'b.txt', now: edit(LINES, 1, 'person 1'), entries, turn: 't1', turns }), { as: 'none' });
  assert.deepEqual(await ownChange({ path: 'c.txt', now: LINES, entries, turn: 't1', turns }), { as: 'all' }, 'nothing seen: all of it');
  assert.deepEqual(await ownChange({ path: 'a.txt', now: later, entries: entries.slice(0, 1), turn: 't1', turns }), { as: 'all' });
});

test('the journal: what Studio writes is the person\'s, what else changes is the turn running\'s; a film library\'s merge (follows) the turn\'s', async () => {
  const root = project();
  const { journal, heard, emitted } = journalOn();
  try {
    await journal.start(root, 't1');
    assert.equal(journal.running(root), true);
    /* the agent changes line 2 of title.html; the person, in Studio, line 7 */
    const agent = edit(LINES, 2, 'agent 2');
    writeFileSync(join(root, 'title.html'), agent);
    heard(root, ['title.html']);
    const person = edit(agent, 7, 'person 7');
    await studioWrites(root, 'title.html', person);
    heard(root, ['title.html']);
    /* a write Studio makes for the agent (its write merged with the person's edits) */
    await studioWrites(root, 'a.txt', edit(LINES, 3, 'merged 3'), true);
    heard(root, ['a.txt']);
    /* the person alone changes b.txt */
    await studioWrites(root, 'b.txt', edit(LINES, 4, 'person 4'));
    heard(root, ['b.txt']);
    assert.deepEqual(await journal.own(root, 't1', 'title.html'), { as: 'part', text: agent });
    assert.deepEqual(await journal.own(root, 't1', 'a.txt'), { as: 'all' });
    assert.deepEqual(await journal.own(root, 't1', 'b.txt'), { as: 'none' });
    assert.deepEqual(emitted.map((e) => e.writes.map((w) => [w.path, w.turns])), [[['title.html', ['t1']]], [['a.txt', ['t1']]]], 'the pages told of the turn\'s writes alone');
    /* a change nobody heard of yet (the watch had not said it) is looked at as it is asked of: the turn's */
    writeFileSync(join(root, 'c.txt'), 'new\n');
    assert.deepEqual(await journal.own(root, 't1', 'c.txt'), { as: 'all' });
    journal.end(root, 't1');
    assert.equal(journal.running(root), false, 'let go with no turn running');
  } finally {
    journal.close();
    rmSync(root, { recursive: true, force: true });
  }
});

test('two conversations at once: each turn owns the files its agent\'s tool calls named as they ran; a command\'s write, when only it ran one, its', async () => {
  const root = project();
  const { journal, heard, emitted, clock } = journalOn();
  try {
    await journal.start(root, 't1');
    await journal.start(root, 't2');
    /* each agent's edit, told as it begins and as it ends (the app's touches, local-agents-ipc.mjs) */
    journal.touch(root, 't1', [join(root, 'a.txt')], { call: 'e1' });
    journal.touch(root, 't2', ['b.txt'], { call: 'e2' });
    clock.t += 100;
    writeFileSync(join(root, 'a.txt'), edit(LINES, 1, 'one 1'));
    writeFileSync(join(root, 'b.txt'), edit(LINES, 1, 'two 1'));
    journal.touch(root, 't1', [join(root, 'a.txt')], { call: 'e1', ends: true });
    journal.touch(root, 't2', ['b.txt'], { call: 'e2', ends: true });
    /* the watch tells them once they settle, and the journal looks before the clock moves on */
    clock.t += 150;
    heard(root, ['a.txt', 'b.txt']);
    assert.deepEqual(await journal.own(root, 't1', 'a.txt'), { as: 'all' });
    assert.deepEqual(await journal.own(root, 't1', 'b.txt'), { as: 'none' });
    assert.deepEqual(await journal.own(root, 't2', 'b.txt'), { as: 'all' });
    assert.deepEqual(await journal.own(root, 't2', 'a.txt'), { as: 'none' });
    /* t2's command, the only one running */
    clock.t += 1000;
    journal.touch(root, 't2', ['*'], { call: 'x1' });
    clock.t += 500;
    writeFileSync(join(root, 'title.html'), edit(LINES, 5, 'script 5'));
    clock.t += 150;
    heard(root, ['title.html']);
    assert.deepEqual(await journal.own(root, 't1', 'title.html'), { as: 'none' });
    assert.deepEqual(await journal.own(root, 't2', 'title.html'), { as: 'all' });
    assert.deepEqual(emitted.flatMap((e) => e.writes.map((w) => [w.path, w.turns])), [['a.txt', ['t1']], ['b.txt', ['t2']], ['title.html', ['t2']]]);
    /* one turn ends; the journal stays for the other */
    journal.end(root, 't1');
    assert.equal(journal.running(root), true);
    journal.end(root, 't2');
    assert.equal(journal.running(root), false);
  } finally {
    journal.close();
    rmSync(root, { recursive: true, force: true });
  }
});

test('a write Studio makes for a conversation\'s request is that conversation\'s turn\'s, a canvas\'s board in Studio\'s folder too (River, 2026-12-05: "我们各个情况都能做好吗")', async () => {
  const root = project();
  writeFileSync(join(root, '.openfilm', 'canvas.json'), '{"nodes":[]}\n');
  const { journal, heard } = journalOn();
  try {
    await journal.start(root, 't1', 'conv-1');
    await journal.start(root, 't2', 'conv-2');
    /* conversation 2's agent asks Studio to lay a node on its canvas (the canvas's route writes it) */
    await writingFor('conv-2', () => studioWrites(root, '.openfilm/canvas.json', '{"nodes":[{"id":"n1"}]}\n'));
    /* Studio gets a file for conversation 1's agent (a picture it made, as a route of Studio's writes it) */
    await writingFor('conv-1', () => studioWrites(root, 'a.txt', edit(LINES, 1, 'got 1')));
    heard(root, ['a.txt']);
    /* the person, in Studio, with no conversation */
    await studioWrites(root, 'b.txt', edit(LINES, 2, 'person 2'));
    heard(root, ['b.txt']);
    assert.deepEqual(await journal.own(root, 't2', '.openfilm/canvas.json'), { as: 'all' }, 'the board, though the watch leaves Studio\'s folder out');
    assert.deepEqual(await journal.own(root, 't1', '.openfilm/canvas.json'), { as: 'none' });
    assert.deepEqual(await journal.own(root, 't1', 'a.txt'), { as: 'all' });
    assert.deepEqual(await journal.own(root, 't2', 'a.txt'), { as: 'none' });
    assert.deepEqual(await journal.own(root, 't1', 'b.txt'), { as: 'none' });
    assert.deepEqual(await journal.own(root, 't2', 'b.txt'), { as: 'none' });
  } finally {
    journal.close();
    rmSync(root, { recursive: true, force: true });
  }
});

test('the files an action wrote, told by the conversation (`openfilm`, touchSession), are that conversation\'s turn\'s alone', async () => {
  const root = project();
  const { journal, heard, clock } = journalOn();
  try {
    await journal.start(root, 't1', 'conv-1');
    await journal.start(root, 't2', 'conv-2');
    /* both agents' commands running; conversation 2's, `openfilm`, says its action wrote a.txt */
    journal.touch(root, 't1', ['*'], { call: 'x1' });
    journal.touch(root, 't2', ['*'], { call: 'x2' });
    clock.t += 200;
    writeFileSync(join(root, 'a.txt'), edit(LINES, 1, 'action 1'));
    journal.touchSession(root, 'conv-2', [join(root, 'a.txt'), '*', '/elsewhere/x.txt']);
    heard(root, ['a.txt']);
    assert.deepEqual(await journal.own(root, 't2', 'a.txt'), { as: 'all' });
    assert.deepEqual(await journal.own(root, 't1', 'a.txt'), { as: 'none' });
    /* told from a timeline's folder of the project */
    mkdirSync(join(root, 'cut'));
    clock.t += 200;
    writeFileSync(join(root, 'cut', 'c.txt'), 'new\n');
    journal.touchSession(join(root, 'cut'), 'conv-1', [join(root, 'cut', 'c.txt')]);
    heard(root, ['cut/c.txt']);
    assert.deepEqual(await journal.own(root, 't1', 'cut/c.txt'), { as: 'all' });
    assert.deepEqual(await journal.own(root, 't2', 'cut/c.txt'), { as: 'none' });
  } finally {
    journal.close();
    rmSync(root, { recursive: true, force: true });
  }
});

test('a write is the turn\'s whose command ran as it was written by its file\'s time, not another\'s that ended just before; the calls at the times the app told them', async () => {
  const root = project();
  const { journal, heard, clock } = journalOn();
  clock.t = Date.now();
  try {
    await journal.start(root, 't1');
    await journal.start(root, 't2');
    writeFileSync(join(root, 'a.txt'), edit(LINES, 1, 'one 1'));
    const wrote = statSync(join(root, 'a.txt')).mtimeMs;
    /* seen 300 ms after it was written; t2's command ended 600 ms before it, t1's ran over it (told as they ran: later
       here, the app's requests slow) */
    clock.t = Math.ceil(wrote) + 300;
    journal.touch(root, 't2', ['*'], { call: 'x2', at: wrote - 1500 });
    journal.touch(root, 't2', ['*'], { call: 'x2', ends: true, at: wrote - 600 });
    journal.touch(root, 't1', ['*'], { call: 'x1', at: wrote - 200 });
    journal.touch(root, 't1', ['*'], { call: 'x1', ends: true, at: wrote + 100 });
    heard(root, ['a.txt']);
    assert.deepEqual(await journal.own(root, 't1', 'a.txt'), { as: 'all' });
    assert.deepEqual(await journal.own(root, 't2', 'a.txt'), { as: 'none' });
  } finally {
    journal.close();
    rmSync(root, { recursive: true, force: true });
  }
});

test('neither named the file: both may have written it, and it is shared', async () => {
  const root = project();
  const { journal, heard } = journalOn();
  try {
    await journal.start(root, 't1');
    await journal.start(root, 't2');
    writeFileSync(join(root, 'a.txt'), edit(LINES, 1, 'who 1'));
    heard(root, ['a.txt']);
    assert.deepEqual(await journal.own(root, 't1', 'a.txt'), { as: 'all', shared: true });
    assert.deepEqual(await journal.own(root, 't2', 'a.txt'), { as: 'all', shared: true });
  } finally {
    journal.close();
    rmSync(root, { recursive: true, force: true });
  }
});

/**
 * A turn as the app keeps one (apps/desktop file-changes.mjs; see history-turns.test.mjs): the folder read as it
 * begins, `work` done, and what changed handed over, with the journal saying how much of each file is the turn's.
 */
async function runTurn(root, turn, journal, work) {
  const hold = join(root, turnHold(turn));
  const read = () => {
    const out = new Map();
    for (const e of readdirSync(root, { withFileTypes: true })) if (e.isFile() && !e.name.startsWith('.')) out.set(e.name, readFileSync(join(root, e.name), 'utf8'));
    return out;
  };
  const seen = read();
  await journal.start(root, turn);
  await work();
  const now = read();
  const files = [];
  for (const path of new Set([...seen.keys(), ...now.keys()])) {
    if (seen.get(path) === now.get(path)) continue;
    if (!seen.has(path)) { files.push({ path, before: null }); continue; }
    mkdirSync(dirname(join(hold, path)), { recursive: true });
    writeFileSync(join(hold, path), seen.get(path));
    files.push({ path, before: { kind: 'text' } });
  }
  try {
    return await keepTurn(root, turn, { agent: 'claude', session: 's1', files, own: (path) => journal.own(root, turn, path) });
  } finally {
    journal.end(root, turn);
  }
}

test('undoing a turn keeps what the person changed while it ran, and a file only the person changed is not the turn\'s', async () => {
  const root = project();
  const { journal, heard } = journalOn();
  try {
    const agent = edit(LINES, 2, 'agent 2');
    const person = edit(agent, 7, 'person 7');
    const kept = await runTurn(root, 't1', journal, async () => {
      writeFileSync(join(root, 'title.html'), agent);
      heard(root, ['title.html']);
      await studioWrites(root, 'title.html', person);
      heard(root, ['title.html']);
      await studioWrites(root, 'b.txt', edit(LINES, 4, 'person 4'));
      heard(root, ['b.txt']);
    });
    assert.equal(kept.files, 1, 'title.html alone');
    assert.deepEqual(kept.own, [{ path: 'b.txt', as: 'none' }, { path: 'title.html', as: 'part', text: agent }]);
    const undone = await undoTurn(root, 't1');
    assert.ok(undone);
    assert.equal(readFileSync(join(root, 'title.html'), 'utf8'), edit(LINES, 7, 'person 7'), 'the agent\'s line back, the person\'s kept');
    assert.equal(readFileSync(join(root, 'b.txt'), 'utf8'), edit(LINES, 4, 'person 4'), 'not touched');
  } finally {
    journal.close();
    rmSync(root, { recursive: true, force: true });
  }
});

test('going back to a version while a turn runs: what that writes and takes away is the person\'s, none of the turn\'s', async () => {
  const root = project();
  const film = '<!doctype html>\n<html>\n<head>\n<meta charset="utf-8">\n<meta name="viewport" content="width=1920, height=1080">\n</head>\n<body>\n<section>\n</section>\n</body>\n</html>\n';
  writeFileSync(join(root, 'film.html'), film);
  const { journal, heard } = journalOn();
  try {
    const first = await saveVersion(root, { message: 'One' });
    writeFileSync(join(root, 'later.txt'), LINES);
    writeFileSync(join(root, 'b.txt'), edit(LINES, 4, 'later 4'));
    await saveVersion(root, { message: 'Two' });
    const kept = await runTurn(root, 't1', journal, async () => {
      writeFileSync(join(root, 'a.txt'), edit(LINES, 2, 'agent 2'));
      heard(root, ['a.txt']);
      /* the agent's change is kept, and goes with the rest */
      const { before } = await checkoutVersion(root, first);
      assert.ok(before);
      heard(root, ['a.txt', 'b.txt', 'later.txt']);
      assert.ok(!readdirSync(root).includes('later.txt'));
      /* a file of the person's own that is discarded, too */
      writeFileSync(join(root, 'title.html'), edit(LINES, 1, 'person 1'));
      await discardChanges(root);
      heard(root, ['title.html']);
    });
    assert.deepEqual([kept.files, kept.own], [0, [{ path: 'b.txt', as: 'none' }, { path: 'later.txt', as: 'none' }]]);
  } finally {
    journal.close();
    rmSync(root, { recursive: true, force: true });
  }
});

test('two turns at once, each undone alone: the other\'s writes stay', async () => {
  const root = project();
  const { journal, heard, clock } = journalOn();
  try {
    /* t2 starts and runs on past t1's end */
    await journal.start(root, 't2');
    const one = edit(LINES, 1, 'one 1');
    const kept = await runTurn(root, 't1', journal, async () => {
      journal.touch(root, 't1', ['a.txt']);
      journal.touch(root, 't2', ['b.txt', 'title.html']);
      clock.t += 100;
      writeFileSync(join(root, 'a.txt'), one);
      writeFileSync(join(root, 'b.txt'), edit(LINES, 1, 'two 1'));
      writeFileSync(join(root, 'title.html'), edit(LINES, 3, 'two 3'));
      heard(root, ['a.txt', 'b.txt', 'title.html']);
    });
    assert.equal(kept.files, 1);
    assert.deepEqual(kept.own.map((o) => [o.path, o.as]), [['b.txt', 'none'], ['title.html', 'none']]);
    await undoTurn(root, 't1');
    assert.equal(readFileSync(join(root, 'a.txt'), 'utf8'), LINES, 't1\'s write taken back');
    assert.equal(readFileSync(join(root, 'b.txt'), 'utf8'), edit(LINES, 1, 'two 1'), 't2\'s stays');
    assert.equal(readFileSync(join(root, 'title.html'), 'utf8'), edit(LINES, 3, 'two 3'));
    journal.end(root, 't2');
  } finally {
    journal.close();
    rmSync(root, { recursive: true, force: true });
  }
});

test('a turn the journal does not know is kept whole, as before', async () => {
  const root = project();
  const { journal } = journalOn();
  try {
    assert.deepEqual(await journal.own(root, 'nobody', 'a.txt'), { as: 'all' });
    assert.equal(journal.running(root), false);
  } finally {
    journal.close();
    rmSync(root, { recursive: true, force: true });
  }
});
