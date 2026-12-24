import { test } from 'node:test';
import assert from 'node:assert/strict';
import { firstMessageOf } from './first-message.mjs';

const photo = { id: 'assets/a.jpg', owner: 'library', kind: 'file', label: 'a.jpg', facts: 'file assets/a.jpg (image)', link: 'assets/a.jpg' };

test('a first message keeps its words and what it points at', () => {
  assert.deepEqual(firstMessageOf({ text: 'Make a travel film', refs: [photo] }), { text: 'Make a travel film', refs: [photo] });
  assert.deepEqual(firstMessageOf({ text: 'Make a travel film' }), { text: 'Make a travel film' });
});

test('one that says nothing is none, and what is no reference is left out', () => {
  for (const nothing of [undefined, null, 'words', {}, { text: '  ' }, { text: 4, refs: [photo] }]) assert.equal(firstMessageOf(nothing), null);
  assert.deepEqual(firstMessageOf({ text: 'Go', refs: [{ id: 'a' }, null, 'b', { ...photo, facts: '' }] }), { text: 'Go' });
});

test('the skills named in it and the folders and files it brings go with it, each as the chat takes them', () => {
  const skill = { name: 'openfilm/video-remake', description: 'Make one like it', title: 'Remake' };
  assert.deepEqual(firstMessageOf({ text: 'Go', skills: [skill, { name: 'mine' }, { name: '' }, 'x', { ...skill, title: 3, extra: true }], paths: ['/Users/me/Trip', 'Trip', 4, '/Users/me/brief.md'] }), {
    text: 'Go',
    skills: [skill, { name: 'mine', description: '' }, { name: 'openfilm/video-remake', description: 'Make one like it' }],
    paths: ['/Users/me/Trip', '/Users/me/brief.md'],
  });
  assert.deepEqual(firstMessageOf({ text: 'Go', skills: 'mine', paths: {} }), { text: 'Go' });
});

test('a message and its references are bounded', () => {
  const long = firstMessageOf({ text: 'a'.repeat(200_000), refs: Array.from({ length: 300 }, () => photo) });
  assert.equal(long?.text.length, 100_000);
  assert.equal(long?.refs?.length, 200);
});
