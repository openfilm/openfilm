import assert from 'node:assert/strict';
import { test } from 'node:test';
import { loadActivityCover } from './activity-cover.ts';

const src = '/api/activities/featured/picture';
const picture = () => ({ src: '', onload: null, onerror: null } as unknown as HTMLImageElement);

test('an activity cover retries a transient failure and shows only a loaded picture', t => {
  t.mock.timers.enable({ apis: ['setTimeout'] });
  const image = picture(), seen: string[] = [];
  loadActivityCover(src, url => seen.push(url), image);
  assert.equal(image.src, src);
  image.onerror!(new Event('error'));
  assert.deepEqual(seen, []);
  t.mock.timers.tick(800);
  assert.equal(image.src, src + '?retry=1');
  image.onload!(new Event('load'));
  assert.deepEqual(seen, [image.src]);
});

test('a missing poster stays on the fallback after two retries and leaving the page cancels the timer', t => {
  t.mock.timers.enable({ apis: ['setTimeout'] });
  for (const leave of [true, false]) {
    const image = picture();
    const stop = loadActivityCover(src, () => assert.fail('no cover to show'), image);
    image.onerror!(new Event('error'));
    if (leave) stop();
    t.mock.timers.tick(800);
    if (!leave) {
      image.onerror!(new Event('error'));
      t.mock.timers.tick(3000);
      image.onerror!(new Event('error'));
    }
    t.mock.timers.tick(60_000);
    assert.equal(image.src, leave ? src : src + '?retry=2');
    assert.equal(image.onload, null);
    assert.equal(image.onerror, null);
  }
});
