import { test } from 'node:test';
import assert from 'node:assert/strict';
import { appendFileSync, chmodSync, existsSync, mkdirSync, mkdtempSync, readFileSync, readdirSync, rmSync, statSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join, relative } from 'node:path';
import { agentSessionsDir, attachmentsDir, chatDir, conversationFiles, deleteConversation, describePaths, dropSession, flushRunningTurn, keepSessions, loadChat, logsDir, openLog, readLog, readSessions, refsDir, saveAttachment, saveRefImage, saveRunningTurn, saveSessions, saveTurn, unsavedTurns, writeModelLog } from './chat-store.mjs';

const project = () => mkdtempSync(join(tmpdir(), 'of-chat-'));
const turn = (id, createdAt) => ({ turn: { id, createdAt, sessionId: 's1', prompt: id }, items: [{ kind: 'text', text: id }] });
/** a turn's log is written through a stream: wait until what a reader needs is on disk (a slow runner needs more than a fixed pause) */
async function until(fn, ok) {
  for (let i = 0; i < 500; i += 1) {
    const value = fn();
    if (ok(value)) return value;
    await new Promise((done) => setTimeout(done, 10));
  }
  return fn();
}
const logOnDisk = (dir, id, lines = 1) => until(() => readLog(dir, id), (read) => Boolean(read && read.events.length >= lines));

test('a project with no chat yet has none; what is saved comes back, the turns in the order they were asked', () => {
  const dir = project();
  assert.deepEqual(loadChat(dir), { sessions: [], last: null, turns: [] });
  saveSessions(dir, { sessions: [{ id: 's1', title: 'One', createdAt: '2026-10-07T00:00:00Z' }], last: 's1' });
  saveTurn(dir, turn('t2', '2026-10-07T00:00:02Z'));
  saveTurn(dir, turn('t1', '2026-10-07T00:00:01Z'));
  const chat = loadChat(dir);
  assert.equal(chat.last, 's1');
  assert.deepEqual(chat.sessions.map((s) => s.id), ['s1']);
  assert.deepEqual(chat.turns.map((t) => t.turn.id), ['t1', 't2']);
  saveTurn(dir, { ...turn('t1', '2026-10-07T00:00:01Z'), items: [] });
  assert.deepEqual(loadChat(dir).turns.find((t) => t.turn.id === 't1').items, [], 'a turn saved again replaces itself');
});

test('an old message queue stays on disk when the conversation is loaded', () => {
  const dir = project();
  saveSessions(dir, { sessions: [], last: null });
  const file = join(chatDir(dir), 'queue.json');
  const contents = JSON.stringify([{ id: 'local:old', sessionId: 's1', instruction: 'Unsent message' }]);
  writeFileSync(file, contents);
  assert.deepEqual(loadChat(dir), { sessions: [], last: null, turns: [] });
  assert.equal(readFileSync(file, 'utf8'), contents);
});

test('a turn is written to its log as it happens and read back, a broken last line left out', async () => {
  const dir = project();
  const log = openLog(dir, 't1');
  log.write('prompt', { text: 'hello' });
  log.write('update', { update: { sessionUpdate: 'agent_message_chunk', content: { type: 'text', text: 'hi' } } });
  log.write('done', { ok: true, stopReason: 'end_turn' });
  log.end();
  await logOnDisk(dir, 't1', 3);
  appendFileSync(join(logsDir(dir), 't1.jsonl'), '{"t":1,"kind":"upd');
  const read = readLog(dir, 't1');
  assert.deepEqual(read.events.map((e) => e.kind), ['prompt', 'update', 'done']);
  assert.ok(read.events.every((e) => typeof e.t === 'number'));
  assert.equal(read.cut, false);
});

test('a local turn\'s id (local:…) names a file any system allows', async () => {
  const dir = project();
  saveTurn(dir, turn('local:abc123', '2026-10-07T00:00:00Z'));
  const log = openLog(dir, 'local:abc123');
  log.write('prompt', {});
  log.end();
  const read = await logOnDisk(dir, 'local:abc123');
  assert.deepEqual(loadChat(dir).turns.map((t) => t.turn.id), ['local:abc123']);
  assert.ok(read.file.endsWith('local-abc123.jsonl'));
});

test('ids that are not ids name no file', () => {
  const dir = project();
  assert.throws(() => saveTurn(dir, turn('../escape', 'x')));
  assert.equal(readLog(dir, '../../etc/passwd'), null);
  const log = openLog(dir, 'a/b');
  log.write('prompt', {});
  log.end();
  assert.equal(readLog(dir, 'a'), null);
});

test('sessions are written whole, never half', () => {
  const dir = project();
  saveSessions(dir, { sessions: [{ id: 's1', createdAt: 'x' }], last: null });
  const text = readFileSync(join(chatDir(dir), 'sessions.json'), 'utf8');
  assert.equal(JSON.parse(text).version, 1);
});

