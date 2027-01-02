import { test } from 'node:test';
import assert from 'node:assert/strict';
import { entryIn, watchBuild } from './fresh-page.ts';
import type { SideSpot } from './side-history.ts';

function memory() {
  const data = new Map<string, string>();
  return { data, getItem: (k: string) => data.get(k) ?? null, setItem: (k: string, v: string) => void data.set(k, v), removeItem: (k: string) => void data.delete(k) };
}
const activity: SideSpot = { page: 'community', line: 'activity:city-walk', item: null, sub: null };
const window = (more: Partial<Parameters<typeof watchBuild>[0]> = {}) => {
  const seen = { reloads: 0 }, storage = memory();
  const watch = watchBuild({
    entry: () => '/assets/main-old.js', latest: async () => '/assets/main-new.js', idle: () => true, place: () => activity,
    reload: () => { seen.reloads += 1; }, storage, wait: async () => {}, ...more,
  });
  return { seen, storage, watch };
};

test('the file a page starts from, in the address as it is served', () => {
  assert.equal(entryIn('<script>var t</script>\n<script type="module" crossorigin src="/assets/main-CLfaGFJW.js"></script>'), '/assets/main-CLfaGFJW.js');
  assert.equal(entryIn('<script crossorigin src="/a.js" type="module"></script>'), '/a.js');
  assert.equal(entryIn('<p>Not built yet</p>'), null);
});

test('built anew under the window: it loads itself again, with the place it was going to', async () => {
  const { seen, storage, watch } = window();
  /* two files of one page missing at once are one reload */
  assert.deepEqual(await Promise.all([watch.missing(), watch.missing()]), [true, true]);
  assert.equal(seen.reloads, 1);
  assert.deepEqual(JSON.parse(storage.data.get('openfilm-studio:place-before')!), activity);
});

test('the same build, no answer, or a build under way: the page says it failed, and is asked again at the next try', async () => {
  const answers: (string | null)[] = ['/assets/main-old.js', null, '/assets/main-new.js'];
  const { seen, watch } = window({ latest: async () => answers.shift()! });
  assert.equal(await watch.missing(), false);
  assert.equal(await watch.missing(), false);
  assert.equal(seen.reloads, 0);
  assert.equal(await watch.missing(), true);
  assert.equal(await window({ latest: async () => { throw new TypeError('offline'); } }).watch.missing(), false);
});

test('one build is loaded once: a stale copy of the page does not go round and round', async () => {
  const { seen, storage, watch } = window();
  await watch.missing();
  assert.equal(await window({ storage, reload: () => { seen.reloads += 1; } }).watch.missing(), false);
  assert.equal(await window({ storage: null }).watch.missing(), false);
  assert.equal(seen.reloads, 1);
});

test('an edit on its way is written first', async () => {
  let writing = 3;
  const order: string[] = [];
  await window({ idle: () => writing === 0, wait: async () => { writing -= 1; order.push('wait'); }, reload: () => order.push('reload') }).watch.missing();
  assert.deepEqual(order, ['wait', 'wait', 'wait', 'reload']);
});
