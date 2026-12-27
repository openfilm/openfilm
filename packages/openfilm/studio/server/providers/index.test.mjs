import { test, before } from 'node:test';
import assert from 'node:assert/strict';
import { mkdtempSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { takesNoKey } from './catalog.mjs';
import { chooseProvider, listProviders, servicesReady, shownChoices } from './index.mjs';

/* OpenFilm's service is asked what it offers: nowhere here (a port that refuses at once) */
process.env.OPENFILM_API_URL ??= 'http://127.0.0.1:9';

before(async () => {
  /* the services, from their plugins */
  await servicesReady();
  /* this machine's own keys must not decide these */
  process.env.OPENFILM_HOME = mkdtempSync(join(tmpdir(), 'of-routing-'));
  for (const name of ['ELEVENLABS_API_KEY', 'OPENAI_API_KEY', 'GEMINI_API_KEY', 'GOOGLE_API_KEY', 'FAL_KEY', 'PEXELS_API_KEY', 'PIXABAY_API_KEY', 'BRAVE_API_KEY', 'TAVILY_API_KEY', 'GROQ_API_KEY', 'AZURE_SPEECH_KEY', 'DOUBAO_ASR_API_KEY', 'MIMO_API_KEY', 'KEENABLE_API_KEY', 'FIRECRAWL_API_KEY']) delete process.env[name];
});

const settings = (keys = {}, use = {}) => ({ keys, use, model: {} });
const id = async (promise) => (await promise)?.id ?? null;

test('the own-key providers, then Local services and ComfyUI, in the order Settings lists them', () => {
  assert.deepEqual(listProviders().map((p) => p.id), ['elevenlabs', 'inworld', 'cartesia', 'openai', 'google', 'fal', 'openrouter', 'volcengine', 'pexels', 'pixabay', 'brave', 'tavily', 'groq', 'azure', 'doubao', 'dashscope', 'mimo', 'keenable', 'fishaudio', 'firecrawl', 'wikimedia-commons', 'nasa', 'internet-archive', 'openfilm', 'local', 'comfyui']);
});

test('each provider paid with a key of its own links its own pricing page; OpenFilm\'s service, Local services and the public collections none', () => {
  for (const p of listProviders()) {
    if (p.signIn || takesNoKey(p)) assert.equal(p.pricingUrl, undefined, p.id);
    else assert.match(p.pricingUrl ?? '', /^https:\/\//, p.id);
  }
});

test('nothing serves a kind of media nobody chose, even with a key that could', async () => {
  const keys = { openai: 'sk-0123456789', fal: 'fal-0123456789' };
  assert.equal(await id(chooseProvider('tts', { settings: settings(keys) })), null);
  assert.equal(await id(chooseProvider('video', { settings: settings(keys, { video: 'fal' }) })), 'fal');
});

test('the person\'s choice serves while it can; a key gone serves nothing', async () => {
  const keys = { elevenlabs: 'xi-0123456789', google: 'AIza-0123456789' };
  assert.equal(await id(chooseProvider('tts', { settings: settings(keys, { tts: 'google' }) })), 'google');
  assert.equal(await id(chooseProvider('voice', { settings: settings(keys, { tts: 'google' }) })), 'google');
  assert.equal(await id(chooseProvider('asr', { settings: settings(keys, { asr: 'google' }) })), 'google');
  assert.equal(await id(chooseProvider('tts', { settings: settings({}, { tts: 'google' }) })), null);
});

test('voices always come from the provider that does voice-over, whatever else can list them', async () => {
  const keys = { elevenlabs: 'xi-0123456789', google: 'AIza-0123456789' };
  for (const use of [{ tts: 'google' }, { tts: 'elevenlabs' }]) {
    assert.equal(await id(chooseProvider('voice', { settings: settings(keys, use) })), await id(chooseProvider('tts', { settings: settings(keys, use) })));
  }
  assert.equal(await id(chooseProvider('voice', { via: 'google', settings: settings(keys) })), 'google');
});

test('--via names one: it must exist, do the verb and have a key, or it says why', async () => {
  const keys = { elevenlabs: 'xi-0123456789' };
  assert.equal(await id(chooseProvider('sfx', { via: 'elevenlabs', settings: settings(keys) })), 'elevenlabs');
  await assert.rejects(chooseProvider('sfx', { via: 'acme', settings: settings(keys) }), /no provider "acme"/);
  await assert.rejects(chooseProvider('video', { via: 'elevenlabs', settings: settings(keys) }), /ElevenLabs does not do video/);
  await assert.rejects(chooseProvider('image', { via: 'openai', settings: settings(keys) }), /no OpenAI key.*OPENAI_API_KEY/);
});

test('a keyless provider serves nothing until the person connects it; connected without a key it serves with none', async () => {
  assert.equal(await id(chooseProvider('web-search', { settings: settings({}, { 'web-search': 'keenable' }) })), null);
  await assert.rejects(chooseProvider('web-fetch', { via: 'keenable', settings: settings() }), /Keenable is not connected.*no key needed.*KEENABLE_API_KEY/);
  /* one that takes no key at all names no variable for it */
  await assert.rejects(chooseProvider('image-search', { via: 'nasa', settings: settings() }), /NASA is not connected.*no key needed\.$/);
  assert.equal(await id(chooseProvider('image-search', { settings: settings({ nasa: '' }, { 'image-search': 'nasa' }) })), 'nasa');
  const connected = settings({ keenable: '' }, { 'web-search': 'keenable' });
  assert.equal(await id(chooseProvider('web-search', { settings: connected })), 'keenable');
  assert.equal(await id(chooseProvider('web-fetch', { settings: connected })), 'keenable');
  assert.equal(await id(chooseProvider('web-search', { via: 'keenable', settings: settings({ keenable: '' }) })), 'keenable');
  /* a key kept as '' connects only a provider that works without one */
  await assert.rejects(chooseProvider('web-search', { via: 'tavily', settings: settings({ tavily: '' }) }), /no Tavily key/);
});

test('a key in the environment counts as much as a kept one', async () => {
  process.env.GOOGLE_API_KEY = 'AIza-env-0123456789';
  try {
    assert.equal(await id(chooseProvider('video', { settings: settings({}, { video: 'google' }) })), 'google');
  } finally {
    delete process.env.GOOGLE_API_KEY;
  }
});

test('Settings shows a choice only while its provider has a key; the choice itself is kept', () => {
  const kept = settings({}, { image: 'openai', sfx: 'elevenlabs' });
  const shown = shownChoices({ ...kept, off: [] });
  assert.equal(shown.use.image, null);
  assert.equal(shown.model.image, null);
  assert.equal(shown.use.sfx, null);
  assert.deepEqual(kept.use, { image: 'openai', sfx: 'elevenlabs' });
  assert.equal(shownChoices({ ...settings({ openai: 'sk-0123456789' }, { image: 'openai' }), off: [] }).use.image, 'openai');
});

test('a service whose code could not be run says nothing of a job it took before', async () => {
  const fal = listProviders().find((p) => p.id === 'fal');
  const ctx = { door: { account: {}, keyless: false }, root: '', signal: new AbortController().signal, say: () => {} };
  await assert.rejects(fal.run('image', {}, ctx), (e) => e.rejected === true && !e.mediaUncertain);
  await assert.rejects(fal.run('image', {}, { ...ctx, resume: { request_id: 'job-1' } }), (e) => e.mediaUncertain === true && !e.rejected);
});