test('a turn\'s model requests are kept beside its log and read back with it', async () => {
  const dir = project();
  const log = openLog(dir, 'local:m1', () => {}, '.model');
  log.write('call', { startedAt: 1, ms: 2, prefix: 0, messages: [{ role: 'user', content: 'hi' }], params: { model: 'm' }, response: null, error: null });
  log.end();
  assert.equal(readLog(dir, 'local:m1'), null, 'no log of its own, nothing to show');
  const events = openLog(dir, 'local:m1');
  events.write('prompt', { text: 'hi' });
  events.end();
  const read = await until(() => readLog(dir, 'local:m1'), (r) => Boolean(r && r.events.length >= 1 && r.calls.length >= 1));
  assert.deepEqual(read.calls.map((c) => c.messages[0].content), ['hi']);
  assert.ok(read.file.endsWith('local-m1.jsonl'));
});

test('a reference\'s picture is kept as .openfilm/refs/<turn>-<n>.jpg, and nothing but a JPEG under a name made here', () => {
  const dir = project();
  const jpeg = new Uint8Array([0xff, 0xd8, 0xff, 0xe0, 1, 2, 3]);
  assert.deepEqual(saveRefImage(dir, 'local:abc123', 2, jpeg), { path: '.openfilm/refs/local-abc123-2.jpg' });
  assert.deepEqual([...readFileSync(join(refsDir(dir), 'local-abc123-2.jpg'))], [...jpeg]);
  assert.equal(saveRefImage(dir, 'local:abc123', 3, jpeg.buffer).path, '.openfilm/refs/local-abc123-3.jpg');
  assert.throws(() => saveRefImage(dir, '../../etc', 1, jpeg), /not a turn/);
  assert.throws(() => saveRefImage(dir, 'local:a/b', 1, jpeg), /not a turn/);
  assert.throws(() => saveRefImage(dir, 'local:abc', 0, jpeg), /reference number/);
  assert.throws(() => saveRefImage(dir, 'local:abc', 1.5, jpeg), /reference number/);
  assert.throws(() => saveRefImage(dir, 'local:abc', 1, new Uint8Array([0x89, 0x50, 0x4e, 0x47])), /not a JPEG/);
  assert.throws(() => saveRefImage(dir, 'local:abc', 1, 'not bytes'), /not a picture/);
});

test('a pasted file is kept in .openfilm/attachments under its own name, cleaned, and never anywhere else', () => {
  const dir = project();
  const bytes = new Uint8Array([1, 2, 3]);
  assert.deepEqual(saveAttachment(dir, 'image.png', bytes), { path: '.openfilm/attachments/image.png' });
  assert.deepEqual([...readFileSync(join(attachmentsDir(dir), 'image.png'))], [1, 2, 3]);
  assert.equal(saveAttachment(dir, 'image.png', bytes.buffer).path, '.openfilm/attachments/image 2.png', 'a name already there is not written over');
  assert.equal(saveAttachment(dir, 'image.png', bytes).path, '.openfilm/attachments/image 3.png');
  assert.equal(saveAttachment(dir, '../../etc/passwd', bytes).path, '.openfilm/attachments/passwd');
  assert.equal(saveAttachment(dir, '..\\..\\win.ini', bytes).path, '.openfilm/attachments/win.ini');
  assert.equal(saveAttachment(dir, '.hidden', bytes).path, '.openfilm/attachments/hidden');
  assert.equal(saveAttachment(dir, '', bytes).path, '.openfilm/attachments/file');
  assert.throws(() => saveAttachment(dir, 'empty.txt', new Uint8Array()), /empty/);
  assert.throws(() => saveAttachment(dir, 'x.txt', 'not bytes'), /empty/);
});

test('a path dragged in is said to be a file (with its size) or a folder, where it is; one not there is said so', () => {
  const dir = project();
  const folder = join(dir, 'Footage');
  mkdirSync(folder);
  const clip = join(folder, 'a.mp4');
  writeFileSync(clip, 'abcd');
  assert.deepEqual(describePaths([clip, folder, join(dir, 'gone.mp4'), 'relative.mp4', 7]), [
    { path: clip, folder: false, size: 4 },
    { path: folder, folder: true },
    { path: join(dir, 'gone.mp4'), error: 'That file is not there any more.' },
    { path: 'relative.mp4', error: 'That is not a file.' },
    { path: '7', error: 'That is not a file.' },
  ]);
  assert.deepEqual(describePaths('not a list'), []);
});

