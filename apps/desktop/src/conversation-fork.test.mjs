import assert from 'node:assert/strict';
import { test } from 'node:test';
import { forkConversation, forkTitle } from './conversation-fork.mjs';
import { navigationSessions } from './session-navigation.mjs';

test('a fork holds what was said so far, as copies of its own, without the first one\'s agent sessions', () => {
  const session = { id: 'a', title: 'Cut', agent: 'claude', agentPrefs: { claude: { model: 'x' } }, agentSessions: { claude: 'abc' }, pinned: true, unread: true, turns: 3 };
  const turns = [
    { turn: { id: 't1', sessionId: 'a', status: 'ready', prompt: 'one' }, items: [{ kind: 'text', text: 'yes' }] },
    { turn: { id: 't2', sessionId: 'b', status: 'ready' }, items: [] },
    { turn: { id: 't3', sessionId: 'a', status: 'generating' }, items: [] },
    { turn: { id: 't4', sessionId: 'a', status: 'error' }, items: [] },
  ];
  const { session: fork, turns: copied } = forkConversation(session, turns, { id: 's0123456789', title: forkTitle('Cut', '{title} (fork)'), now: 'now' });
  assert.deepEqual(fork, { agent: 'claude', agentPrefs: { claude: { model: 'x' } }, id: 's0123456789', title: 'Cut (fork)', createdAt: 'now', updatedAt: 'now', turns: 2, forkedFrom: 'a' });
  assert.deepEqual(copied.map((e) => [e.turn.id, e.turn.sessionId, e.turn.forkOf]), [['t1-f23456789', 's0123456789', 't1'], ['t4-f23456789', 's0123456789', 't4']], 'the one still worked on is left');
  assert.equal(copied[0].items, turns[0].items);
  assert.equal(turns[0].turn.id, 't1', 'the first one is left as it was');
  const again = forkConversation({ ...fork }, copied, { id: 'sabcdefghij', title: 'Cut (fork) (fork)', now: 'later' });
  assert.equal(again.turns[0].turn.forkOf, 't1', 'a fork of a fork remembers the turn first said');
});

test('continuing a pending attachment in a fork stays in that fork', () => {
  const unsent = { id: 't1', sessionId: 'a', files: [{ path: '/tmp/test', folder: true }] };
  const { turns } = forkConversation({ id: 'a' }, [{ turn: { id: 't1', sessionId: 'a', status: 'cancelled', unsent }, items: [] }],
    { id: 'b', title: 'copy', now: 'now' });
  assert.deepEqual(turns[0].turn.unsent, { ...unsent, id: turns[0].turn.id, sessionId: 'b' });
  assert.equal(unsent.sessionId, 'a');
});

test('the sidebar is told which conversations are unread', () => {
  const list = navigationSessions([{ id: 'a', title: 'A', unread: true, turns: 1 }, { id: 'b', title: 'B', turns: 1 }], 'b');
  assert.deepEqual(list.sessions.map((s) => [s.id, Boolean(s.unread)]), [['a', true], ['b', false]]);
});
