import { test } from 'node:test';
import assert from 'node:assert/strict';
import { catalogOf, defaultOf, keyOf, makerOf, takesNoKey, wayOf } from './catalog.mjs';

/* three services: OpenFilm's (credits, runs ElevenLabs' and fal's models), ElevenLabs with a key, and this computer */
const openfilm = { id: 'openfilm', name: 'OpenFilm', env: '', verbs: ['tts', 'video'], models: {
  tts: [{ id: 'elevenlabs/eleven_v4', name: 'ElevenLabs Eleven v4' }, { id: 'inworld/inworld-tts-2', name: 'Inworld TTS-2' }],
  video: [{ id: 'fal/seedance-2.0', name: 'Seedance 2.0' }],
} };
const elevenlabs = { id: 'elevenlabs', name: 'ElevenLabs', env: '', verbs: ['tts', 'music'], models: {
  tts: [{ id: 'eleven_v4', name: 'Eleven v4' }, { id: 'eleven_v4_turbo', name: 'Eleven v4 Turbo' }],
  music: [{ id: 'music_v2', name: 'Music v2' }],
} };
const pexels = { id: 'pexels', name: 'Pexels', env: '', verbs: ['image-search'], models: {} };
const local = { id: 'local', name: 'Local services', env: '', verbs: ['asr'], models: { asr: [{ id: 'whisper-small', name: 'Whisper Small' }] }, ready: () => true };
const ALL = [elevenlabs, pexels, local, openfilm];
const settings = (/** @type {Record<string, unknown>} */ over = {}) => ({ keys: {}, use: {}, model: {}, pin: [], off: [], custom: [], accounts: {}, others: {}, libraryOff: false, ...over });

test('a model is named by its maker and its id there, OpenFilm\'s the same way', () => {
  assert.equal(keyOf('elevenlabs', 'eleven_v4'), 'elevenlabs/eleven_v4');
  assert.equal(keyOf('openfilm', 'elevenlabs/eleven_v4'), 'elevenlabs/eleven_v4');
  assert.equal(keyOf('pexels', ''), 'pexels', 'a service that names no models is itself');
  assert.equal(makerOf('fal/fal-ai/flux-2-pro'), 'fal');
  assert.equal(makerOf('pexels'), 'pexels');
});

test('one entry per model: run with credits and with the maker\'s own key, OpenFilm\'s recommended first', () => {
  const tts = catalogOf(ALL, settings({ keys: { openfilm: 'of-key', elevenlabs: 'el-key' } }), 'tts');
  assert.deepEqual(tts.map((e) => e.key), ['elevenlabs/eleven_v4', 'inworld/inworld-tts-2', 'elevenlabs/eleven_v4_turbo']);
  assert.deepEqual(catalogOf([...ALL, { id: 'inworld', name: 'Inworld', env: '', verbs: [], models: {} }], settings(), 'tts').map((e) => e.name), ['Eleven v4', 'TTS-2', 'Eleven v4 Turbo'],
    'a model\'s name without its maker\'s in front, the maker\'s own when it is here');
  const v4 = tts[0];
  assert.equal(v4.recommended, true);
  assert.equal(v4.maker, 'elevenlabs');
  assert.deepEqual(v4.ways.map((w) => [w.via, w.model, w.pays, w.ready]),
    [['elevenlabs', 'eleven_v4', 'key', true], ['openfilm', 'elevenlabs/eleven_v4', 'credits', true]], 'the person\'s own key before their credits');
  assert.equal(wayOf(v4)?.via, 'elevenlabs');
  assert.equal(wayOf(v4, 'openfilm')?.via, 'openfilm', 'a way asked for by name');
  assert.equal(tts[1].maker, 'inworld', 'a model OpenFilm runs whose maker is not connected here is still its maker\'s');
  /* voices are found with voice-over's models */
  assert.deepEqual(catalogOf(ALL, settings(), 'voice').map((e) => e.key), tts.map((e) => e.key));
});

test('what can run: none, credits, a free service, this computer', () => {
  const none = catalogOf(ALL, settings(), 'tts');
  assert.ok(none.every((e) => !wayOf(e)), 'nothing connected: nothing runs');
  assert.equal(wayOf(catalogOf(ALL, settings({ keys: { openfilm: 'k' } }), 'video')[0])?.pays, 'credits');
  const search = catalogOf(ALL, settings({ keys: { pexels: 'p' } }), 'image-search');
  assert.deepEqual(search.map((e) => [e.key, e.name, wayOf(e)?.pays]), [['pexels', 'Pexels', 'key']]);
  assert.deepEqual(catalogOf(ALL, settings(), 'asr').map((e) => [e.key, wayOf(e)?.pays]), [['local/whisper-small', 'free']]);
});