test('a log read again from where a read stopped gives only what was written after; nothing new, nothing read', async () => {
  const dir = project();
  const log = openLog(dir, 't2');
  log.write('prompt', { text: 'hello' });
  const first = await logOnDisk(dir, 't2', 1);
  assert.equal(first.whole, true);
  assert.deepEqual(readLog(dir, 't2', { since: first.at }), { same: true });
  log.write('update', { update: { sessionUpdate: 'agent_message_chunk', content: { type: 'text', text: 'hi' } } });
  log.write('done', { ok: true });
  log.end();
  const second = await until(() => readLog(dir, 't2', { since: first.at }), (r) => Boolean(r && !r.same && r.events.length >= 2));
  assert.equal(second.whole, false);
  assert.deepEqual(second.events.map((e) => e.kind), ['update', 'done'], 'only what came after');
  /* a line being written waits for the next read, whole */
  const file = join(logsDir(dir), 't2.jsonl');
  appendFileSync(file, '{"t":9,"kind":"ex');
  const half = readLog(dir, 't2', { since: second.at });
  assert.deepEqual(half.events, []);
  assert.equal(half.at.events, second.at.events, 'the half line is not passed');
  appendFileSync(file, 'it"}\n');
  assert.deepEqual(readLog(dir, 't2', { since: half.at }).events.map((e) => e.kind), ['exit']);
});

test('a long log is read as its first line and its end; a reader far behind is given it so again', () => {
  const dir = project();
  mkdirSync(logsDir(dir), { recursive: true });
  const file = join(logsDir(dir), 'local-long.jsonl');
  const filler = 'x'.repeat(200);
  const lines = [JSON.stringify({ t: 0, kind: 'prompt', text: 'go' })];
  for (let i = 1; i <= 60_000; i += 1) lines.push(JSON.stringify({ t: i, kind: 'update', update: { sessionUpdate: 'agent_thought_chunk', content: { type: 'text', text: `${i} ${filler}` } } }));
  lines.push(JSON.stringify({ t: 60_001, kind: 'done', ok: true }));
  writeFileSync(file, `${lines.join('\n')}\n`);
  const size = statSync(file).size;
  assert.ok(size > 12 * 1024 * 1024);

  const read = readLog(dir, 'local:long');
  assert.equal(read.cut, true);
  assert.equal(read.events[0].kind, 'prompt', 'the prompt, from the first line');
  assert.equal(read.events.at(-1).kind, 'done', 'how it ended, from the end');
  assert.ok(read.events.length < 45_000, `only the end is read: ${read.events.length}`);
  const ts = read.events.slice(1).map((e) => e.t);
  assert.ok(ts.every((t, i) => i === 0 || t === ts[i - 1] + 1), 'the end, whole lines in order, none broken');
  assert.equal(read.at.events, size);

  const behind = readLog(dir, 'local:long', { since: { events: 100, calls: 0, callsFile: 0 } });
  assert.equal(behind.whole, true, 'too far behind: started over');
  assert.equal(behind.events[0].kind, 'prompt');
  assert.equal(behind.events.length, read.events.length);
});

test('a log from before pictures were kept as files is read whole: its pictures\' bytes do not crowd out its events', () => {
  const dir = project();
  mkdirSync(logsDir(dir), { recursive: true });
  const picture = Buffer.alloc(768 * 1024, 3).toString('base64');
  const lines = [JSON.stringify({ t: 0, kind: 'prompt', text: 'go' })];
  for (let i = 1; i <= 3000; i += 1) {
    lines.push(JSON.stringify(i % 100 === 0
      ? { t: i, kind: 'update', update: { sessionUpdate: 'tool_call_update', toolCallId: `c${i}`, content: [{ type: 'content', content: { type: 'image', mimeType: 'image/png', data: picture } }] } }
      : { t: i, kind: 'update', update: { sessionUpdate: 'agent_thought_chunk', content: { type: 'text', text: `${i} ` } } }));
  }
  writeFileSync(join(logsDir(dir), 'local-old.jsonl'), `${lines.join('\n')}\n`);
  assert.ok(statSync(join(logsDir(dir), 'local-old.jsonl')).size > 30 * 1024 * 1024);
  const read = readLog(dir, 'local:old');
  assert.equal(read.cut, false);
  assert.equal(read.events.length, 3001, 'every event');
  assert.deepEqual(read.events[100].update.content[0].content, { type: 'image', mimeType: 'image/png', bytes: 768 * 1024 });
});

