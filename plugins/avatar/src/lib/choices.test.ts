import assert from 'node:assert/strict';
import { test } from 'node:test';
import type { CatalogModel, LibraryVoice, ProvidersState } from 'openfilm/studio';
import { choices, voiceChoices } from './choices.ts';

function state(catalog: ProvidersState['catalog'], defaults: ProvidersState['defaults'] = {}): ProvidersState {
  return { catalog, defaults, providers: [], custom: [], use: {}, model: {}, librarySearch: null,
    signingIn: { provider: null, error: null, errorFor: null } };
}

const own = { via: 'elevenlabs', model: 'eleven_v4' };
const credits = { via: 'openfilm', model: 'elevenlabs/eleven_v4' };
const speech: CatalogModel = {
  key: credits.model, maker: own.via, name: 'Eleven v4', clones: 'also',
  ways: [{ ...own, pays: 'key', ready: true }, { ...credits, pays: 'credits', ready: true }],
};

test('follow the selected payment method until the person explicitly picks another', () => {
  const providers = state({ tts: [speech] }, { tts: { key: speech.key, ...credits, chosen: true } });
  const current = choices(providers, 'tts', null);
  assert.deepEqual(current.pick, credits);
  assert.equal(current.way?.maker, 'elevenlabs', 'the voice library belongs to the maker even on credits');
  assert.equal(current.way?.pays, 'credits');
  assert.deepEqual(choices(providers, 'tts', own).pick, own);
  assert.equal(choices(providers, 'tts', { via: 'openfilm', model: own.model }).pick, null);
});

test('a disconnected key chosen here or pinned in Settings never silently switches to credits', () => {
  const disconnected = { ...speech, ways: speech.ways.map(w => ({ ...w, ready: w.pays === 'credits' })) };
  const providers = state({ tts: [disconnected] });
  assert.deepEqual(choices(providers, 'tts', null).pick, credits, 'unselected and only credits are ready');
  const pinned = state(providers.catalog, { tts: { key: speech.key, model: own.model, via: null, chosen: true } });
  for (const selected of [choices(providers, 'tts', own), choices(pinned, 'tts', null)]) {
    assert.deepEqual(selected.pick, own);
    assert.equal(selected.way?.ready, false);
  }
});

test('turning off speech in Settings also prevents an earlier local pick from running', () => {
  const off = state({ tts: [speech] }, { tts: { off: true } });
  assert.equal(choices(off, 'tts', null).way, undefined);
  assert.equal(choices(off, 'tts', credits).way, undefined);
  assert.equal(choices(null, 'tts', null).pick, null);
});

test('the model menu and automatic selection exclude dialogue and clone-only speech models', () => {
  const model = (id: string): CatalogModel => ({ key: 'doubao/' + id, maker: 'doubao', name: id,
    ways: [{ via: 'doubao', model: id, pays: 'key', ready: true }] });
  const providers = state({ tts: [{ ...model('podcast'), dialogue: true }, { ...model('clone'), clones: 'only' }, speech] });
  const tts = choices(providers, 'tts', null);
  assert.deepEqual(tts.pick, own);
  assert.deepEqual(['podcast', 'clone', own.model, credits.model].filter(id => tts.filter({ id })), [own.model, credits.model]);
  assert.equal(choices(providers, 'tts', { via: 'doubao', model: 'podcast' }).pick, null);
});

test('a speech service without named models can be chosen without sending an empty model id', () => {
  const azure: CatalogModel = { key: 'azure', maker: 'azure', name: 'Microsoft Azure',
    ways: [{ via: 'azure', model: '', pays: 'key', ready: true }] };
  const tts = choices(state({ tts: [speech, azure] }), 'tts', { via: 'azure' });
  assert.deepEqual(tts.pick, { via: 'azure' });
  assert.equal(tts.filter({ id: '' }), true);
});

test('a regular video default or a clip-only lip sync model cannot animate a portrait', () => {
  const video = (model: string, spec: CatalogModel['ways'][number]['spec']): CatalogModel => ({
    key: 'fal/' + model, maker: 'fal', name: model, ways: [{ via: 'fal', model, spec, pays: 'key', ready: true }],
  });
  const providers = state({ video: [
    video('seedance', { refs: 9, voice: true }), video('sync-3', { needs: 'audio', refs: 0 }),
    video('omnihuman-v2', { needs: 'audio', refs: 1 }),
  ] }, { video: { key: 'fal/seedance', via: 'fal', model: 'seedance', chosen: true } });
  const avatar = choices(providers, 'video', null);
  assert.deepEqual(avatar.pick, { via: 'fal', model: 'omnihuman-v2' });
  assert.equal(avatar.filter({ id: 'sync-3' }), false);
  assert.equal(avatar.filter({ id: 'seedance' }), false);
  assert.equal(avatar.filter({ id: 'omnihuman-v2' }), true);
});

test('prefer the editor language, then featured voices, preserving ties and excluding pairs and other makers', () => {
  const voice = (id: string, language: string | null, extra?: Partial<LibraryVoice>): LibraryVoice => ({
    id, language, provider: 'elevenlabs', name: id, description: null, gender: null, age: null, accent: null,
    tags: [], sample: null, ...extra,
  });
  const voices = [
    voice('other', 'zh', { provider: 'doubao' }), voice('duo', 'zh', { pair: true }),
    voice('unknown', null), voice('featured', 'en-US', { featured: true }),
    voice('local', 'zh_TW'), voice('top', 'ZH-cn', { featured: true }), voice('local2', 'zh'),
  ];
  assert.deepEqual(voiceChoices(voices, own.via, 'zh-CN').map(v => v.id), ['top', 'local', 'local2', 'featured', 'unknown']);
});
