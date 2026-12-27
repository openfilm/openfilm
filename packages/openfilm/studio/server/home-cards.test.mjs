import assert from 'node:assert/strict';
import { createHash } from 'node:crypto';
import { mkdtempSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { test } from 'node:test';
import { homeCards, readHomeCards } from './home-cards.mjs';

const PNG = Buffer.from('iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mNk+M9QDwADhgGAWjR9awAAAABJRU5ErkJggg==', 'base64');
const BLOB = `https://openfilm.dev/library/community/v1/blobs/${createHash('sha256').update(PNG).digest('hex')}`;

test('the rows are read as they are written, and what is no card is left out', () => {
  const read = readHomeCards({
    tools: [{ id: 'scene:add-captions' }, { id: 'connector:figma', title: { en: ' Figma ', 'zh-CN': 'Figma' }, text: { en: 'Frames in' }, image: BLOB }, { id: 'scene:add-captions' }, { id: 'model:a/b' }, { id: 'voice:a/b' }, null, 'scene:x'],
    models: [{ id: 'model:openrouter/alibaba/wan-3.0' }, { id: 'model:fal/kling-4.5-preview' }, { id: 'model:fal' }, { id: 'scene:add-captions' }],
  });
  assert.deepEqual(read.tools, [
    { id: 'scene:add-captions', title: {}, text: {}, picture: null },
    { id: 'connector:figma', title: { en: 'Figma', 'zh-CN': 'Figma' }, text: { en: 'Frames in' }, picture: BLOB },
  ]);
  assert.deepEqual(read.models?.map(({ id }) => id), ['model:openrouter/alibaba/wan-3.0', 'model:fal/kling-4.5-preview']);
  assert.deepEqual(readHomeCards({ activities: ['2026-12-25-hello', '../up', 4, 'walk', 'walk'] }).activities, ['2026-12-25-hello', 'walk']);
  for (const none of [null, undefined, 'x', {}, { tools: [] }, { tools: [{ id: 'nonsense' }] }]) assert.deepEqual(readHomeCards(none), { tools: null, models: null, activities: null }, 'a row with nothing in it is the app\'s own');
});

test('a picture is read here, from the Community\'s own files alone; what is written on this computer stands first', async () => {
  const home = mkdtempSync(join(tmpdir(), 'home-cards-')), asked = [];
  const get = async (url) => { asked.push(String(url)); return new Response(PNG, { headers: { 'content-length': String(PNG.length) } }); };
  const create = { tools: [{ id: 'scene:add-captions', image: BLOB }, { id: 'connector:figma', image: 'https://elsewhere.example/a.png' }] };
  const cards = homeCards({ get, home, featured: async () => ({ create }) });
  assert.deepEqual((await cards.list()).tools?.map(({ id, picture }) => [id, picture]), [['scene:add-captions', true], ['connector:figma', true]]);
  assert.equal((await cards.list()).models, null);
  assert.deepEqual(await cards.picture('scene:add-captions'), PNG);
  assert.equal(await cards.picture('connector:figma'), null, 'nobody else\'s address is asked');
  assert.equal(await cards.picture('scene:none'), null);
  assert.deepEqual(asked, [BLOB]);

  writeFileSync(join(home, 'mine.png'), PNG);
  writeFileSync(join(home, 'home-cards.json'), JSON.stringify({ models: [{ id: 'model:fal/kling-4.5-preview', image: 'mine.png' }, { id: 'model:a/b', image: '../mine.png' }] }));
  const both = await cards.list();
  assert.deepEqual([both.tools?.length, both.models?.length], [2, 2]);
  assert.deepEqual(await cards.picture('model:fal/kling-4.5-preview'), PNG);
  assert.equal(await cards.picture('model:a/b'), null);
  assert.deepEqual(await homeCards({ get, home: join(home, 'none'), featured: async () => { throw new Error('no line'); } }).list(), { tools: null, models: null, activities: null });
});