test('a log keeps a picture as a file and cuts a very long text; past its most it keeps no more of the agent\'s updates', async () => {
  const dir = project();
  const data = Buffer.alloc(300 * 1024, 7).toString('base64');
  const log = openLog(dir, 'local:big');
  log.write('prompt', { text: 'look' });
  log.write('update', { update: { sessionUpdate: 'tool_call_update', toolCallId: 'c1', status: 'completed', content: [{ type: 'content', content: { type: 'image', mimeType: 'image/png', data } }] } });
  log.write('update', { update: { sessionUpdate: 'tool_call_update', toolCallId: 'c2', rawOutput: 'y'.repeat(2 * 1024 * 1024) } });
  /* past 32 MB: more updates are counted, not kept; the turn's own end is */
  const chunk = 'z'.repeat(900 * 1024);
  for (let i = 0; i < 40; i += 1) log.write('update', { update: { sessionUpdate: 'agent_thought_chunk', content: { type: 'text', text: chunk } } });
  log.write('done', { ok: true });
  log.end();
  const file = join(logsDir(dir), 'local-big.jsonl');
  await until(() => readLog(dir, 'local:big'), (r) => Boolean(r?.events.some((e) => e.kind === 'done') && r.events.at(-1).kind === 'cut'));
  /* the file itself, line by line (a reader is given only its end) */
  const read = { events: readFileSync(file, 'utf8').trim().split('\n').map((line) => JSON.parse(line)) };

  const picture = read.events[1].update.content[0].content;
  assert.equal(picture.data, undefined, 'no bytes in the line');
  assert.equal(picture.bytes, 300 * 1024);
  assert.match(picture.file, /^\.openfilm\/logs\/images\/[0-9a-f]{40}\.png$/);
  assert.ok(existsSync(join(dir, picture.file)));
  const long = read.events[2].update.rawOutput;
  assert.ok(long.length < 70 * 1024 && long.endsWith('more characters not kept]'), 'a 2 MB text cut');

  assert.ok(statSync(file).size <= 32 * 1024 * 1024 + 4096, `bounded: ${statSync(file).size}`);
  const kinds = read.events.map((e) => e.kind);
  assert.equal(kinds.filter((k) => k === 'cut').length, 2, 'where it stopped keeping updates, and as it ended how many');
  assert.ok(kinds.indexOf('done') > kinds.indexOf('cut'), 'the end kept after the cut');
  const thoughts = kinds.filter((k) => k === 'update').length - 2;
  assert.equal(read.events.at(-1).dropped, 40 - thoughts);
});

test('a model log is read without its pictures\' bytes, again only what is new, and whole once written again', async () => {
  const dir = project();
  const events = openLog(dir, 'local:m2');
  events.write('prompt', { text: 'hi' });
  events.end();
  /* a log from before pictures were kept as files: the bytes in the line */
  mkdirSync(logsDir(dir), { recursive: true });
  const data = Buffer.alloc(100 * 1024, 1).toString('base64');
  const call = (n, prefix) => JSON.stringify({ t: n, kind: 'call', startedAt: n, ms: 1, prefix, messages: [{ role: 'toolResult', toolName: 'read', content: [{ type: 'text', text: 'shot' }, { type: 'image', mimeType: 'image/png', data }] }], answer: null });
  writeFileSync(join(logsDir(dir), 'local-m2.model.jsonl'), `${call(1, 0)}\n`);
  const first = await until(() => readLog(dir, 'local:m2'), (r) => Boolean(r?.events.length));
  const picture = first.calls[0].messages[0].content[1];
  assert.deepEqual(picture, { type: 'image', mimeType: 'image/png', bytes: 100 * 1024 });
  assert.equal(first.callsWhole, true);

  appendFileSync(join(logsDir(dir), 'local-m2.model.jsonl'), `${call(2, 1)}\n`);
  const more = readLog(dir, 'local:m2', { since: first.at });
  assert.equal(more.callsWhole, false);
  assert.deepEqual(more.calls.map((c) => c.startedAt), [2]);
  assert.deepEqual(more.events, []);

  writeModelLog(dir, 'local:m2', [{ startedAt: 3, ms: 1, prefix: 0, messages: [{ role: 'toolResult', content: [{ type: 'image', mimeType: 'image/png', data }] }], answer: null }]);
  const again = readLog(dir, 'local:m2', { since: more.at });
  assert.equal(again.callsWhole, true, 'written again: whole');
  assert.deepEqual(again.calls.map((c) => c.startedAt), [3]);
  assert.match(again.calls[0].messages[0].content[0].file, /\.png$/, 'written with its picture as a file');
  assert.ok(statSync(join(logsDir(dir), 'local-m2.model.jsonl')).size < 2048);
});

test('a turn with a log and no saved record is found with its events; a saved one, one running, one with no meta are not', async () => {
  const dir = project();
  const write = (id, meta) => { const log = openLog(dir, id); log.write('prompt', { text: 'hi', ...(meta ? { meta } : {}) }); log.write('update', { update: { sessionUpdate: 'agent_message_chunk' } }); log.end(); };
  write('local:lost1', { turnId: 'local:lost1', sessionId: 's1' });
  write('local:kept1', { turnId: 'local:kept1', sessionId: 's1' });
  write('local:busy1', { turnId: 'local:busy1', sessionId: 's1' });
  write('local:bare1', null);
  saveTurn(dir, turn('local:kept1', '2026-10-12T00:00:00Z'));
  await Promise.all(['local:lost1', 'local:kept1', 'local:busy1', 'local:bare1'].map((id) => logOnDisk(dir, id, 2)));
  const found = unsavedTurns(dir, { except: ['local:busy1'] });
  assert.deepEqual(found.map((f) => f.turnId), ['local:lost1']);
  assert.deepEqual(found[0].events.map((e) => e.kind), ['prompt', 'update']);
});

