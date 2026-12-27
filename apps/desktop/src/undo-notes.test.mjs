import assert from 'node:assert/strict';
import { test } from 'node:test';
import { undoNotes as makeNotes } from '../chat/src/lib/undo-notes.ts';

/** With `take`: a message that leaves with its note. */
const undoNotes = () => {
  const notes = makeNotes();
  return { ...notes, take: (...who) => { const { text, told } = notes.note(...who); told(); return text; } };
};

test('a turn undone is told to the agent whose turn it was, once, with its next message in that conversation', () => {
  const notes = undoNotes();
  notes.undone('c1', 'codex');
  assert.equal(notes.take('c2', 'codex'), '');
  const told = notes.take('c1', 'codex');
  assert.match(told, /^\n\n<studio_note>The person undid your last turn: what it changed in the project's files is back as it was before it/);
  assert.match(told, /its message is out of the chat\.<\/studio_note>$/);
  assert.equal(notes.take('c1', 'codex'), '');
});

test('another agent the conversation goes on with is told nothing; the one whose turn it was, when it is back', () => {
  const notes = undoNotes();
  notes.undone('c1', 'codex');
  assert.equal(notes.take('c1', 'claude'), '');
  assert.equal(notes.take('c1', 'claude'), '');
  assert.match(notes.take('c1', 'codex'), /undid your last turn:/);
});

test('turns undone one after another are counted, each agent its own', () => {
  const notes = undoNotes();
  notes.undone('c1', 'codex');
  notes.undone('c1', 'claude');
  notes.undone('c1', 'codex');
  assert.match(notes.take('c1', 'codex'), /undid your last 2 turns: what they changed in the project's files is back as it was before them .* their messages are out of the chat/);
  assert.match(notes.take('c1', 'claude'), /undid your last turn: what it changed/);
});

test("an earlier turn's changes undone are told to its agent with the files, each named once, the first eight", () => {
  const notes = undoNotes();
  notes.reverted('c1', 'codex', ['film.html', 'a.css']);
  assert.equal(notes.take('c1', 'claude'), '');
  assert.match(notes.take('c1', 'codex'), /undid what an earlier turn of yours changed in the project's files \(film\.html, a\.css\): they are back as that turn found them, with what changed since kept\. Read them again/);

  notes.reverted('c1', 'codex', ['film.html', 'a.css']);
  notes.reverted('c1', 'codex', ['a.css', 'b.css']);
  assert.match(notes.take('c1', 'codex'), /undid what 2 earlier turns of yours changed in the project's files \(film\.html, a\.css, b\.css\): they are back as those turns found them/);

  notes.reverted('c1', 'codex', Array.from({ length: 10 }, (_, i) => `f${i}.css`));
  assert.match(notes.take('c1', 'codex'), /\(f0\.css, f1\.css, f2\.css, f3\.css, f4\.css, f5\.css, f6\.css, f7\.css, …\)/);
});

test("its last turn undone and an earlier one's changes are told together, the undo first", () => {
  const notes = undoNotes();
  notes.reverted('c1', 'codex', ['film.html']);
  notes.undone('c1', 'codex');
  const told = notes.take('c1', 'codex');
  assert.ok(told.indexOf('undid your last turn') < told.indexOf('undid what an earlier turn'));
  assert.equal(told.match(/<studio_note>/g)?.length, 2);
});

test('a message that did not leave takes no note with it: the next one that does carries it', () => {
  const notes = undoNotes();
  notes.undone('c1', 'codex');
  assert.match(notes.note('c1', 'codex').text, /undid your last turn:/);
  assert.match(notes.take('c1', 'codex'), /undid your last turn:/);
  assert.equal(notes.take('c1', 'codex'), '');

  /* another undone after the message was made: still to be told */
  notes.undone('c1', 'codex');
  const { told } = notes.note('c1', 'codex');
  notes.undone('c1', 'codex');
  told();
  assert.match(notes.take('c1', 'codex'), /undid your last 2 turns:/);
});
