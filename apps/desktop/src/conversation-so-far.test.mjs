import { test } from 'node:test';
import assert from 'node:assert/strict';
import { interruptedPrompt, REPLY_MAX, SO_FAR_MAX, videoHandoff, withConversationSoFar, withInterruptedTask } from '../chat/src/lib/conversation-so-far.ts';

const saved = (prompt, ...replies) => ({
  turn: { id: prompt, prompt },
  items: [
    { id: 'a', kind: 'act', pending: false },
    ...replies.map((text, n) => ({ id: `t${n}`, kind: 'text', text, pending: false })),
  ],
});

test('video handoff keeps the initial task, quoted choice and latest plan across a long chat', () => {
  const last = saved('');
  const anchor = { messageId: 'm1', blockIndex: 0, startOffset: 0, endOffset: 17, quotedText: 'Use the wide shot' };
  last.turn.chatQuotes = [null, { messageId: 'm1', anchors: [anchor], quotedText: anchor.quotedText, comment: 'Pick this one' }];
  last.items.push({ kind: 'plan', plan: [{ content: 'Mix sound', status: 'pending' }] });
  const many = Array.from({ length: 20 }, () => saved('Continue', 'x'.repeat(REPLY_MAX)));
  const sent = videoHandoff([saved('Hello'), saved('Make a 30 second cut'), ...many, last], 'Keep the edits');
  for (const part of ['Hello', 'Make a 30 second cut', 'Use the wide shot', 'Pick this one', '[ ] Mix sound', 'Keep the edits']) assert.ok(sent.includes(part), part);
  assert.ok(sent.length <= SO_FAR_MAX);
});

test('video handoff keeps changed paths and current tasks ahead of ordinary replies', () => {
  const paths = Array.from({ length: 6 }, (_, i) => `cuts/shot-${i}.html`);
  const original = saved('Finish the sequence');
  original.turn.fileChanges = paths.map(path => ({ path, change: 'changed' }));
  const plan = (content, status) => ({ kind: 'plan', plan: [{ content, status }] });
  original.items.push(plan('Old idea', 'pending'));
  const revised = saved('Use the new plan');
  revised.items.push(plan('Check final mix', 'pending'));
  const long = Array.from({ length: 12 }, (_, i) => saved('Continue', String(i).padStart(2000, 'x')));
  const summaries = [[], long].map(filler => videoHandoff(
    [original, revised, ...filler, saved('Continue', 'Latest progress data:video/mp4;base64,MEDIA_SENTINEL')], 'Keep edits'));
  assert.deepEqual(summaries.map(text => [paths.filter(path => text.includes(path)).length, text.includes('[ ] Check final mix')]),
    [[6, true], [6, true]]);
  for (const text of summaries) {
    for (const expected of ['Finish the sequence', 'Latest progress', 'Keep edits']) assert.ok(text.includes(expected), expected);
    assert.doesNotMatch(text, /Old idea|MEDIA_SENTINEL/);
    assert.ok(text.length <= SO_FAR_MAX);
  }
  const done = saved('Done');
  done.items.push(plan('Check final mix', 'completed'));
  assert.doesNotMatch(videoHandoff([original, revised, done], 'Keep edits'), /\[ \]/);
  done.items.push({ kind: 'plan', plan: [] });
  assert.doesNotMatch(videoHandoff([original, revised, done], 'Keep edits'), /Old idea|Check final mix/);
});

test('video handoff keeps whole file records beyond 40 while leaving room for the latest progress', () => {
  const edit = saved('Finish the sequence', 'Last mix checked data:audio/mp3;base64,MEDIA_SENTINEL');
  edit.items.push({ kind: 'plan', plan: [{ content: 'Check titles', status: 'pending' }] });
  // Including task, plan, progress and instruction, 890 records take 23,999 characters, 891 take 24,026.
  for (const count of [40, 41, 890, 891, 1500]) {
    const paths = Array.from({ length: count }, (_, i) => `cuts/shot-${i + 1}.html`);
    edit.turn.fileChanges = paths.map(path => ({ path, change: 'changed' }));
    const text = videoHandoff([edit], 'Keep edits');
    const lines = text.split('\n').filter(line => line.startsWith('changed'));
    const expected = paths.map(path => `changed ${path}`);
    assert.equal(lines.length, Math.min(count, 890), `records for ${count} files`);
    assert.deepEqual(lines, expected.slice(0, lines.length));
    for (const part of ['Finish the sequence', '[ ] Check titles', 'Last mix checked', 'Keep edits']) assert.ok(text.includes(part), part);
    assert.doesNotMatch(text, /MEDIA_SENTINEL/);
    assert.ok(text.length <= SO_FAR_MAX);
  }
});

test('video handoff preserves literal file names while stripping references in chat and inline media', () => {
  const edit = saved('Finish [1: intro](clip.mp4)');
  edit.turn.fileChanges = [{ path: 'cuts/[1: intro](v2).html', change: 'changed' },
    { path: 'data:video/mp4;base64,MEDIA_SENTINEL', change: 'added' }];
  const text = videoHandoff([edit], 'Keep edits');
  assert.ok(text.includes('changed cuts/[1: intro](v2).html'));
  assert.doesNotMatch(text, /clip\.mp4|MEDIA_SENTINEL/);
});

