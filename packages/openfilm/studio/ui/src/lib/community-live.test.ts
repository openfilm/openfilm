import { test } from 'node:test';
import assert from 'node:assert/strict';
import { heardFromStudio, refreshCommunity, onCommunityChange, SPREAD_MS, type CommunityChange } from './community-live.ts';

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

test('visits publish a changed revision once, only when the background read finishes', async (t) => {
  let changes = 0;
  t.after(onCommunityChange((event) => { if (event.change === 'index') changes++; }));
  const pending: Array<(r: Response) => void> = [];
  t.mock.method(globalThis, 'fetch', () => new Promise<Response>((resolve) => pending.push(resolve)));
  const first = refreshCommunity();
  assert.equal(first, refreshCommunity());
  assert.equal(changes, 0);
  pending.shift()!(Response.json({ revision: 'first' }));
  await first;
  assert.equal(changes, 1);
  const same = refreshCommunity();
  pending.shift()!(Response.json({ revision: 'first' }));
  await same;
  const retry = refreshCommunity();
  pending.shift()!(Response.json({ retryAfterMs: 8300 }));
  assert.equal(await retry, 8300);
  assert.equal(changes, 1);
  const reordered = refreshCommunity();
  pending.shift()!(Response.json({ revision: 'reordered' }));
  await reordered;
  assert.equal(changes, 2);
});

test('a private badge invalidation is immediate and carries no client authority', t => {
  const changes: CommunityChange[] = [];
  t.after(onCommunityChange(change => changes.push(change)));
  heardFromStudio({change:'badges',live:true});
  assert.deepEqual(changes,[{change:'badges'}]);
});