test('a very long attachment name keeps its ending whole', () => {
  const dir = project();
  const bytes = new Uint8Array([1, 2, 3]);
  const first = saveAttachment(dir, 'a'.repeat(196) + '.jpeg', bytes).path;
  assert.ok(first.endsWith('.jpeg'), first);
  assert.ok(first.length <= '.openfilm/attachments/'.length + 200, first);
  const second = saveAttachment(dir, 'a'.repeat(196) + '.jpeg', bytes).path;
  assert.ok(second.endsWith(' 2.jpeg'), second);
  assert.ok(second.length <= '.openfilm/attachments/'.length + 200, second);
});

/** a project with two conversations: s1's turns, logs, pictures and agent session, and s2's beside them */
async function twoConversations() {
  const dir = project();
  saveSessions(dir, { last: 's1', sessions: [
    { id: 's1', title: 'One', createdAt: 'x', agentSessions: { openfilm: 'pi-one', claude: 'cc-one', byok: 'pi-shared' } },
    { id: 's2', title: 'Two', createdAt: 'x', agentSessions: { openfilm: 'pi-two', byok: 'pi-shared' } },
  ] });
  const said = (id, sessionId) => ({ turn: { id, createdAt: 'x', sessionId, prompt: id }, items: [] });
  saveTurn(dir, said('local:a1', 's1'));
  saveTurn(dir, said('local:a1-2', 's2'));
  saveTurn(dir, said('local:b1', 's2'));
  const jpeg = new Uint8Array([0xff, 0xd8, 0xff, 0xe0]);
  saveRefImage(dir, 'local:a1', 1, jpeg);
  saveRefImage(dir, 'local:a1', 12, jpeg);
  saveRefImage(dir, 'local:a1-2', 1, jpeg);
  saveRefImage(dir, 'local:b1', 1, jpeg);
  const write = (id, meta, part = '') => { const log = openLog(dir, id, () => {}, part); log.write(part ? 'call' : 'prompt', { text: id, ...(meta ? { meta } : {}) }); log.end(); };
  write('local:a1', { turnId: 'local:a1', sessionId: 's1' });
  write('local:a1', null, '.model');
  write('local:a1-2', { turnId: 'local:a1-2', sessionId: 's2' });
  write('local:lost', { turnId: 'local:lost', sessionId: 's1' });
  write('local:lost2', { turnId: 'local:lost2', sessionId: 's2' });
  await Promise.all(['local:a1', 'local:a1-2', 'local:lost', 'local:lost2'].map((id) => logOnDisk(dir, id)));
  await until(() => existsSync(join(logsDir(dir), 'local-a1.model.jsonl')), Boolean);
  const agent = agentSessionsDir(dir);
  mkdirSync(agent, { recursive: true });
  const header = (id) => `${JSON.stringify({ type: 'session', version: 3, id, timestamp: 'x', cwd: dir })}\n{"type":"message"}\n`;
  writeFileSync(join(agent, '2026-11-23T00-00-00-000Z_pi-one.jsonl'), header('pi-one'));
  writeFileSync(join(agent, '2026-11-23T00-00-01-000Z_pi-two.jsonl'), header('pi-two'));
  writeFileSync(join(agent, '2026-11-23T00-00-02-000Z_pi-shared.jsonl'), header('pi-shared'));
  writeFileSync(join(agent, 'pi-one.jsonl'), '{"type":"message","id":"pi-one"}\n');
  /* a picture a log names, kept by its content (any turn's log may name the same one), and a pasted file */
  mkdirSync(join(logsDir(dir), 'images'), { recursive: true });
  writeFileSync(join(logsDir(dir), 'images', 'abc.png'), 'png');
  saveAttachment(dir, 'pasted.png', new Uint8Array([1]));
  return dir;
}
const names = (dir, files) => files.map((f) => relative(dir, f).replace(/\\/g, '/')).sort();

