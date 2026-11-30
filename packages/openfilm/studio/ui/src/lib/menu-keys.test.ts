import { test } from 'node:test';
import assert from 'node:assert/strict';
import { keyedLine } from './menu-keys.ts';

const lines = [
  { id: 'pin', shortcut: 'P' },
  { id: 'rename', shortcut: 'R' },
  { id: 'copy', shortcut: '⌘C' },
  { id: 'archive', shortcut: 'A', disabled: true },
  { id: 'reveal' },
];

test('a letter runs the line that shows it, whatever its case', () => {
  assert.equal(keyedLine(lines, { key: 'p' })?.id, 'pin');
  assert.equal(keyedLine(lines, { key: 'R' })?.id, 'rename');
});

test('a key with a modifier is the app\'s, not the menu\'s', () => {
  assert.equal(keyedLine(lines, { key: 'p', metaKey: true }), null);
  assert.equal(keyedLine(lines, { key: 'p', ctrlKey: true }), null);
  assert.equal(keyedLine(lines, { key: 'p', altKey: true }), null);
});

test('a longer shortcut is only shown, and a line that cannot run is passed over', () => {
  assert.equal(keyedLine(lines, { key: 'c' }), null);
  assert.equal(keyedLine(lines, { key: 'a' }), null);
});

test('arrows, Enter, Space and a key mid-composition are not letters', () => {
  for (const key of ['ArrowDown', 'Enter', ' ', 'Escape']) assert.equal(keyedLine(lines, { key }), null);
  assert.equal(keyedLine(lines, { key: 'p', isComposing: true }), null);
});
