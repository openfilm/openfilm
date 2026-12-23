import { test } from 'node:test';
import assert from 'node:assert/strict';
import { mkdtempSync, readFileSync, readdirSync, rmSync, statSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { createChatDrafts } from './chat-drafts.mjs';

function temp(t) {
  const directory = mkdtempSync(join(tmpdir(), 'of-chat-drafts-'));
  t.after(() => rmSync(directory, { recursive: true, force: true }));
  return directory;
}

const empty = { last: null, drafts: [] };
const draft = (text) => ({ text, quotes: [], references: [], attachments: [] });

test('switching and quitting immediately keeps the latest text, quotes and pill metadata per conversation', (t) => {
  const dir = temp(t);
  const store = createChatDrafts(dir);
  const a = { ...draft('  分镜\n第二行  '), references: [{ id: 'r1', target: { kind: 'clip' } }, { id: 'a1' }],
    attachments: [{ id: 'a1', path: 'cover.png' }] };
  const b = { ...draft(''), quotes: [{ id: 'q1', anchors: [{ quotedText: 'answer' }], comment: 'change it' }] };
  store.select('project', 'new');
  store.write('project', 'new', { text: 'early' });
  store.write('project', 'new', a);
  store.select('project', 'existing');
  store.write('project', 'existing', b);
  const expected = { last: 'existing', drafts: [{ id: 'new', data: a }, { id: 'existing', data: b }] };
  const snapshot = store.read('project');
  assert.deepEqual(snapshot, expected);
  snapshot.drafts[0].data.references[0].target.kind = 'other';
  assert.deepEqual(store.read('project'), expected);
  assert.deepEqual(store.list('project'), { last: 'existing', ids: ['new', 'existing'] });
  for (let i = 0; i < 20; i++) assert.deepEqual(store.list('other' + i), { last: null, ids: [] });
  assert.deepEqual(readdirSync(dir), []);
  assert.equal(store.flush(), true);
  const restart = createChatDrafts(dir);
  assert.deepEqual(restart.list('project'), { last: 'existing', ids: ['new', 'existing'] });
  assert.deepEqual(restart.read('project'), expected);
  restart.select('project', 'blank');
  restart.flush();
  assert.deepEqual(createChatDrafts(dir).read('project'), { ...expected, last: null });
});

test('clear and send remove only the targeted draft and never resurrect a stale selection', (t) => {
  const dir = temp(t);
  const store = createChatDrafts(dir);
  store.write('p', 'a', { text: 'A' });
  store.write('p', 'b', { text: 'B' });
  store.select('p', 'a');
  store.flush();
  store.write('p', 'a', { text: ' \n ', references: [{ id: 'stale' }] });
  store.flush();
  assert.deepEqual(createChatDrafts(dir).read('p'), { last: null, drafts: [{ id: 'b', data: draft('B') }] });
  store.write('p', 'b', null);
  store.flush();
  assert.deepEqual(createChatDrafts(dir).read('p'), empty);
  assert.deepEqual(readdirSync(dir), []);
});

test('rapid edits use a single delayed private write, with the supplied safe storage codec', (t) => {
  t.mock.timers.enable({ apis: ['setTimeout'] });
  const dir = temp(t);
  let writes = 0;
  const codec = {
    seal(text) { writes++; return Buffer.from(text).reverse(); },
    unseal(bytes) { return bytes.reverse().toString(); },
  };
  const store = createChatDrafts(dir, codec);
  for (let i = 0; i < 20; i++) {
    store.write('../project', '../session', { text: 'private text ' + i });
    t.mock.timers.tick(50);
  }
  assert.equal(writes, 0);
  t.mock.timers.tick(1000);
  store.flush();
  assert.equal(writes, 1);
  const files = readdirSync(dir);
  assert.equal(files.length, 1);
  assert.match(files[0], /^[a-f0-9]{64}\.drafts$/);
  const file = join(dir, files[0]);
  assert.equal(readFileSync(file).includes('private text'), false);
  if (process.platform !== 'win32') assert.equal(statSync(file).mode & 0o077, 0);
  const restart = createChatDrafts(dir, codec);
  assert.equal(restart.read('../project').drafts[0].data.text, 'private text 19');
  assert.deepEqual(restart.read('project'), empty);
});

test('uninterrupted typing still reaches disk within two seconds', (t) => {
  t.mock.timers.enable({ apis: ['setTimeout'] });
  const dir = temp(t);
  const store = createChatDrafts(dir);
  for (let i = 0; i < 20; i++) {
    store.write('p', 'a', { text: 'line ' + i });
    t.mock.timers.tick(100);
  }
  assert.equal(createChatDrafts(dir).read('p').drafts[0].data.text, 'line 19');
});

test('opening many projects saves pending changes before evicting and isolates equal session IDs', (t) => {
  const dir = temp(t);
  const store = createChatDrafts(dir);
  for (let i = 0; i < 12; i++) {
    store.select('p' + i, 'same');
    store.write('p' + i, 'same', { text: 'draft ' + i });
  }
  assert.equal(createChatDrafts(dir).read('p0').drafts[0].data.text, 'draft 0');
  store.flush();
  for (let i = 0; i < 12; i++) {
    assert.deepEqual(store.read('p' + i), { last: 'same', drafts: [{ id: 'same', data: draft('draft ' + i) }] });
  }
});

test('an unreadable or newer file survives edits, and sparse older records load alongside malformed entries', (t) => {
  const dir = temp(t);
  const errors = [];
  const store = createChatDrafts(dir, { onError: (code) => errors.push(code) });
  store.write('p', 'a', { text: 'private' });
  store.flush();
  const file = join(dir, readdirSync(dir)[0]);
  for (const raw of ['{"private"', '{"version":2,"drafts":[]}']) {
    writeFileSync(file, raw);
    const restart = createChatDrafts(dir, { onError: (code) => errors.push(code) });
    assert.deepEqual(restart.read('p'), { ...empty, failed: true });
    assert.equal(restart.write('p', 'a', { text: 'replacement' }), false);
    restart.flush();
    assert.equal(readFileSync(file, 'utf8'), raw);
  }
  assert.deepEqual(errors, Array(4).fill('unreadable'));
  writeFileSync(file, JSON.stringify({ last: 'a', drafts: [null, { id: 5 }, { id: 'b', data: { text: 1 } },
    { id: 'a', data: { text: 'old', quotes: 'bad', references: [null] } }] }));
  assert.deepEqual(createChatDrafts(dir).read('p'), { last: 'a', drafts: [{ id: 'a', data: draft('old') }] });
});

test('malformed and oversized updates preserve the last good draft, a failed flush can be retried', (t) => {
  const dir = temp(t);
  let locked = false;
  const errors = [];
  const store = createChatDrafts(dir, {
    seal(text) {
      if (locked) throw new Error('private reason');
      return Buffer.from(text);
    },
    onError: (code, projectId) => errors.push([code, projectId]),
  });
  store.write('p', 'id', { text: 'old' });
  store.flush();
  assert.equal(store.write('p', 'id', { text: 'x'.repeat(5 * 1024 * 1024) }), false);
  assert.equal(store.write('p', 'id', undefined), false);
  assert.equal(store.read('p').drafts[0].data.text, 'old');
  store.write('p', 'id', { text: 'new' });
  locked = true;
  assert.equal(store.flush(), false);
  assert.equal(createChatDrafts(dir).read('p').drafts[0].data.text, 'old');
  locked = false;
  assert.equal(store.flush(), true);
  assert.equal(createChatDrafts(dir).read('p').drafts[0].data.text, 'new');
  assert.deepEqual(errors, [['too-large', 'p'], ['write-failed', 'p']]);
});