test('a conversation\'s files are its turns, their logs and pictures, the logs of its unsaved turns, and its own agent sessions', async () => {
  const dir = await twoConversations();
  assert.deepEqual(names(dir, conversationFiles(dir, 's1')), [
    '.openfilm/chat/agent/2026-11-23T00-00-00-000Z_pi-one.jsonl',
    '.openfilm/chat/turns/local-a1.json',
    '.openfilm/logs/local-a1.jsonl',
    '.openfilm/logs/local-a1.model.jsonl',
    '.openfilm/logs/local-lost.jsonl',
    '.openfilm/refs/local-a1-1.jpg',
    '.openfilm/refs/local-a1-12.jpg',
  ], 'not another\'s turn whose id starts the same, an agent session another records too, a file only named like one, the pictures logs share or what was pasted');
  assert.deepEqual(names(dir, conversationFiles(dir, 's2')), [
    '.openfilm/chat/agent/2026-11-23T00-00-01-000Z_pi-two.jsonl',
    '.openfilm/chat/turns/local-a1-2.json',
    '.openfilm/chat/turns/local-b1.json',
    '.openfilm/logs/local-a1-2.jsonl',
    '.openfilm/logs/local-lost2.jsonl',
    '.openfilm/refs/local-a1-2-1.jpg',
    '.openfilm/refs/local-b1-1.jpg',
  ]);
  assert.deepEqual(conversationFiles(dir, 'nope'), []);
  assert.deepEqual(conversationFiles(dir, ''), []);
  assert.deepEqual(conversationFiles(project(), 's1'), [], 'a project with no chat has none');
});

test('a conversation dropped from the list takes the one shown last with it, and nothing else', () => {
  const dir = project();
  saveSessions(dir, { last: 's1', sessions: [{ id: 's1', createdAt: 'x' }, { id: 's2', createdAt: 'x', title: 'Two' }] });
  assert.equal(dropSession(dir, 's1'), true);
  assert.deepEqual(readSessions(dir), { last: null, sessions: [{ id: 's2', createdAt: 'x', title: 'Two' }] });
  saveSessions(dir, { last: 's2', sessions: [{ id: 's2', createdAt: 'x' }, { id: 's3', createdAt: 'x' }] });
  assert.equal(dropSession(dir, 's3'), true);
  assert.deepEqual(readSessions(dir), { last: 's2', sessions: [{ id: 's2', createdAt: 'x' }] });
  const before = readFileSync(join(chatDir(dir), 'sessions.json'), 'utf8');
  assert.equal(dropSession(dir, 'nope'), false);
  assert.equal(readFileSync(join(chatDir(dir), 'sessions.json'), 'utf8'), before, 'not there: not written');
});

test('a conversation deleted goes to the trash file by file, a file the trash refuses is said, and it leaves the list', async () => {
  const dir = await twoConversations();
  const files = conversationFiles(dir, 's1');
  const asked = [];
  const refused = files.find((f) => f.endsWith('local-a1.model.jsonl'));
  const done = await deleteConversation(dir, 's1', async (file) => { asked.push(file); if (file === refused) throw new Error('no'); });
  assert.deepEqual(asked.sort(), [...files].sort());
  assert.equal(done.ok, false);
  assert.deepEqual(done.failed, [refused]);
  assert.deepEqual(done.trashed.sort(), files.filter((f) => f !== refused).sort());
  assert.deepEqual(readSessions(dir).sessions.map((s) => s.id), ['s2']);
  assert.equal(readSessions(dir).last, null);
  /* the agent session both recorded is the other's own once the first is gone */
  const all = await deleteConversation(dir, 's2', () => {});
  assert.equal(all.ok, true);
  assert.deepEqual(names(dir, all.trashed).filter((f) => f.startsWith('.openfilm/chat/agent/')), [
    '.openfilm/chat/agent/2026-11-23T00-00-01-000Z_pi-two.jsonl',
    '.openfilm/chat/agent/2026-11-23T00-00-02-000Z_pi-shared.jsonl',
  ]);
  assert.equal(all.trashed.length, 8);
  assert.deepEqual(readSessions(dir).sessions, []);
});

/* the list is never lost to a read or a write (River, 2026-12-05: a person's chat history went missing now and then) */
const said = (dir, id, sessionId, createdAt, more = {}) => saveTurn(dir, {
  turn: { id, sessionId, createdAt, updatedAt: createdAt, prompt: `[1: clip](assets/clip%20%281%29.mp4)  said   in ${id}`, status: 'ready', ...more },
  items: [{ kind: 'text', text: id }],
});
const listOnDisk = (dir) => JSON.parse(readFileSync(join(chatDir(dir), 'sessions.json'), 'utf8'));
const cannotRead = process.platform === 'win32' || process.getuid?.() === 0;

test('a list that is there and cannot be read is said so, never taken for none, and never written over', { skip: cannotRead }, () => {
  const dir = project();
  saveSessions(dir, { last: 'a', sessions: [{ id: 'a', createdAt: 'x', turns: 1 }, { id: 'b', createdAt: 'x', turns: 1 }] });
  const file = join(chatDir(dir), 'sessions.json');
  chmodSync(file, 0o000);
  try {
    assert.throws(() => loadChat(dir), (e) => e.code === 'unreadable');
    assert.throws(() => readSessions(dir), (e) => e.code === 'unreadable');
    assert.throws(() => keepSessions(dir, { last: 'n', sessions: [{ id: 'n', createdAt: 'y', turns: 1 }] }), (e) => e.code === 'unreadable');
    assert.throws(() => conversationFiles(dir, 'a'), (e) => e.code === 'unreadable', 'nothing is deleted while the list cannot be read');
  } finally { chmodSync(file, 0o644); }
  assert.deepEqual(readSessions(dir).sessions.map((s) => s.id), ['a', 'b']);
});

