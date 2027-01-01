import assert from 'node:assert/strict';
import { readdirSync } from 'node:fs';
import { test } from 'node:test';
import { usedConnectors } from './connector-uses.ts';
import { MODELS, offerNow, offerSaid, offersFirst, rowsOf } from './home-cards.ts';
import { isThing, partsOf } from './home-page.ts';
import { SCENES } from './scene-cards.ts';

const covers = new Set(readdirSync(new URL('../components/chat-home/covers/', import.meta.url)).filter((name) => name.endsWith('.webp')).map((name) => name.slice(0, -5)));

test('each row is the console\'s, or the app\'s own where it says nothing', () => {
  const ours = rowsOf(null);
  for (const { id } of [...ours.tools, ...ours.models]) assert.ok(isThing(id), id);
  assert.deepEqual(rowsOf({ tools: [{ id: 'scene:book' }], models: null }), { tools: [{ id: 'scene:book' }], models: ours.models, activities: null });
  const custom = [{ id: 'connector:jianying' }, { id: 'connector:libtv' }] as const;
  assert.deepEqual(rowsOf({ tools: custom }).tools, custom);
  assert.deepEqual(rowsOf({ activities: ['b', 'a'] }).activities, ['b', 'a']);
});

test('the default tools alternate available skills and connectors with their own covers', () => {
  const tools = rowsOf(null).tools.map(card => card.id);
  const connectors = usedConnectors();
  assert.deepEqual(tools, [
    'scene:follow-video', 'connector:blender', 'scene:footage-to-film', 'connector:notion',
    'scene:package-talk', 'connector:davinci-resolve', 'scene:clean-talk', 'connector:shutterstock',
    'scene:add-captions', 'connector:figma', 'scene:make-shorter', 'connector:feishu',
    'scene:product-ad', 'connector:libtv', 'scene:translate-video', 'connector:jianying',
  ]);
  assert.equal(new Set(tools).size, tools.length);
  for (const [i, tool] of tools.entries()) {
    const { kind, id } = partsOf(tool);
    assert.equal(kind, i % 2 === 0 ? 'scene' : 'connector', tool);
    if (kind === 'scene') assert.ok(SCENES.some(scene => scene.id === id && !scene.archived), tool);
    else {
      assert.ok(connectors.has(id), tool);
      assert.ok(covers.has(`ground-${id}`), tool);
    }
  }
});

test('the app\'s own row of models has those with a lower price first, and one the console wrote is as it was written', () => {
  const offer = { share: 0.8, until: null }, cards = [{ id: 'a', offer: null }, { id: 'b', offer }, { id: 'c' }, { id: 'd', offer }], ids = (row: readonly { id: string }[]) => row.map(({ id }) => id).join('');
  assert.equal(ids(offersFirst(rowsOf(null).models, cards)), 'bdac');
  assert.equal(ids(offersFirst(rowsOf({ models: [{ id: 'model:a/b' }] }).models, cards)), 'abcd');
});

test('every skill there is and every model known has a cover', () => {
  for (const scene of SCENES) if (!scene.archived) assert.ok(covers.has(`scene-${scene.id}`), scene.id);
  for (const name of Object.values(MODELS)) assert.ok(covers.has(`model-${name}`), name);
});

test('a price below the maker\'s is told while it lasts, as the service has it where it says', () => {
  const flash = 'volcengine/doubao-seedance-2-6-flash-261215', before = Date.parse('2027-01-31T15:59:00Z'), after = Date.parse('2027-01-31T16:00:00Z');
  assert.equal(offerNow(flash, undefined, before)?.share, 0.88);
  assert.equal(offerNow(flash, undefined, after), null);
  assert.equal(offerNow(flash, null, before), null);
  assert.deepEqual(offerNow('a/b', { share: 0.5, until: '2027-02-01T00:00:00Z' }, before), { share: 0.5, until: '2027-02-01T00:00:00Z' });
  assert.equal(offerNow('a/b', undefined, before), null);
  /* one with no end given: said for a while from here, and for as long as the service says it */
  const wan = 'openrouter/alibaba/wan-3.0', later = Date.parse('2027-06-01T00:00:00Z');
  assert.deepEqual(offerNow(wan, undefined, before), { share: 0.78, until: null });
  assert.equal(offerNow(wan, undefined, later), null);
  assert.deepEqual(offerNow(wan, { share: 0.78, until: null }, later), { share: 0.78, until: null });
  assert.equal(offerNow(wan, null, before), null);
  /* as openfilm.dev has them on 2026-12-25 */
  const listed = Object.keys(MODELS).flatMap((key) => { const offer = offerNow(key, undefined, Date.parse('2026-12-26T00:00:00Z')); return offer ? [`${key.split('/').at(-1)} ${offer.share}`] : []; });
  assert.deepEqual(listed, ['doubao-seedance-2-6-flash-261215 0.88', 'happywan 0.64', 'muse-video-2 0.6', 'wan-3.0 0.78', 'doubao-seedance-2-0-fast-260128 0.6', 'doubao-seedance-2-0-mini-260615 0.5']);
  const said = (share: number, language: 'zh-CN' | 'en') => offerSaid({ share }, language);
  assert.deepEqual([said(0.88, 'zh-CN'), said(0.7, 'zh-CN'), said(0.75, 'zh-CN'), said(0.88, 'en'), said(0.754, 'en')], ['8.8 折', '7 折', '7.5 折', '−12%', '−24%']);
});