test('a file that exactly fits the video handoff is kept when there is no plan or reply', () => {
  const edit = saved('Finish');
  const paths = Array.from({ length: 890 }, (_, i) => `cuts/shot-${i + 1}.html`);
  paths.push(`cuts/${'x'.repeat(40)}.html`);
  edit.turn.fileChanges = paths.map(path => ({ path, change: 'changed' }));
  const expected = ['Finish', paths.map(path => `changed ${path}`).join('\n'), 'Keep edits'].join('\n\n');
  assert.equal(expected.length, SO_FAR_MAX);
  assert.equal(videoHandoff([edit], 'Keep edits'), expected);
});

test('a new session of a conversation is told each message and its reply before the new message', () => {
  const sent = withConversationSoFar([saved('Cut the intro to 10 s', 'Done: the intro is 10 s.'), saved('Warmer colors', 'Warmed the grade.', 'Anything else?')], 'Now the music');
  assert.match(sent, /<conversation-so-far>\nPerson: Cut the intro to 10 s\nYou: Done: the intro is 10 s\.\n\nPerson: Warmer colors\nYou: Warmed the grade\.\n\nAnything else\?\n<\/conversation-so-far>\n\nNow the music$/);
  assert.doesNotMatch(sent, /latest of it/);
});

test('with nothing said before, the message goes as it is', () => {
  assert.equal(withConversationSoFar([], 'Hello'), 'Hello');
  assert.equal(withConversationSoFar([{ turn: { id: 'x', prompt: ' ' }, items: [] }], 'Hello'), 'Hello');
});

test('a long reply is cut, and a long conversation keeps its latest turns', () => {
  const one = withConversationSoFar([saved('Q', 'x'.repeat(REPLY_MAX + 500))], 'next');
  assert.ok(one.includes(`You: ${'x'.repeat(REPLY_MAX)} …`));
  const many = Array.from({ length: 40 }, (_, n) => saved(`message ${n}`, 'y'.repeat(REPLY_MAX)));
  const sent = withConversationSoFar(many, 'next');
  assert.ok(sent.length < SO_FAR_MAX + 1000);
  assert.match(sent, /latest of it/);
  assert.ok(sent.includes('Person: message 39'));
  assert.ok(!sent.includes('Person: message 0\n'));
});

test('an empty turn does not make the new session claim history was cut', () => {
  const sent = withConversationSoFar([saved('hello', 'hi'), saved('')], 'Now the music');
  assert.doesNotMatch(sent, /latest of it/);
});

test('a replacement session or handoff receives additions in order, never discarded or unconfirmed requests', () => {
  const turn = saved('Inspect', 'Reading');
  turn.items.push(
    { kind: 'input', text: 'Do not publish' },
    { kind: 'input', text: 'Discard me', inputState: 'unsent' },
    { kind: 'input', text: 'Maybe sent', inputState: 'unknown' },
    { kind: 'input', text: 'Queued only', inputState: 'followUp' },
    { kind: 'act', act: 'working', outcome: 'failed', detail: 'render' },
    { kind: 'act', act: 'chat.ask', ask: { question: 'Audience?', answer: 'Beginners', status: 'answered' } },
    { kind: 'act', act: 'chat.ask', ask: { question: 'Skipped?', status: 'skipped' } },
    { kind: 'text', text: 'Finished' },
  );
  const context = withConversationSoFar([turn], 'Next');
  assert.match(context, /Person: Inspect\nYou: Reading\nPerson: Do not publish\nPerson: Audience\? Beginners\nYou: Finished/);
  const handoff = withInterruptedTask([], turn);
  assert.match(handoff, /Do not publish/);
  assert.match(handoff, /Audience\? Beginners/);
  assert.match(handoff, /failed working render/);
  assert.doesNotMatch(context + handoff, /Discard me|Maybe sent|Queued only|Skipped/);
});

test('Continue uses the last delivered request and only its own reply, never a pending or discarded input', () => {
  const turn = saved('Trim opening', 'Opening finished');
  assert.deepEqual(JSON.parse(interruptedPrompt(turn)), { originalRequest: 'Trim opening', partialReply: 'Opening finished' });
  turn.items.push({ kind: 'input', text: 'Add captions' });
  assert.deepEqual(JSON.parse(interruptedPrompt(turn)), { originalRequest: 'Add captions', partialReply: '' });
  turn.items.push(
    { kind: 'text', text: 'Starting captions' },
    { kind: 'input', text: 'Check the ending' },
    { kind: 'input', text: 'Discarded', inputState: 'unsent' },
    { kind: 'text', text: 'Checking' },
    { kind: 'input', text: 'Uncertain', inputState: 'unknown' },
    { kind: 'input', text: 'Queued', inputState: 'followUp' },
  );
  assert.deepEqual(JSON.parse(interruptedPrompt(turn)), { originalRequest: 'Check the ending', partialReply: 'Checking' });
  const handoff = videoHandoff([turn], 'Continue');
  assert.match(handoff, /Trim opening\nAdd captions\nCheck the ending/);
  assert.doesNotMatch(handoff, /Discarded|Uncertain|Queued/);
});