test('a list cut short is kept aside, and made again from the turns', () => {
  const dir = project();
  said(dir, 't1', 's1', '2026-12-01T00:00:01Z');
  said(dir, 't2', 's1', '2026-12-01T00:00:05Z', { localAgent: { id: 'codex' } });
  mkdirSync(chatDir(dir), { recursive: true });
  writeFileSync(join(chatDir(dir), 'sessions.json'), '{"version":1,"last":"s1","sess');
  const { sessions } = readSessions(dir);
  assert.deepEqual(sessions.map((s) => [s.id, s.turns, s.title, s.agent]), [['s1', 2, 'clip said in t1', 'codex']]);
  const aside = readdirSync(chatDir(dir)).filter((n) => n.startsWith('sessions.json.broken-'));
  assert.equal(aside.length, 1);
  assert.equal(readFileSync(join(chatDir(dir), aside[0]), 'utf8'), '{"version":1,"last":"s1","sess', 'what was there is kept as it was');
  assert.deepEqual(listOnDisk(dir).sessions.map((s) => s.id), ['s1'], 'the list made again is kept');
  /* an empty file (a crash before what was written reached the disk) is no list either */
  writeFileSync(join(chatDir(dir), 'sessions.json'), '');
  assert.deepEqual(loadChat(dir).sessions.map((s) => s.id), ['s1']);
});

test('a conversation whose turns are there and which is off the list comes back on it, counting the turns it shows', () => {
  const dir = project();
  saveSessions(dir, { last: 'kept', sessions: [{ id: 'kept', title: 'Kept', createdAt: '2026-12-01T00:00:00Z', updatedAt: '2026-12-01T00:00:00Z', turns: 1 }, { id: 'zero', title: 'Zero', createdAt: '2026-12-01T00:00:00Z', turns: 0 }] });
  said(dir, 'k1', 'kept', '2026-12-01T00:00:01Z');
  said(dir, 'z1', 'zero', '2026-12-01T00:00:02Z');
  said(dir, 'lost1', 'lost', '2026-12-02T00:00:01Z');
  said(dir, 'lost2', 'lost', '2026-12-02T00:00:09Z');
  said(dir, 'gone1', 'undone', '2026-12-02T00:00:01Z', { undone: true });
  saveTurn(dir, { turn: { id: 'bg1', sessionId: 'quiet', createdAt: '2026-12-02T00:00:01Z', origin: 'background', status: 'ready' }, items: [] });
  const chat = loadChat(dir);
  assert.equal(chat.last, 'kept');
  assert.deepEqual(chat.sessions.map((s) => [s.id, s.turns]), [['kept', 1], ['zero', 1], ['lost', 2]]);
  const lost = chat.sessions.find((s) => s.id === 'lost');
  assert.deepEqual(lost, { id: 'lost', title: 'clip said in lost1', createdAt: '2026-12-02T00:00:01Z', updatedAt: '2026-12-02T00:00:09Z', turns: 2 });
  assert.equal(chat.sessions[0].title, 'Kept', 'one on the list keeps what it is');
  assert.deepEqual(listOnDisk(dir).sessions.map((s) => s.id), ['kept', 'zero', 'lost'], 'kept on disk');
  const before = readFileSync(join(chatDir(dir), 'sessions.json'), 'utf8');
  loadChat(dir);
  assert.equal(readFileSync(join(chatDir(dir), 'sessions.json'), 'utf8'), before, 'nothing to put back: not written');
});

test('the page\'s list joins the one on disk: one it does not have stays, only a delete takes one off', async () => {
  const dir = project();
  saveSessions(dir, { last: 'a', sessions: [{ id: 'a', title: 'A', createdAt: 'x', turns: 1 }, { id: 'b', title: 'B', createdAt: 'x', turns: 1 }] });
  /* a page whose list is behind (read before the others were kept, or a copy of it) */
  keepSessions(dir, { last: 'new', sessions: [{ id: 'new', title: 'New', createdAt: 'y', turns: 1 }, { id: 'a', title: 'A renamed', createdAt: 'x', turns: 2 }] });
  assert.deepEqual(readSessions(dir), { last: 'new', sessions: [
    { id: 'new', title: 'New', createdAt: 'y', turns: 1 }, { id: 'a', title: 'A renamed', createdAt: 'x', turns: 2 }, { id: 'b', title: 'B', createdAt: 'x', turns: 1 },
  ] });
  keepSessions(dir, { last: null, sessions: [] });
  assert.equal(readSessions(dir).last, 'new', 'none said: the one on disk stays');
  assert.deepEqual(readSessions(dir).sessions.map((s) => s.id), ['new', 'a', 'b']);
  await deleteConversation(dir, 'b', () => {});
  keepSessions(dir, { last: 'new', sessions: [{ id: 'new', title: 'New', createdAt: 'y', turns: 1 }] });
  assert.deepEqual(readSessions(dir).sessions.map((s) => s.id), ['new', 'a']);
  /* more than the 200 the page once kept */
  keepSessions(dir, { last: 'new', sessions: Array.from({ length: 250 }, (_, i) => ({ id: `s${i}`, createdAt: 'x', turns: 1 })) });
  assert.equal(readSessions(dir).sessions.length, 252);
  assert.deepEqual(readdirSync(chatDir(dir)).filter((n) => n.endsWith('.tmp')), [], 'no file is left half way');
});