test('a service that takes no key at all: on this computer, or open to everyone; not one that only works without', () => {
  const open = { id: 'collection', name: 'A collection', env: '', key: { hosts: [] }, keyless: true, verbs: ['image-search'], models: {} };
  const free = { ...open, id: 'free', key: { hosts: ['api.example.com'] } };
  assert.deepEqual([local, open, free, pexels].map(takesNoKey), [true, true, false, false]);
  /* connected with nothing pasted, it is free */
  assert.deepEqual(catalogOf([open], settings({ keys: { collection: '' } }), 'image-search')[0].ways.map((w) => [w.pays, w.ready]), [['free', true]]);
  assert.equal(catalogOf([open], settings(), 'image-search')[0].ways[0].ready, false, 'nothing is asked of it before the person connects it');
});

test('with no choice: OpenFilm\'s recommended model, run with the person\'s own key when they have one', () => {
  assert.deepEqual(defaultOf(ALL, settings({ keys: { openfilm: 'k' } }), 'tts'), { key: 'elevenlabs/eleven_v4', via: 'openfilm', model: 'elevenlabs/eleven_v4', chosen: false });
  assert.deepEqual(defaultOf(ALL, settings({ keys: { openfilm: 'k', elevenlabs: 'e' } }), 'tts'), { key: 'elevenlabs/eleven_v4', via: 'elevenlabs', model: 'eleven_v4', chosen: false });
  assert.deepEqual(defaultOf(ALL, settings({ keys: { elevenlabs: 'e' } }), 'music'), { key: 'elevenlabs/music_v2', via: 'elevenlabs', model: 'music_v2', chosen: false }, 'no OpenFilm: the first that can run');
  assert.deepEqual(defaultOf(ALL, settings(), 'video'), { key: 'fal/seedance-2.0', via: null, model: 'fal/seedance-2.0', chosen: false }, 'nothing can run it: the recommended one, shown with what it needs');
  assert.equal(defaultOf(ALL, settings(), 'translate'), null, 'nothing here makes it');
});

test('a chosen model: its first ready way unless the way was chosen too; never swapped for another model', () => {
  const chose = (/** @type {Record<string, unknown>} */ over) => settings({ use: { tts: 'openfilm' }, model: { tts: 'inworld/inworld-tts-2' }, ...over });
  assert.deepEqual(defaultOf(ALL, chose({ keys: { openfilm: 'k' } }), 'tts'), { key: 'inworld/inworld-tts-2', via: 'openfilm', model: 'inworld/inworld-tts-2', chosen: true });
  assert.deepEqual(defaultOf(ALL, chose({}), 'tts'), { key: 'inworld/inworld-tts-2', via: null, model: 'inworld/inworld-tts-2', chosen: true }, 'it cannot run now: still the one chosen');
  /* Eleven v4 chosen with credits: the person's key runs it once connected, unless they chose credits for it too */
  const v4 = { use: { tts: 'openfilm' }, model: {} };
  assert.equal(/** @type {{ via: string }} */ (defaultOf(ALL, settings({ ...v4, keys: { openfilm: 'k', elevenlabs: 'e' } }), 'tts')).via, 'elevenlabs');
  assert.equal(/** @type {{ via: string }} */ (defaultOf(ALL, settings({ ...v4, pin: ['tts'], keys: { openfilm: 'k', elevenlabs: 'e' } }), 'tts')).via, 'openfilm');
  assert.deepEqual(defaultOf(ALL, settings({ use: { music: '' } }), 'music'), { off: true }, 'turned off');
});

test('a service chosen for a kind it makes no more stays chosen: nothing is made with credits in its place', () => {
  const keys = { openfilm: 'k', elevenlabs: 'e' };
  for (const pin of [[], ['video']]) {
    assert.deepEqual(defaultOf(ALL, settings({ keys, use: { video: 'elevenlabs' }, pin }), 'video'), { key: 'elevenlabs', via: null, model: '', chosen: true });
    /* nor with another key of theirs */
    assert.deepEqual(defaultOf(ALL, settings({ keys, use: { tts: 'local' }, pin }), 'tts'), { key: 'local', via: null, model: '', chosen: true });
  }
});
