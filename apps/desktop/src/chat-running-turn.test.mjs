// A running turn's transcript is saved every few seconds as it grows (App.tsx): the chat's IPC keeps it off the
// window's thread, so those snapshots do not hold the window, and the finished record still waits for the last one.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import fs, { chmodSync, mkdirSync, mkdtempSync, readFileSync, rmSync, truncateSync, writeFileSync } from 'node:fs';
import { syncBuiltinESMExports } from 'node:module';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { registerChatIpc } from './chat-ipc.mjs';

const cannotWrite = process.platform === 'win32' || process.getuid?.() === 0;

function chatIpc(dir) {
  const handlers = new Map();
  const logged = [];
  registerChatIpc({ handle: (channel, fn) => handlers.set(channel, fn) }, {
    trusted: () => true, projects: async () => [dir], dataDir: join(dir, '.app'), reveal: () => {}, trash: async () => {}, tell: () => {},
    log: (line) => logged.push(line), turns: { keep: async () => {}, undo: async () => {}, list: async () => [] },
  });
  return { invoke: (channel, opts) => handlers.get(channel)({}, opts), logged };
}

test('a running turn is kept without holding the window; its finished record waits for it and is what stays', async () => {
  const dir = mkdtempSync(join(tmpdir(), 'of-chat-running-'));
  try {
    const { invoke, logged } = chatIpc(dir);
    const file = join(dir, '.openfilm', 'chat', 'turns', 'local-live.json');
    const text = 'x'.repeat(4 * 1024 * 1024);
    let ticked = false;
    const timer = setTimeout(() => { ticked = true; }, 0);
    let running;
    try {
      running = invoke('desktop:chat:turn', { project: dir, turn: { id: 'local:live', status: 'generating' }, items: [{ id: 'text:1', kind: 'text', text, pending: true }] });
      await new Promise((done) => setImmediate(done));
      /* the turn settles while its snapshot is still being written */
      const finishing = invoke('desktop:chat:turn', { project: dir, turn: { id: 'local:live', status: 'ready' }, items: [] });
      await Promise.all([running, finishing]);
    } finally { clearTimeout(timer); }
    assert.equal(ticked, true, 'the event loop ran while the running snapshot was written');
    const kept = JSON.parse(readFileSync(file, 'utf8'));
    assert.deepEqual([kept.turn.status, kept.items], ['ready', []], 'the finished record took the place of the running snapshot');
    assert.deepEqual(logged, [], 'nothing went wrong');
  } finally { rmSync(dir, { recursive: true, force: true }); }
});

test('a running snapshot the disk refuses is said, and the finished turn is written once the disk takes it again', { skip: cannotWrite }, async () => {
  const dir = mkdtempSync(join(tmpdir(), 'of-chat-running-'));
  const turns = join(dir, '.openfilm', 'chat', 'turns');
  mkdirSync(turns, { recursive: true });
  try {
    const { invoke, logged } = chatIpc(dir);
    const file = join(turns, 'local-live.json');
    chmodSync(turns, 0o555);
    await assert.rejects(() => invoke('desktop:chat:turn', {
      project: dir, turn: { id: 'local:live', status: 'generating' }, items: [{ id: 'text:1', kind: 'text', text: 'x', pending: true }],
    }));
    assert.ok(logged.some((line) => line.startsWith('desktop:chat:turn:')), 'the refused snapshot is said in the log');
    chmodSync(turns, 0o755);
    await invoke('desktop:chat:turn', { project: dir, turn: { id: 'local:live', status: 'ready' }, items: [] });
    assert.equal(JSON.parse(readFileSync(file, 'utf8')).turn.status, 'ready', 'the finished turn is written after the disk recovers');
  } finally {
    try { chmodSync(turns, 0o755); } catch { /* already gone */ }
    rmSync(dir, { recursive: true, force: true });
  }
});

test('a temporary file disappearing mid-scan never discards Undo for a film edit', async () => {
  const dir = mkdtempSync(join(tmpdir(), 'of-chat-undo-'));
  const { stat } = fs.promises;
  try {
    const { invoke } = chatIpc(dir);
    const opts = { project: dir, turnId: 'local:edit' };
    const film = join(dir, 'film.html');
    const temp = join(dir, 'z-export.tmp');
    writeFileSync(film, 'before');
    writeFileSync(temp, 'working');
    fs.promises.stat = async (path, ...args) => {
      if (path === temp) rmSync(temp);
      return stat(path, ...args);
    };
    syncBuiltinESMExports();
    await invoke('desktop:chat:snapshot', opts);
    assert.equal(await invoke('desktop:chat:handoff-digest', opts), null);
    fs.promises.stat = stat;
    syncBuiltinESMExports();
    writeFileSync(film, 'after');
    writeFileSync(temp, 'new temporary file at the same path');
    const found = await invoke('desktop:chat:changes', opts);
    assert.equal(found.undoable, true);
    assert.deepEqual(found.files.map(file => file.path), ['film.html']);
    assert.equal(readFileSync(join(dir, '.openfilm/cache/turn-files/local-edit/film.html'), 'utf8'), 'before');
  } finally {
    fs.promises.stat = stat;
    syncBuiltinESMExports();
    rmSync(dir, { recursive: true, force: true });
  }
});

test('handoff verification skips large projects before opening any media and Stop interrupts a read', async () => {
  const dir = mkdtempSync(join(tmpdir(), 'of-chat-handoff-'));
  const { createReadStream } = fs;
  try {
    const { invoke } = chatIpc(dir);
    const opts = { project: dir, turnId: 'local:handoff' };
    const files = ['a.mov', 'b.mov', 'c.mov'].map(name => join(dir, name));
    const size = 16 * 1024 * 1024;
    for (const path of files) { writeFileSync(path, ''); truncateSync(path, size); }
    const opened = [];
    fs.createReadStream = (...args) => {
      const stream = createReadStream(...args);
      opened.push(stream);
      stream.once('data', () => { void invoke('desktop:chat:cancel-handoff-digest', opts); });
      return stream;
    };
    syncBuiltinESMExports();
    await invoke('desktop:chat:snapshot', opts);
    assert.equal(await invoke('desktop:chat:handoff-digest', opts), null);
    assert.equal(opened.length, 0);
    rmSync(files[2]);
    assert.equal(await invoke('desktop:chat:handoff-digest', { ...opts, fresh: true }), null);
    assert.equal(opened.length, 1);
    assert.ok(opened[0].bytesRead > 0 && opened[0].bytesRead < size);
    assert.ok(opened[0].destroyed);
    fs.createReadStream = createReadStream;
    syncBuiltinESMExports();
    truncateSync(files[0], 100);
    assert.ok(await invoke('desktop:chat:handoff-digest', { ...opts, fresh: true }), 'a later check works');
  } finally {
    fs.createReadStream = createReadStream;
    syncBuiltinESMExports();
    rmSync(dir, { recursive: true, force: true });
  }
});
