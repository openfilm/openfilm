import { test, before, after } from 'node:test';
import assert from 'node:assert/strict';
import { on } from 'node:events';
import { chmodSync, mkdirSync, mkdtempSync, readFileSync, statSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { changeSettings, cleanKey, modelFor, providerKey, providersFile, readSettings } from './keys.mjs';
import { listProviders } from './providers/index.mjs';

/** A service as Settings shows it, without what its plugin says of it (its name and what it is by language, its website, its icon). */
const ownPart = ({ title: _title, summary: _summary, site: _site, group: _group, icon: _icon, ...p }) => p;
import { agentKeyOf } from './projects.mjs';
import { readPrefs } from './prefs.mjs';
import { personsSay, startStudio } from './server.mjs';

/* OpenFilm's service is asked what it offers: nowhere here (a port that refuses at once) */
process.env.OPENFILM_API_URL ??= 'http://127.0.0.1:9';

const KEY = 'xi-secret-key-abcdef1234';
let studio;
const opened = [];
before(async () => {
  const scratch = mkdtempSync(join(tmpdir(), 'of-keys-'));
  process.env.OPENFILM_HOME = join(scratch, 'home');
  process.env.OPENFILM_LIBRARY = join(scratch, 'library');
  for (const name of ['ELEVENLABS_API_KEY', 'OPENAI_API_KEY', 'GEMINI_API_KEY', 'GOOGLE_API_KEY', 'FAL_KEY', 'PEXELS_API_KEY', 'PIXABAY_API_KEY', 'BRAVE_API_KEY', 'TAVILY_API_KEY', 'GROQ_API_KEY', 'AZURE_SPEECH_KEY', 'AZURE_SPEECH_REGION', 'KEENABLE_API_KEY', 'FIRECRAWL_API_KEY']) delete process.env[name];
  studio = await startStudio({ port: 0, openBrowser: (url) => opened.push(url) });
});
after(() => studio.close());

const api = (path, { method = 'GET', body } = {}) => fetch(`${studio.origin}${path}`, {
  method, headers: { 'x-studio-key': studio.key, ...(body ? { 'content-type': 'application/json' } : {}) }, body: body ? JSON.stringify(body) : undefined,
});
const elevenlabs = { id: 'elevenlabs', env: 'ELEVENLABS_API_KEY' };
const google = { id: 'google', env: 'GEMINI_API_KEY' };

test('keys are kept in a file only this user can read, in a folder only this user can open; loosened, it is repaired', async () => {
  await changeSettings((s) => { s.keys.elevenlabs = KEY; });
  /* Windows has no file modes: the profile's own permissions keep it */
  if (process.platform !== 'win32') assert.equal(statSync(providersFile()).mode & 0o777, 0o600);
  if (process.platform !== 'win32') assert.equal(statSync(process.env.OPENFILM_HOME).mode & 0o777, 0o700);
  chmodSync(providersFile(), 0o644);
  assert.equal((await readSettings()).keys.elevenlabs, KEY);
  /* Windows has no file modes: the profile's own permissions keep it */
  if (process.platform !== 'win32') assert.equal(statSync(providersFile()).mode & 0o777, 0o600);
  /* changes made together all land */
  await Promise.all([changeSettings((s) => { s.use.tts = 'elevenlabs'; }), changeSettings((s) => { s.use.sfx = 'elevenlabs'; })]);
  assert.deepEqual((await readSettings()).use, { tts: 'elevenlabs', sfx: 'elevenlabs' });
});

test('a key pasted in Studio wins over the environment\'s, which counts unless disconnected; Google\'s goes by either name', () => {
  const kept = { keys: { elevenlabs: 'kept-key-12345678' }, use: {}, model: {}, off: [] };
  assert.deepEqual(providerKey(elevenlabs, kept, {}), { key: 'kept-key-12345678', source: 'file', env: 'ELEVENLABS_API_KEY' });
  assert.deepEqual(providerKey(elevenlabs, kept, { ELEVENLABS_API_KEY: ' env-key-123456 ' }), { key: 'kept-key-12345678', source: 'file', env: 'ELEVENLABS_API_KEY' });
  assert.deepEqual(providerKey(google, kept, { GOOGLE_API_KEY: 'env-google-1234' }), { key: 'env-google-1234', source: 'env', env: 'GOOGLE_API_KEY' });
  assert.equal(providerKey(google, { ...kept, off: ['google'] }, { GOOGLE_API_KEY: 'env-google-1234' }), null);
  assert.equal(providerKey(google, { keys: {}, use: {}, model: {}, off: [] }, {}), null);
});

test('a keyless provider connected without a key has the key \'\'; the environment\'s still lifts its limits; others need one', () => {
  const keenable = { id: 'keenable', env: 'KEENABLE_API_KEY', keyless: true };
  const connected = { keys: { keenable: '' }, use: {}, model: {}, off: [] };
  assert.deepEqual(providerKey(keenable, connected, {}), { key: '', source: 'file', env: 'KEENABLE_API_KEY' });
  assert.deepEqual(providerKey(keenable, connected, { KEENABLE_API_KEY: 'kn-env-0123456789' }), { key: 'kn-env-0123456789', source: 'env', env: 'KEENABLE_API_KEY' });
  assert.equal(providerKey(keenable, { keys: {}, use: {}, model: {}, off: [] }, {}), null, 'not connected');
  assert.equal(providerKey(keenable, { ...connected, off: ['keenable'] }, {}), null);
  assert.equal(providerKey(elevenlabs, { keys: { elevenlabs: '' }, use: {}, model: {}, off: [] }, {}), null);
});

test('a pasted key is trimmed, and refused when it is not one key', () => {
  assert.equal(cleanKey('  sk-0123456789 \n'), 'sk-0123456789');
  for (const bad of ['', 'short', 'two keys-0123456789', 42, null]) assert.throws(() => cleanKey(bad));
});

test('the providers API: keys go in and never come back out; choices for each kind of media', async () => {
  let res = await api('/api/providers/openai/key', { method: 'PUT', body: { key: ' sk-test-ABCDEFGH9876 ' } });
  let text = await res.text();
  assert.equal(res.status, 200);
  assert.ok(!text.includes('sk-test-ABCDEFGH9876') && !text.includes(KEY));
  let state = JSON.parse(text);
  const openai = state.providers.find((p) => p.id === 'openai');
  assert.deepEqual([openai.title.en, openai.title['zh-CN'], openai.site], ['OpenAI', 'OpenAI', 'openai.com'], 'what its plugin says of it');
  assert.match(openai.summary['zh-CN'], /ChatGPT/);
  assert.match(openai.icon, /^\/api\/plugin-icon\/openai\?v=icon\.svg-/, 'its plugin\'s own icon');
  assert.deepEqual(ownPart(openai), { id: 'openai', name: 'OpenAI', verbs: ['image', 'translate'], models: listProviders().find((p) => p.id === 'openai').models, keysUrl: 'https://platform.openai.com/api-keys', pricingUrl: 'https://developers.openai.com/api/docs/pricing', env: 'OPENAI_API_KEY', envKey: false, source: 'file', last4: '9876', signIn: false, account: null });
  /* a new key takes the kinds nothing serves yet, and only those it can do */
  assert.equal(state.use.image, 'openai');
  assert.equal(state.use['image-search'], null);
  assert.equal(JSON.parse(readFileSync(providersFile(), 'utf8')).keys.openai, 'sk-test-ABCDEFGH9876');

  /* a key in the environment connects its provider; disconnecting it there means it is not used, until connected again */
  process.env.FAL_KEY = 'fal-env-key-00001111';
  try {
    text = await (await api('/api/providers')).text();
    assert.ok(!text.includes('fal-env-key-00001111'));
    assert.deepEqual(ownPart(JSON.parse(text).providers.find((p) => p.id === 'fal')), { id: 'fal', name: 'fal.ai', verbs: ['image', 'video', 'music', 'sfx'], models: listProviders().find((p) => p.id === 'fal').models, keysUrl: 'https://fal.ai/dashboard/keys', pricingUrl: 'https://fal.ai/pricing', env: 'FAL_KEY', envKey: true, source: 'env', last4: '1111', signIn: false, account: null });
    let fal = (await (await api('/api/providers/fal/key', { method: 'DELETE' })).json()).providers.find((p) => p.id === 'fal');
    assert.deepEqual([fal.source, fal.envKey], [null, true]);
    fal = (await (await api('/api/providers/fal/key', { method: 'PUT', body: { env: true } })).json()).providers.find((p) => p.id === 'fal');
    assert.equal(fal.source, 'env');
  } finally {
    delete process.env.FAL_KEY;
  }
  assert.equal((await api('/api/providers/fal/key', { method: 'PUT', body: { env: true } })).status, 400);

  assert.equal((await api('/api/providers/use', { method: 'PUT', body: { verb: 'image', provider: 'fal' } })).status, 200);
  assert.equal((await api('/api/providers/use', { method: 'PUT', body: { verb: 'video', provider: 'openai' } })).status, 400);
  assert.equal((await api('/api/providers/use', { method: 'PUT', body: { verb: 'voice', provider: 'openai' } })).status, 400);
  state = await (await api('/api/providers/use', { method: 'PUT', body: { verb: 'image', provider: 'openai' } })).json();
  assert.equal(state.use.image, 'openai');

  /* the key removed: what it served is served by nothing */
  state = await (await api('/api/providers/openai/key', { method: 'DELETE' })).json();
  assert.equal(state.providers.find((p) => p.id === 'openai').source, null);
  assert.equal(state.use.image, null);
  assert.equal(JSON.parse(readFileSync(providersFile(), 'utf8')).keys.openai, undefined);

  assert.equal((await api('/api/providers/acme/key', { method: 'PUT', body: { key: 'k-0123456789' } })).status, 404);
  assert.equal((await api('/api/providers/openai/key', { method: 'PUT', body: { key: 'no' } })).status, 400);
  assert.equal((await fetch(`${studio.origin}/api/providers`)).status, 401);
});

test('a keyless provider connects with one click, no key, and takes a key later; the others still need one', async () => {
  let state = await (await api('/api/providers/keenable/key', { method: 'PUT', body: { key: '' } })).json();
  let keenable = state.providers.find((p) => p.id === 'keenable');
  assert.deepEqual([keenable.keyless, keenable.source, keenable.last4], [true, 'file', null]);
  assert.equal(state.use['web-search'], 'keenable', 'connecting fills web search, which nothing served');
  assert.equal(JSON.parse(readFileSync(providersFile(), 'utf8')).keys.keenable, '');
  state = await (await api('/api/providers/keenable/key', { method: 'PUT', body: { key: 'kn-test-12345678' } })).json();
  keenable = state.providers.find((p) => p.id === 'keenable');
  assert.deepEqual([keenable.source, keenable.last4], ['file', '5678']);
  state = await (await api('/api/providers/keenable/key', { method: 'DELETE' })).json();
  assert.equal(state.providers.find((p) => p.id === 'keenable').source, null);
  assert.equal(state.use['web-search'], null);
  assert.equal((await api('/api/providers/tavily/key', { method: 'PUT', body: { key: '' } })).status, 400);
  assert.equal(state.providers.find((p) => p.id === 'tavily').keyless, undefined);
});

test('a provider\'s own page for its balance opens in the person\'s browser, for every provider alike', async () => {
  for (const [id, page] of [['openai', 'https://platform.openai.com/settings/organization/billing'], ['fal', 'https://fal.ai/dashboard/billing'],
    ['elevenlabs', 'https://elevenlabs.io/app/subscription']]) {
    assert.equal((await api(`/api/providers/${id}/billing`, { method: 'POST' })).status, 200);
    assert.equal(opened.at(-1), page);
  }
  assert.equal((await api('/api/providers/acme/billing', { method: 'POST' })).status, 404);
});

test('a provider that checks its pasted key refuses one that cannot work, where it is pasted', async () => {
  delete process.env.AZURE_SPEECH_REGION;
  const bare = await api('/api/providers/azure/key', { method: 'PUT', body: { key: 'azure-test-0123456789abcdef' } });
  assert.equal(bare.status, 400);
  assert.match((await bare.json()).error, /region/);
  const placed = await api('/api/providers/azure/key', { method: 'PUT', body: { key: 'eastus:azure-test-0123456789abcdef' } });
  assert.equal(placed.status, 200);
  assert.equal((await placed.json()).providers.find((p) => p.id === 'azure').last4, 'cdef');
  /* AZURE_SPEECH_REGION is read by Azure's code in the plugin host, from the environment Studio started with
     (plugins/azure/azure.test.mjs holds it to that) */
  await api('/api/providers/azure/key', { method: 'DELETE' });
});

test('a key removed: the model chosen with it stays chosen, never swapped for another; with no choice, what can run', async () => {
  await api('/api/providers/openai/key', { method: 'PUT', body: { key: 'sk-test-OPENAI00001' } });
  await api('/api/providers/google/key', { method: 'PUT', body: { key: 'AIza-test-GOOGLE0001' } });
  let state = await (await api('/api/providers/use', { method: 'PUT', body: { verb: 'image', provider: 'openai' } })).json();
  assert.equal(state.use.image, 'openai');
  const chosen = state.defaults.image.key;
  assert.match(chosen, /^openai\//);
  state = await (await api('/api/providers/openai/key', { method: 'DELETE' })).json();
  assert.equal(state.use.image, null, 'it cannot run now');
  assert.deepEqual({ key: state.defaults.image.key, via: state.defaults.image.via, chosen: state.defaults.image.chosen }, { key: chosen, via: null, chosen: true }, 'still the person\'s choice: Google\'s models are not put in its place');
  state = await (await api('/api/providers/use', { method: 'PUT', body: { verb: 'image', provider: null } })).json();
  assert.equal(state.use.image, 'google', 'with no choice, the first model that can run');
  assert.equal(state.defaults.image.chosen, false);
  state = await (await api('/api/providers/google/key', { method: 'DELETE' })).json();
  assert.equal(state.use.image, null);
});

test('every kind can be turned off (None) and on again; translating too', async () => {
  await api('/api/providers/openai/key', { method: 'PUT', body: { key: 'sk-test-OPENAI00002' } });
  for (const verb of ['image', 'asr', 'web-search', 'tts']) {
    const state = await (await api('/api/providers/use', { method: 'PUT', body: { verb, off: true } })).json();
    assert.deepEqual(state.defaults[verb], { off: true }, verb);
    assert.equal(state.use[verb], null, verb);
  }
  let state = await (await api('/api/providers/use', { method: 'PUT', body: { verb: 'image', provider: 'openai' } })).json();
  assert.equal(state.use.image, 'openai', 'a model chosen turns it on again');
  state = await (await api('/api/providers/translate-with', { method: 'PUT', body: { off: true } })).json();
  assert.equal(state.translateOff, true);
  state = await (await api('/api/providers/translate-with', { method: 'PUT', body: { model: { agent: 'codex', options: {} } } })).json();
  assert.equal(state.translateOff, false, 'an agent chosen turns translating on again');
  await api('/api/providers/translate-with', { method: 'PUT', body: { model: null } });
  await changeSettings((s) => { delete s.use.asr; delete s.use['web-search']; delete s.use.tts; delete s.use.image; });
  await api('/api/providers/openai/key', { method: 'DELETE' });
});

test('voice input is OpenFilm\'s own model unless one on this computer is chosen, which has to be there', async () => {
  let state = await (await api('/api/providers')).json();
  assert.equal(state.voiceInput, null);
  assert.equal(state.voiceService.free, false, 'free only while the service says so');
  assert.ok(state.voiceService.name);
  for (const model of ['whisper-small', 'gpt', 3, undefined]) assert.equal((await api('/api/providers/voice-input', { method: 'PUT', body: { model } })).status, 400, String(model));
  await changeSettings((s) => { s.voiceInput = 'whisper-small'; });
  state = await (await api('/api/providers')).json();
  assert.equal(state.voiceInput, 'whisper-small', 'kept');
  assert.deepEqual(await (await api('/api/speech')).json(), { ready: false, code: 'local', wav: true }, 'gone since: said, not sent to the service');
  state = await (await api('/api/providers/voice-input', { method: 'PUT', body: { model: null } })).json();
  assert.equal(state.voiceInput, null);
});

test('an own key comes with its model: the provider\'s first unless chosen, kept only when it is not; voices go with voice-over', async () => {
  const provider = listProviders().find((p) => p.id === 'elevenlabs');
  const [first, second] = provider.models.tts;
  assert.ok(second, 'ElevenLabs has more than one voice-over model');
  await changeSettings((s) => { s.keys.elevenlabs = KEY; });
  let state = await (await api('/api/providers/use', { method: 'PUT', body: { verb: 'tts', provider: 'elevenlabs' } })).json();
  assert.equal(state.model.tts, first.id);
  assert.deepEqual(state.providers.find((p) => p.id === 'elevenlabs').models.tts, provider.models.tts);
  state = await (await api('/api/providers/use', { method: 'PUT', body: { verb: 'tts', provider: 'elevenlabs', model: second.id } })).json();
  assert.equal(state.model.tts, second.id);
  assert.equal(JSON.parse(readFileSync(providersFile(), 'utf8')).model.tts, second.id);
  assert.equal(modelFor(await readSettings(), provider, 'voice'), second.id);
  assert.equal((await api('/api/providers/use', { method: 'PUT', body: { verb: 'tts', provider: 'elevenlabs', model: 'eleven_nope' } })).status, 400);
  /* back to the first, or another provider: nothing kept */
  await api('/api/providers/use', { method: 'PUT', body: { verb: 'tts', provider: 'elevenlabs', model: first.id } });
  assert.equal(JSON.parse(readFileSync(providersFile(), 'utf8')).model.tts, undefined);
  /* a model the provider no longer has is its first */
  assert.equal(modelFor({ keys: {}, use: {}, model: { tts: 'gone' } }, provider, 'tts'), first.id);
});

test('what a newer OpenFilm keeps in providers.json stays when this one writes it', async () => {
  const file = join(mkdtempSync(join(tmpdir(), 'of-keys-newer-')), 'providers.json');
  writeFileSync(file, JSON.stringify({
    keys: { elevenlabs: 'xi-kept-0123456789' }, use: {}, model: {}, off: [], spending: { ask: 'video' },
    custom: [{ id: 'whisper', name: 'Whisper', url: 'http://localhost:8000', auth: 'Authorization: Bearer {key}', note: '', askFirst: true }],
  }));
  await changeSettings((s) => { s.keys.openai = 'sk-new-0123456789'; s.custom[0].note = 'Transcribes'; }, file);
  const written = JSON.parse(readFileSync(file, 'utf8'));
  assert.deepEqual(written.spending, { ask: 'video' });
  assert.equal(written.custom[0].askFirst, true);
  assert.equal(written.custom[0].note, 'Transcribes');
  assert.equal(written.keys.openai, 'sk-new-0123456789');
});

test('the library is searched by meaning at OpenFilm\'s service unless turned off, and the choice is kept', async () => {
  let state = await (await api('/api/providers')).json();
  assert.equal(state.librarySearch, 'openfilm', 'on by default');
  state = await (await api('/api/providers/library-search', { method: 'PUT', body: { on: false } })).json();
  assert.equal(state.librarySearch, null);
  assert.equal((await readSettings()).libraryOff, true);
  assert.equal((await api('/api/providers/library-search', { method: 'PUT', body: { on: 'yes' } })).status, 400);
  state = await (await api('/api/providers/library-search', { method: 'PUT', body: { on: true } })).json();
  assert.equal(state.librarySearch, 'openfilm');
});

test("an agent's key reads the services but does not change their keys, what runs here, where the work is, or a yes to spending; the rest is open", async () => {
  const as = (path, method = 'GET', body) => fetch(`${studio.origin}${path}`, {
    method, headers: { 'x-studio-key': agentKeyOf(studio.key), ...(body ? { 'content-type': 'application/json' } : {}) }, body: body ? JSON.stringify(body) : undefined,
  });
  assert.equal((await as('/api/providers')).status, 200);
  const refused = await as('/api/providers/openai/key', 'PUT', { key: 'sk-test-agent' });
  assert.equal(refused.status, 403);
  assert.match((await refused.json()).error, /only the person/);
  assert.equal((await as('/api/providers/custom', 'POST', { name: 'Elsewhere', url: 'https://elsewhere.test' })).status, 403);
  assert.equal((await as('/api/providers/openfilm/billing', 'POST', {})).status, 403);
  assert.equal((await as('/api/get/asks/no-such-ask', 'POST', { allow: true })).status, 403);
  assert.equal((await as('/api/skills/someone%2Fbeat/on', 'PUT', { on: true })).status, 403);
  assert.equal((await as('/api/local-models/whisper/install', 'POST', {})).status, 403);
  assert.equal((await as('/api/voices', 'POST', { name: 'Someone', consent: true })).status, 403);
  /* where the projects are, wherever it is asked: the preferences' own key too */
  assert.equal((await as('/api/locations/projects', 'PUT', { path: tmpdir() })).status, 403);
  assert.equal((await as('/api/prefs', 'PATCH', { projectsFolder: tmpdir() })).status, 403);
  assert.equal(readPrefs().projectsFolder, null);
  /* which service makes what: which keys pay, and how much */
  assert.equal((await as('/api/providers/use', 'PUT', { verb: 'image', provider: null })).status, 403);
  /* the rest is open: Studio's preferences, a voice named (none here: answered by the route itself); the person's
     answer to spending only from them */
  assert.equal((await as('/api/prefs', 'PATCH', {})).status, 200);
  assert.equal((await as('/api/voices/no-such-voice', 'PATCH', { name: 'x' })).status, 404);
  assert.equal((await api('/api/get/asks/no-such-ask', { method: 'POST', body: { allow: true } })).status, 200);
  /* a key it was not given is no key */
  const wrong = await fetch(`${studio.origin}/api/providers`, { headers: { 'x-studio-key': agentKeyOf('nope') } });
  assert.equal(wrong.status, 401);
});

test("the agent's --yes cannot approve a paid video, while the person's own --yes can", { timeout: 15000 }, async (t) => {
  const provider = listProviders().find((p) => p.id === 'fal');
  const run = t.mock.method(provider, 'run', async () => { throw new Error('Stopped at the test provider'); });
  await changeSettings((s) => { s.keys.fal = 'fal-test-0123456789'; });
  t.after(() => changeSettings((s) => { delete s.keys.fal; }));
  const { project } = await (await api('/api/projects', { method: 'POST', body: { name: 'Video approval' } })).json();
  const request = (key) => fetch(`${studio.origin}/api/get`, {
    method: 'POST', headers: { 'x-studio-key': key, 'content-type': 'application/json' },
    body: JSON.stringify({ folder: project.path, verb: 'video', via: 'fal', args: { out: 'shot', prompt: 'A blue door' }, yes: true }),
    signal: t.signal,
  }).then((r) => r.json());
  const agent = agentKeyOf(studio.key);
  const closed = await request(agent);
  assert.equal(run.mock.callCount(), 0);
  assert.match(closed.text, /open the project/i);
  assert.doesNotMatch(closed.text, /--yes/);

  const ws = new WebSocket(`${studio.origin.replace(/^http/, 'ws')}/api/projects/${project.id}/events`, { headers: { 'x-studio-key': studio.key } });
  const events = on(ws, 'message', { signal: t.signal, close: ['close'] });
  t.after(() => ws.close());
  const next = async (type) => {
    for (;;) {
      const { done, value } = await events.next();
      assert.ok(!done, `no ${type} event`);
      const event = JSON.parse(String(value[0].data));
      if (event.type === type) return event;
    }
  };
  await next('project');
  const pending = request(agent);
  const { ask } = await Promise.race([next('ask'), pending.then((reply) => assert.fail(reply.text))]);
  assert.equal(ask.kind, 'video');
  assert.equal(run.mock.callCount(), 0);
  await api(`/api/get/asks/${ask.id}`, { method: 'POST', body: { allow: false } });
  assert.match((await pending).text, /chose not to make this video/);
  assert.equal(run.mock.callCount(), 0);
  await request(studio.key);
  assert.equal(run.mock.callCount(), 1);
});

test("what is the person's own say: their security and their money", () => {
  /* Settings → Services: credentials, and which keys pay for what */
  assert.equal(personsSay(['providers', 'openai', 'key'], 'PUT'), true);
  assert.equal(personsSay(['providers', 'openfilm', 'sign-in'], 'POST'), true);
  assert.equal(personsSay(['providers', 'openfilm', 'accounts', 'a1', 'use'], 'POST'), true);
  assert.equal(personsSay(['providers', 'openfilm', 'accounts', 'a1'], 'DELETE'), true);
  assert.equal(personsSay(['providers', 'custom', 'whisper'], 'PUT'), true);
  assert.equal(personsSay(['providers', 'library-search'], 'PUT'), true);
  assert.equal(personsSay(['providers', 'use'], 'PUT'), true);
  assert.equal(personsSay(['providers', 'translate-with'], 'PUT'), true);
  assert.equal(personsSay(['providers'], 'GET'), false);
  /* money */
  assert.equal(personsSay(['providers', 'openfilm', 'billing'], 'POST'), true);
  assert.equal(personsSay(['get', 'asks', 'ask-1'], 'POST'), true);
  assert.equal(personsSay(['get'], 'POST'), false);
  assert.equal(personsSay(['get', 'quote'], 'POST'), false);
  /* the code and instructions that run here */
  assert.equal(personsSay(['plugins', 'sound'], 'PUT'), true);
  for (const what of ['installed', 'update', 'replace', 'rollback', 'auto-update', 'on', 'writes', 'runs', 'allow']) assert.equal(personsSay(['skills', 'x', what], what === 'update' || what === 'replace' || what === 'rollback' ? 'POST' : 'PUT'), true, what);
  assert.equal(personsSay(['local-models', 'whisper', 'install'], 'POST'), true);
  assert.equal(personsSay(['skills', 'catalog'], 'POST'), false);
  assert.equal(personsSay(['skills', 'x'], 'DELETE'), false);
  assert.equal(personsSay(['skills', 'x', 'share'], 'POST'), false);
  assert.equal(personsSay(['skills', 'x', 'start'], 'POST'), false);
  assert.equal(personsSay(['skills', 'x', 'cover'], 'PUT'), false);
  /* where the work is kept */
  assert.equal(personsSay(['locations', 'projects'], 'PUT'), true);
  assert.equal(personsSay(['locations', 'saved'], 'POST'), false);
  /* a voice made from a recording; the voices there are, named, heard or removed */
  assert.equal(personsSay(['voices'], 'POST'), true);
  assert.equal(personsSay(['voices', 'v1'], 'PATCH'), false);
  assert.equal(personsSay(['voices', 'v1', 'preview'], 'POST'), false);
  /* the rest: preferences, the Community, a plugin's own routes */
  assert.equal(personsSay(['prefs'], 'PATCH'), false);
  assert.equal(personsSay(['community', 'share'], 'POST'), false);
  assert.equal(personsSay(['plugins', 'canvas', 'boards'], 'POST'), false);
  /* The private screening list, progress and movie need Studio's own key. */
  assert.equal(personsSay(['plugins', 'film', 'festival', 'screening-projects'], 'GET'), true);
  assert.equal(personsSay(['plugins', 'film', 'festival', 'screening-export', 'id'], 'POST'), true);
  assert.equal(personsSay(['plugins', 'film', 'festival', 'screening-export', 'id'], 'GET'), true);
  assert.equal(personsSay(['canvas'], 'POST'), false);
  /* a plugin's route at the path of one of those is refused as Studio's own is */
  assert.equal(personsSay(['plugins', 'canvas', 'providers', 'openai', 'key'], 'PUT'), true);
});

test('strict: a settings file that is there but cannot be read throws instead of reading as no keys; none yet is none', async () => {
  const folder = mkdtempSync(join(tmpdir(), 'of-keys-strict-'));
  /* a folder where the file should be: reading it fails as a held file would */
  const held = join(folder, 'held.json');
  mkdirSync(held);
  assert.deepEqual((await readSettings(held)).keys, {});
  await assert.rejects(readSettings(held, { strict: true }), { code: 'EISDIR' });
  assert.deepEqual((await readSettings(join(folder, 'none.json'), { strict: true })).keys, {});
});

test('every service is the person\'s, as Settings › Services lists them: none is installed or uninstalled', async () => {
  const state = await (await api('/api/providers')).json();
  const ids = state.providers.map((p) => p.id);
  assert.ok(['openfilm', 'local', 'openai', 'google', 'elevenlabs', 'fal', 'volcengine', 'pexels'].every((id) => ids.includes(id)), 'OpenFilm\'s own two and every service plugin, connected or not');
  assert.equal(state.installed, undefined, 'no list of the ones installed');
  assert.equal((await api('/api/providers/fal/install', { method: 'PUT' })).status, 404, 'nothing to install');
});
