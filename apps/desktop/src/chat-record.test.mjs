import assert from 'node:assert/strict';
import { registerHooks } from 'node:module';
import { test } from 'node:test';

/* The chat's own record of a project (chat/src/lib/chat-store.ts), run with the app's side replaced: what it reads,
   what it writes. A record that could not be read is never written, and every change is made to the one list it holds
   (River, 2026-12-05: a person's chat history went missing now and then). */
const chatSrc = new URL('../chat/src/', import.meta.url);
/* one bridge module for every import of the store (a data: module is read once): it reads the test's app as it is asked */
registerHooks({
  resolve(specifier, context, nextResolve) {
    if (specifier === '../app-bridge' || specifier === '@/app-bridge') return { url: `data:text/javascript,${encodeURIComponent('export const app = new Proxy({}, { get: (_, key) => globalThis.chatRecordTestApp[key] });')}`, shortCircuit: true };
    if (specifier.startsWith('@/')) return { url: new URL(`${specifier.slice(2)}.ts`, chatSrc).href, shortCircuit: true };
    return nextResolve(specifier, context);
  },
});

let serial = 0;
const settle = (ms = 200) => new Promise((done) => setTimeout(done, ms));

async function harness(t, { fails = 0 } = {}) {
  const disk = { sessions: [{ id: 'old1', title: 'A', createdAt: 'x', updatedAt: 'x', turns: 4 }, { id: 'old2', title: 'B', createdAt: 'x', updatedAt: 'x', turns: 2 }], last: 'old1', turns: [] };
  const writes = [];
  let failing = fails;
  globalThis.chatRecordTestApp = { chat: {
    load: async () => { if (failing > 0) { failing -= 1; throw new Error("Error invoking remote method 'desktop:chat:load': Error: not a project of Studio's"); } return structuredClone(disk); },
    saveSessions: async (_project, sessions, last) => { writes.push({ sessions: sessions.map((s) => s.id), last }); },
    saveTurn: async (_project, turn, items) => { writes.push({ turn, items }); },
  } };
  t.after(() => { delete globalThis.chatRecordTestApp; });
  const store = await import(`../chat/src/lib/chat-store.ts?test=${serial++}`);
  return { store, writes, disk, failNext: (n) => { failing = n; } };
}

test('a record read: every change is made to its one list, so none the record had is left out of what is written', async (t) => {
  const { store, writes } = await harness(t);
  await store.openProjectChat('/p', 'id1');
  assert.deepEqual(store.chatSessions('/p').map((s) => s.id), ['old1', 'old2']);
  store.updateChatSessions('/p', (list) => [{ id: 'new', title: '', createdAt: 'y', updatedAt: 'y', turns: 1 }, ...list]);
  await settle();
  store.updateChatSessions('/p', (list) => list.map((s) => (s.id === 'new' ? { ...s, title: 'hello' } : s)));
  await settle();
  assert.deepEqual(writes.map((w) => w.sessions), [['new', 'old1', 'old2'], ['new', 'old1', 'old2']]);
  const before = store.chatSessions('/p');
  store.updateChatSessions('/p', (list) => list);
  await settle();
  assert.equal(store.chatSessions('/p'), before, 'the same list back: nothing changed');
  assert.equal(writes.length, 2, 'and nothing written');
});

test('a record that cannot be read is asked again once, then said; nothing is written for it until it is read', async (t) => {
  const { store, writes, failNext } = await harness(t, { fails: 2 });
  await store.openProjectChat('/p', 'id1');
  assert.deepEqual(store.chatSessions('/p'), [], 'not read: no list');
  store.updateChatSessions('/p', (list) => [{ id: 'new', title: '', createdAt: 'y', updatedAt: 'y', turns: 1 }, ...list]);
  store.setLastSession('/p', 'new');
  await settle();
  assert.deepEqual(writes, [], 'a list made before the record was read is never written over it');
  /* read again (the chat's Retry): it is the record on disk, not what was made meanwhile */
  failNext(0);
  await store.openProjectChat('/p', 'id1');
  assert.deepEqual(store.chatSessions('/p').map((s) => s.id), ['old1', 'old2']);
});

test('a record that could not be read once and is read a moment later is shown as it is', async (t) => {
  const { store } = await harness(t, { fails: 1 });
  await store.openProjectChat('/p', 'id1');
  assert.deepEqual(store.chatSessions('/p').map((s) => s.id), ['old1', 'old2']);
});

test('another project in the folder: a change still waiting to be written for the one before is not written', async (t) => {
  const { store, writes } = await harness(t);
  await store.openProjectChat('/p', 'id1');
  store.setLastSession('/p', 'old2');
  const reading = store.openProjectChat('/p', 'id2');
  await settle();
  await reading;
  assert.deepEqual(writes, [], 'nothing written between the two reads');
  assert.deepEqual(store.chatSessions('/p').map((s) => s.id), ['old1', 'old2']);
});

test('a malformed row leaves the prompt, the rest of the reply and the original record available', async (t) => {
  const { store, writes, disk } = await harness(t);
  const reply = { id: 'text:1', kind: 'text', text: 'Here is the cut.' };
  const old = { kind: 'text', text: 'An earlier reply without an id.' };
  const turn = { id: 'local:1', sessionId: 'old1', prompt: 'Show it' };
  const bad = { turn, items: [null, reply, { id: 'plan', kind: 'plan', plan: [null] }, old, { kind: 'text', text: {} }] };
  const good = { turn: { ...turn, id: 'local:2' }, items: [reply] };
  disk.turns = [null, {}, { turn: { id: 3 }, items: [] }, bad, good];
  await store.openProjectChat('/p', 'id1');
  const [first, second] = store.chatTurns('/p');
  assert.deepEqual(store.readableTranscript(first.items), [reply, { ...old, id: 'saved:3' }]);
  assert.deepEqual(store.readableTranscript([null]), []);
  assert.equal(store.readableTranscript(second.items), second.items, 'valid rows keep their identities');
  assert.deepEqual(store.chatTurns('/p'), [bad, good], 'undo and fork still see the originals');
  assert.deepEqual(writes, []);
});

test('multiple timelines ignore bad file changes and still mark the last changed timeline', async () => {
  const { partsLastChanged } = await import('../chat/src/lib/part-tabs.ts');
  const tabs = [{ file: 'one.html' }, { file: 'two.html' }];
  const turns = [
    { fileChanges: [null, { path: 'two.html' }] },
    { fileChanges: [{ path: 'one.html' }], changesUndone: true },
    { fileChanges: [null, {}, { path: 2 }] },
    { fileChanges: 'one.html' },
  ];
  assert.deepEqual(partsLastChanged(null, turns), []);
  assert.deepEqual(partsLastChanged({ tabs }, turns), [tabs[1]]);
});

test('a message is for the timeline its conversation is at in Studio, and for the one seen in Chat', async () => {
  const { partsMeant } = await import('../chat/src/lib/part-tabs.ts');
  const parts = { shown: 'b', tabs: [{ id: 'a', aim: 'held' }, { id: 'b' }] };
  assert.deepEqual(partsMeant(parts, false), ['a']);
  assert.deepEqual(partsMeant(parts, true), ['b']);
  assert.deepEqual(partsMeant(null, true), [], 'one timeline alone: nothing to say');
});
