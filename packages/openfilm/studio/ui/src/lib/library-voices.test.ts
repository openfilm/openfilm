import { test } from 'node:test';
import assert from 'node:assert/strict';
import { languageOf, voiceAccess, voiceKey, voiceLook, voiceRef, type LibraryVoice, type VoiceService } from './library-voices.ts';
import { privateVoiceAccess, type PrivateVoice } from './private-voices.ts';
import { referenceOf } from './own-references.ts';

const services: VoiceService[] = [
  { id: 'elevenlabs', name: 'ElevenLabs', models: [{ id: 'eleven_v4', name: 'Eleven v4' }, { id: 'eleven_v4_turbo', name: 'Eleven v4 Turbo' }] },
  { id: 'inworld', name: 'Inworld', models: [{ id: 'inworld-tts-2', name: 'TTS-2' }] },
  { id: 'cartesia', name: 'Cartesia', models: [{ id: 'sonic-3.6', name: 'Sonic 3.6' }] },
];
const provider = (id: string, source: 'file' | null, tts: string[]) => ({
  id, name: id, verbs: [], models: { tts: tts.map((m) => ({ id: m, name: m })) }, keysUrl: '', pricingUrl: '', env: '', source, envKey: false, last4: null, signIn: false, account: null,
});

test('a service is spoken with the person\'s own key for it first, else through OpenFilm when it offers that service\'s models', () => {
  const state = { providers: [
    provider('elevenlabs', 'file', ['eleven_v4', 'eleven_v4_turbo', 'eleven_multilingual_v2']),
    provider('openfilm', 'file', ['elevenlabs/eleven_v4', 'cartesia/sonic-3.6']),
    provider('inworld', null, ['inworld-tts-2']),
  ] };
  assert.deepEqual(voiceAccess(services, state), {
    elevenlabs: { via: 'elevenlabs', models: ['eleven_v4', 'eleven_v4_turbo'] },
    cartesia: { via: 'openfilm', models: ['cartesia/sonic-3.6'] },
  });
  /* no key of its own: through OpenFilm */
  assert.deepEqual(voiceAccess(services, { providers: state.providers.filter((p) => p.id !== 'elevenlabs') }), {
    elevenlabs: { via: 'openfilm', models: ['elevenlabs/eleven_v4'] },
    cartesia: { via: 'openfilm', models: ['cartesia/sonic-3.6'] },
  });
  assert.deepEqual(voiceAccess(services, null), {});
});

test('a selected voice model is used in Chat, whether direct or through OpenFilm', () => {
  const turbo = 'eleven_v4_turbo';
  const direct = provider('elevenlabs', 'file', ['eleven_v4', turbo]);
  const hosted = provider('openfilm', 'file', ['elevenlabs/eleven_v4', 'elevenlabs/' + turbo, 'elevenlabs/retired']);
  const voice: LibraryVoice = { provider: 'elevenlabs', id: 'reader', name: 'Reader', description: null, language: 'en', gender: null, age: null, accent: null, tags: [], sample: null };
  const how = (own: typeof direct) => voiceAccess(services, { providers: [own, hosted] }, turbo).elevenlabs;
  assert.deepEqual(how(direct), { via: 'elevenlabs', models: [turbo] });
  const via = how(provider('elevenlabs', 'file', ['eleven_v4']));
  assert.deepEqual(via, { via: 'openfilm', models: ['elevenlabs/' + turbo] });
  assert.match(referenceOf(voiceRef(voice, services[0]!, via)).facts, /--via openfilm --model elevenlabs\/eleven_v4_turbo --voice reader/);
  assert.deepEqual(voiceAccess(services, { providers: [hosted] }, 'retired'), {});
  assert.deepEqual(voiceAccess(services, { providers: [provider('elevenlabs', 'file', ['eleven_v4'])] }, turbo), {});
});

test('a private voice resolves the bare model id against its own models and keeps the service prefix', () => {
  const v: PrivateVoice = {
    uid: 'mine', id: 'reader', provider: 'openfilm', name: 'Reader', language: 'en', gender: null, age: null, accent: null, description: null, tags: [], sample: null,
    mine: true, status: 'ready', available: true, kind: 'clone', models: ['inworld/inworld-tts-2', 'inworld/inworld-tts-2-flash'], previewUrl: null, problem: null, updated: 0,
  };
  const flash = 'inworld-tts-2-flash';
  const selected = { via: 'openfilm', models: ['inworld/' + flash] };
  assert.deepEqual(privateVoiceAccess(v), { via: v.provider, models: v.models });
  assert.deepEqual(privateVoiceAccess(v, flash), selected);
  assert.deepEqual(privateVoiceAccess({ ...v, engine: 'inworld' }, flash), selected);
  assert.deepEqual(privateVoiceAccess({ ...v, provider: 'inworld', models: [flash] }, flash), { via: 'inworld', models: [flash] });
  assert.equal(privateVoiceAccess(v, 'other'), undefined);
  assert.equal(privateVoiceAccess({ ...v, available: false }, flash), undefined);
  assert.equal(privateVoiceAccess({ ...v, status: 'training' }, flash), undefined);
});

test('a voice is starred by its service and id, sorted by its language, and referred to with how to speak in it', () => {
  const v: LibraryVoice = { provider: 'cartesia', id: 'db6b', name: 'Skylar', description: 'Friendly', gender: 'f', age: null, language: 'en-US', accent: null, tags: [], sample: null };
  assert.equal(voiceKey(v), 'voice:cartesia/db6b');
  assert.equal(languageOf(v), 'en');
  assert.equal(languageOf({ ...v, language: null }), null);
  assert.deepEqual(voiceRef(v, services[2]!, { via: 'openfilm', models: ['cartesia/sonic-3.6'] }), {
    kind: 'voice', provider: 'cartesia', service: 'Cartesia', id: 'db6b', name: 'Skylar', via: 'openfilm', models: ['cartesia/sonic-3.6'], language: 'en-US', description: 'Friendly',
  });
});

test('a voice\'s picture is its own, the same each time, warm for a woman\'s voice and cool for a man\'s', () => {
  const v = { provider: 'inworld', id: 'Ashley', gender: 'f' as const, age: 'young' as const };
  assert.deepEqual(voiceLook(v), voiceLook({ ...v }));
  assert.notDeepEqual(voiceLook(v), voiceLook({ ...v, id: 'Mei' }));
  const hues = (look: { background: string }) => [...look.background.matchAll(/hsl\((\d+) /g)].map((m) => Number(m[1]));
  assert.ok(hues(voiceLook(v)).every((h) => h >= 300 || h <= 10), 'warm');
  assert.ok(hues(voiceLook({ ...v, gender: 'm' })).every((h) => h >= 180 && h <= 250), 'cool');
});
