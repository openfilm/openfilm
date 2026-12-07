import { test } from 'node:test';
import assert from 'node:assert/strict';
import { heardFromStudio, onCommunityChange, SPREAD_MS, type CommunityChange } from './community-live.ts';

test('counts said with a change are told at once; what is read again for one is told within a moment, kinds put together', (t) => {
  t.mock.timers.enable({ apis: ['setTimeout'] });
  const heard: CommunityChange[] = [];
  const stop = onCommunityChange((c) => heard.push(c));
  t.after(stop);
  const items = { 'example:maker/rain': { likes: 2, comments: 1 } };
  heardFromStudio({ change: 'social', ids: ['example:maker/rain'], items });
  assert.deepEqual(heard, [{ change: 'social', ids: ['example:maker/rain'], items }], 'nothing to read: in place now');
  /* every OpenFilm told at once: each reads again at its own moment, several changes as one */
  heardFromStudio({ change: 'index' });
  heardFromStudio({ change: 'social', ids: ['example:maker/snow'] });
  heardFromStudio({ change: 'social', ids: ['*'] });
  heardFromStudio({ change: 'index' });
  assert.equal(heard.length, 1);
  t.mock.timers.tick(SPREAD_MS);
  assert.deepEqual(heard.slice(1), [{ change: 'index' }, { change: 'social', ids: ['*'] }]);
});
