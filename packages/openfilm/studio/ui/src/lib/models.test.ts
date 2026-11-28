import assert from 'node:assert/strict';
import { test } from 'node:test';
import { connectOf, keyOf, otherWayOf, pickOf, resolvePick, wayOf, type CatalogModel } from './models.ts';
import type { ProvidersState } from './providers.ts';

const v4: CatalogModel = { key: 'elevenlabs/eleven_v4', name: 'Eleven v4', maker: 'elevenlabs', recommended: true, ways: [
  { via: 'elevenlabs', model: 'eleven_v4', pays: 'key', ready: true },
  { via: 'openfilm', model: 'elevenlabs/eleven_v4', pays: 'credits', ready: true },
] };
const tts2: CatalogModel = { key: 'inworld/inworld-tts-2', name: 'TTS-2', maker: 'inworld', ways: [{ via: 'openfilm', model: 'inworld/inworld-tts-2', pays: 'credits', ready: false }] };
const state = {
  providers: [{ id: 'elevenlabs', name: 'ElevenLabs' }, { id: 'openfilm', name: 'OpenFilm' }],
  catalog: { tts: [v4, tts2] },
  defaults: { tts: { key: v4.key, via: 'elevenlabs', model: 'eleven_v4', chosen: false } },
} as unknown as ProvidersState;

test('a place\'s pick: the model it names, the way it names while that runs; else the default', () => {
  assert.equal(keyOf('openfilm', 'elevenlabs/eleven_v4'), keyOf('elevenlabs', 'eleven_v4'));
  const follows = resolvePick(state, 'tts', null);
  assert.deepEqual([follows?.entry.key, follows?.way?.via, follows?.following], [v4.key, 'elevenlabs', true]);
  const credits = resolvePick(state, 'tts', { via: 'openfilm', model: 'elevenlabs/eleven_v4' });
  assert.deepEqual([credits?.entry.key, credits?.way?.pays, credits?.following], [v4.key, 'credits', false]);
  const cannot = resolvePick(state, 'tts', { via: 'openfilm', model: 'inworld/inworld-tts-2' });
  assert.deepEqual([cannot?.entry.key, cannot?.way], [tts2.key, null], 'a model that cannot run is still the one picked');
});

test('a model\'s ways: the first ready, the other one, the pick that runs it, and what connects one that cannot run', () => {
  assert.equal(wayOf(v4)?.via, 'elevenlabs');
  assert.equal(otherWayOf(v4, wayOf(v4))?.pays, 'credits');
  assert.deepEqual(pickOf(v4, v4.ways[1]), { via: 'openfilm', model: 'elevenlabs/eleven_v4' });
  assert.deepEqual(connectOf(state, tts2), { provider: 'openfilm' }, 'no key of its own here: the OpenFilm account');
  assert.deepEqual(connectOf(state, { ...v4, ways: v4.ways.map((w) => ({ ...w, ready: false })) }), { provider: 'openfilm' }, 'signing in first, when OpenFilm runs it');
  assert.deepEqual(connectOf(state, { ...v4, ways: [{ ...v4.ways[0]!, ready: false }] }), { provider: 'elevenlabs' }, 'else its maker\'s key');
});

test('Volcengine\'s Ark and its Doubao Speech are one service to the person: one chip, connected when either is', async () => {
  const { foldGroups, groupLead, membersOf } = await import('./providers.ts');
  const p = (id: string, source: 'file' | null, verbs: string[]) => ({ id, name: id, verbs, models: {}, source }) as never;
  const rows = [p('volcengine', null, ['video', 'image']), p('doubao', 'file', ['tts', 'asr']), p('openai', null, ['image'])];
  const folded = foldGroups(rows) as unknown as { id: string; source: string | null; verbs: string[] }[];
  assert.deepEqual(folded.map((x) => [x.id, x.source, x.verbs]), [['volcengine', 'file', ['video', 'image', 'tts', 'asr']], ['openai', null, ['image']]]);
  assert.equal(groupLead('doubao'), 'volcengine');
  assert.deepEqual(membersOf('volcengine', rows).map((x: { id: string }) => x.id), ['volcengine', 'doubao']);
  assert.deepEqual(membersOf('openai', rows).map((x: { id: string }) => x.id), ['openai']);
});
