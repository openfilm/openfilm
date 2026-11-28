import assert from 'node:assert/strict';
import { test } from 'node:test';
import { navigationSessions } from './session-navigation.mjs';

test('the sidebar lists the conversations talked in, pinned first then the latest; a new one only once a message is sent', () => {
  const sessions = [
    { id: 'new', title: '', updatedAt: '2026-11-23T10:00:00Z', turns: 0 },
    { id: 'old', title: 'Cut the intro', updatedAt: '2026-11-20T10:00:00Z', turns: 3 },
    { id: 'late', title: 'Grade it', updatedAt: '2026-11-22T10:00:00Z', turns: 1 },
    { id: 'pinned', title: 'Notes', updatedAt: '2026-11-01T10:00:00Z', turns: 2, pinned: true },
    { id: 'gone', title: 'Archived', updatedAt: '2026-11-23T11:00:00Z', turns: 5, archived: true },
    { id: 'kept', title: 'An older record', updatedAt: '2026-11-19T10:00:00Z' },
  ];
  const listed = navigationSessions(sessions, 'new');
  assert.equal(listed.current, 'new', 'the one shown is still said, though not listed: nothing on the list is lit');
  assert.deepEqual(listed.sessions.filter(s => !s.archived).map(s => s.id), ['pinned', 'late', 'old', 'kept']);
});

test('an archived conversation stays on the list, marked, so the sidebar can show it under Archived and put it back', () => {
  const listed = navigationSessions([
    { id: 'live', title: 'Cut', updatedAt: '2026-11-22T10:00:00Z', turns: 2 },
    { id: 'gone', title: 'Archived', updatedAt: '2026-11-23T11:00:00Z', turns: 5, archived: true },
    { id: 'empty', title: '', updatedAt: '2026-11-24T11:00:00Z', turns: 0, archived: true },
  ], 'live');
  assert.deepEqual(listed.sessions.map(s => [s.id, Boolean(s.archived)]), [['gone', true], ['live', false]]);
  assert.equal('archived' in listed.sessions[1], false, 'one not archived carries no mark');
});

test('what runs in a conversation is said with it: an agent working, or waiting on the person', () => {
  const listed = navigationSessions([
    { id: 'a', title: 'A', updatedAt: '2026-11-22T10:00:00Z', turns: 2 },
    { id: 'b', title: 'B', updatedAt: '2026-11-21T10:00:00Z', turns: 2 },
    { id: 'c', title: 'C', updatedAt: '2026-11-20T10:00:00Z', turns: 2, unread: true },
  ], 'a', { a: 'running', b: 'waiting', c: 'other' });
  assert.deepEqual(listed.sessions.map(s => [s.id, s.state ?? null, Boolean(s.unread)]), [['a', 'running', false], ['b', 'waiting', false], ['c', null, true]]);
});
