import { test } from 'node:test';
import assert from 'node:assert/strict';
import type { StudioCommand } from './host.ts';
import { communityTarget, createCommandHub } from './host-commands.ts';

test('createCommandHub registers once and routes commands to active project or home when none is open', () => {
  let active: string | null = null;
  let registrations = 0;
  let dispatch: ((command: StudioCommand) => void) | null = null;
  const take = createCommandHub({
    host: () => ({
      onCommand(listener) {
        registrations += 1;
        dispatch = listener;
      },
    }),
    front: { get: () => active },
  });

  const homeSeen: StudioCommand[] = [];
  const p1Seen: StudioCommand[] = [];
  const p2Seen: StudioCommand[] = [];

  const stopHome = take('', (c) => homeSeen.push(c));
  assert.equal(registrations, 1);

  const linkCmd: StudioCommand = { type: 'show-examples', open: { kind: 'skill', name: 'openfilm/replicate' } };
  dispatch!(linkCmd);
  assert.deepEqual(homeSeen, [linkCmd]);

  active = 'p1';
  const stopP1 = take('p1', (c) => p1Seen.push(c));
  const stopP2 = take('p2', (c) => p2Seen.push(c));
  assert.equal(registrations, 1);

  const settingsCmd: StudioCommand = { type: 'settings', section: 'agents' };
  dispatch!(settingsCmd);
  assert.deepEqual(p1Seen, [settingsCmd]);
  assert.deepEqual(p2Seen, []);
  assert.deepEqual(homeSeen, [linkCmd]);

  stopP1();
  stopP2();
  active = null;
  const providersCmd: StudioCommand = { type: 'settings', section: 'providers' };
  dispatch!(providersCmd);
  assert.deepEqual(homeSeen, [linkCmd, providersCmd]);

  stopHome();
});

test('communityTarget maps CommunityItem variants for openPlugins', () => {
  assert.deepEqual(communityTarget({ kind: 'skill', name: 'openfilm/replicate' }), { page: 'openfilm/replicate' });
  assert.deepEqual(communityTarget({ kind: 'discover' }), { line: 'kind:skills' });
  assert.deepEqual(communityTarget({ kind: 'community', tab: 'plugins' }), { line: 'plugins' });
  assert.deepEqual(communityTarget({ kind: 'community', tab: 'skills' }), { line: 'skills' });
  assert.deepEqual(communityTarget({ kind: 'your-skills' }), { line: 'tools', sub: 'skills' });
  assert.deepEqual(communityTarget({ kind: 'plugins' }), {});
  assert.deepEqual(communityTarget({ kind: 'example', id: 'abc' }), { line: 'examples', page: 'example:abc' });
  assert.deepEqual(communityTarget({ kind: 'examples' }), { line: 'examples' });
  assert.deepEqual(communityTarget(undefined), { line: 'examples' });
});