/* a running turn's transcript changes with every word and is kept every few seconds (App.tsx): its write must not hold
   the window's thread, nor leave a snapshot taken before the turn finished in place of its finished record */
const live = (dir, status, text) => ({ turn: { id: 'local:live', sessionId: 's1', status }, items: [{ id: 'text:1', kind: 'text', text, pending: status === 'generating' }] });
const liveFile = (dir) => join(chatDir(dir), 'turns', 'local-live.json');

test('a running turn is written off the window\'s thread: a timer runs while its snapshot is written, whole', async () => {
  const dir = project();
  try {
    const text = 'x'.repeat(4 * 1024 * 1024);
    let ticked = false;
    const timer = setTimeout(() => { ticked = true; }, 0);
    try { await saveRunningTurn(dir, live(dir, 'generating', text)); } finally { clearTimeout(timer); }
    assert.equal(ticked, true, 'the event loop ran while the snapshot was written');
    const kept = JSON.parse(readFileSync(liveFile(dir), 'utf8'));
    assert.equal(kept.turn.id, 'local:live');
    assert.equal(kept.items[0].text.length, text.length);
    assert.deepEqual(readdirSync(join(chatDir(dir), 'turns')), ['local-live.json'], 'no temporary file left');
  } finally { rmSync(dir, { recursive: true, force: true }); }
});

test('a running turn keeps its newest waiting snapshot, and its finished record waits for it before taking its place', async () => {
  const dir = project();
  try {
    const one = 'one'.repeat(400_000);
    const two = 'two'.repeat(400_000);
    const three = 'three'.repeat(400_000);
    const first = saveRunningTurn(dir, live(dir, 'generating', one));
    const second = saveRunningTurn(dir, live(dir, 'generating', two));
    const third = saveRunningTurn(dir, live(dir, 'generating', three));
    await Promise.all([first, second, third]);
    assert.equal(JSON.parse(readFileSync(liveFile(dir), 'utf8')).items[0].text, three, 'the newest snapshot written');
    /* what is written while the turn settles is waited for: the finished record is what stays */
    const stale = saveRunningTurn(dir, live(dir, 'generating', 'stale'.repeat(200_000)));
    await flushRunningTurn(dir, 'local:live');
    await stale;
    saveTurn(dir, live(dir, 'ready', 'finished'));
    const kept = JSON.parse(readFileSync(liveFile(dir), 'utf8'));
    assert.deepEqual([kept.turn.status, kept.items[0].text], ['ready', 'finished']);
    assert.deepEqual(readdirSync(join(chatDir(dir), 'turns')), ['local-live.json'], 'no temporary file left');
  } finally { rmSync(dir, { recursive: true, force: true }); }
});

test('a running snapshot the disk refuses does not hold the finished record, and the next one is kept afresh', { skip: cannotRead }, async () => {
  const dir = project();
  const turns = join(chatDir(dir), 'turns');
  mkdirSync(turns, { recursive: true });
  try {
    chmodSync(turns, 0o555);
    const first = saveRunningTurn(dir, live(dir, 'generating', 'one'));
    const flushing = flushRunningTurn(dir, 'local:live');
    const queued = saveRunningTurn(dir, live(dir, 'generating', 'two'));
    const [w, f, q] = await Promise.allSettled([first, flushing, queued]);
    assert.deepEqual([w.status, f.status, q.status], ['rejected', 'fulfilled', 'rejected'], 'the refused snapshot is not waited on by the finished record');
    chmodSync(turns, 0o755);
    await saveRunningTurn(dir, live(dir, 'generating', 'three'));
    assert.equal(JSON.parse(readFileSync(liveFile(dir), 'utf8')).items[0].text, 'three', 'a later snapshot is written afresh');
    assert.deepEqual(readdirSync(turns), ['local-live.json'], 'no temporary file left');
  } finally {
    try { chmodSync(turns, 0o755); } catch { /* already gone */ }
    rmSync(dir, { recursive: true, force: true });
  }
});
