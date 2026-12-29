import { test, before, after, beforeEach } from 'node:test';
import assert from 'node:assert/strict';
import { execFile, execFileSync } from 'node:child_process';
import { copyFileSync, existsSync, mkdirSync, mkdtempSync, readdirSync, readFileSync, realpathSync, rmSync, symlinkSync, writeFileSync } from 'node:fs';
import { createServer } from 'node:http';
import { createServer as netServer } from 'node:net';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { filmCaptions, translateFilmSubtitles } from '../../../plugins/film/server/captions.mjs';
import { madeView } from '../../../packages/openfilm/studio/server/media-made.mjs';
import { readTranscript } from '../../../packages/openfilm/studio/server/transcripts.mjs';
import { VERBS, WEB_VERBS, WHERE_TO_CONNECT, catalog, flagHelp, pendingRuns, recoverRuns, runGet, services, subtitleTranslator } from '../../../packages/openfilm/studio/server/get.mjs';
import { download, takenJob, wav } from '../../../packages/openfilm/studio/server/providers/common.mjs';
import { changeSettings, readSettings, kindOf, providersFile } from '../../../packages/openfilm/studio/server/keys.mjs';
import { listProviders } from '../../../packages/openfilm/studio/server/providers/index.mjs';
import { startStudio } from '../../../packages/openfilm/studio/server/server.mjs';
import { filmHtml, readFilmFile } from '../../../plugins/film/lib/film-doc.mjs';
import { libraryGet, libraryVerbs } from '../../../packages/openfilm/src/library-search.mjs';
import { bringIn } from '../../../packages/openfilm/studio/server/files.mjs';
import { addLinkedPlaces, changeMediaReferences } from '../../../packages/openfilm/src/media-links.mjs';

/* OpenFilm's service is asked what it offers: nowhere here (a port that refuses at once) */
process.env.OPENFILM_API_URL ??= 'http://127.0.0.1:9';

/**
 * A fake ElevenLabs, fal.ai and OpenAI on 127.0.0.1 (each provider's OPENFILM_<NAME>_URL points here), answering as
 * each service does. `refuse`, when set, answers every request instead. `calls` records every request.
 */
let service, base, scratch;
/** @type {Awaited<ReturnType<typeof startStudio>> | undefined} */
let studio;
const calls = [];
/** @type {((call: object) => [number, unknown]) | null} */
let refuse = null;

const SAID = 'Hello there. How are you?';
const WORDS = [{ token: 'Hello', start: 0, end: 0.4 }, { token: 'there.', start: 0.45, end: 0.9 }, { token: 'How', start: 1.8, end: 2 }, { token: 'are', start: 2.05, end: 2.2 }, { token: 'you?', start: 2.25, end: 2.6 }];
/** constant 128 kbps MP3, so its length is known from its size */
const mp3 = (seconds) => Buffer.alloc(Math.round(seconds * 16000), 1);
/** SAID timed per character, as ElevenLabs times it */
const ALIGNMENT = (() => {
  const characters = [], starts = [], ends = [];
  WORDS.forEach((w, i) => {
    if (i) { characters.push(' '); starts.push(WORDS[i - 1].end); ends.push(w.start); }
    for (const ch of w.token) { characters.push(ch); starts.push(w.start); ends.push(w.end); }
  });
  return { characters, character_start_times_seconds: starts, character_end_times_seconds: ends };
})();
const FRENCH = { 'Hello there.': 'Bonjour.', 'How are you?': 'Comment ça va ?' };

function answer(call) {
  const json = () => JSON.parse(call.body.toString('utf8'));
  if (call.path.startsWith('/v1/text-to-speech/')) return [200, { audio_base64: mp3(2.8).toString('base64'), alignment: ALIGNMENT }];
  if (call.path === '/v1/sound-generation' || call.path === '/v1/music') return [200, mp3(1)];
  /* its voice changer: 24 kHz PCM, a little short of what it was given (fitted to it when it lands) */
  if (call.path.startsWith('/v1/voice-changer/')) return [200, Buffer.alloc(1000, 1)];
  if (call.path === '/v2/voices') return [200, { voices: [{ voice_id: 'v-1', name: 'Ada', labels: { gender: 'female' } }] }];
  /* web search: Brave's and Keenable's */
  if (call.path === '/res/v1/web/search') return [200, { web: { results: [{ title: 'Blender', url: 'https://www.blender.org', description: 'Free 3D.' }] } }];
  if (call.path === '/v1/search') return [200, { results: [{ title: 'Blender', url: 'https://www.blender.org', snippet: 'Free 3D.' }] }];
  if (call.path === '/v1/speech-to-text') {
    return [200, { text: 'One two.', words: [{ type: 'word', text: 'One', start: 0.1, end: 0.4 }, { type: 'spacing', text: ' ', start: 0.4, end: 0.5 }, { type: 'word', text: 'two.', start: 0.5, end: 0.9 }] }];
  }
  if (call.path === '/v1/responses') {
    const { lines } = JSON.parse(json().input);
    return [200, { output: [{ type: 'message', content: [{ type: 'output_text', text: JSON.stringify({ lines: lines.map((l) => FRENCH[l] ?? l) }) }] }] }];
  }
  /* fal's queue: a request in, asked after, its result, then the file it made */
  if (call.path === '/queue/status') return [200, { status: 'COMPLETED' }];
  if (call.path === '/queue/result') return [200, { video: { url: `${base}/files/shot.mp4` } }];
  if (call.path === '/files/shot.mp4') return [200, Buffer.from('mp4')];
  /* NASA's library, open to everyone: a search, then the picture */
  if (call.path === '/search') return [200, { collection: { items: [{ data: [{ nasa_id: 'as11-44-6552', center: 'JSC' }], links: [{ href: `${base}/files/moon~large.jpg`, width: 1920, height: 1920 }] }] } }];
  if (call.path === '/files/moon~large.jpg') return [200, Buffer.from('jpeg')];
  if (call.method === 'POST' && /^\/(bytedance|fal-ai)\//.test(call.path)) return [200, { status_url: `${base}/queue/status`, response_url: `${base}/queue/result` }];
  return [404, {}];
}

before(async () => {
  scratch = mkdtempSync(join(tmpdir(), 'of-get-'));
  service = createServer(async (req, res) => {
    const chunks = [];
    for await (const c of req) chunks.push(c);
    const url = new URL(req.url, 'http://x');
    const call = { method: req.method, path: url.pathname, headers: req.headers, body: Buffer.concat(chunks) };
    calls.push(call);
    const [status, body] = url.pathname === '/v1/media/ack' ? [200, {ok:true}] : (refuse ?? answer)(call);
    if (Buffer.isBuffer(body)) res.writeHead(status, { 'content-type': 'application/octet-stream' }).end(body);
    else res.writeHead(status, { 'content-type': 'application/json' }).end(JSON.stringify(body));
  });
  await new Promise((done) => service.listen(0, '127.0.0.1', done));
  base = `http://127.0.0.1:${service.address().port}`;
  Object.assign(process.env, {
    OPENFILM_HOME: join(scratch, 'home'), OPENFILM_LIBRARY: join(scratch, 'library'),
    OPENFILM_ELEVENLABS_URL: base, OPENFILM_FAL_URL: base, OPENFILM_OPENAI_URL: base, OPENFILM_MIMO_URL: base, OPENFILM_GROQ_URL: base, OPENFILM_CARTESIA_URL: base,
    OPENFILM_BRAVE_URL: base, OPENFILM_KEENABLE_URL: base, OPENFILM_FISHAUDIO_URL: base, OPENFILM_NASA_URL: base,
  });
  for (const p of [...listProviders(), { env: 'GOOGLE_API_KEY' }]) delete process.env[p.env];
  /* the services' code runs in Studio's plugin host, as in the app: one Studio for every run here */
  studio = await startStudio({ port: 0, openBrowser: () => {}, quietMs: 150 });
});
after(async () => {
  await studio?.close();
  service.close();
});

/** Whether any provider makes `verb`, connected or not. */
const made = (verb) => listProviders().some((p) => p.verbs.includes(verb));
/** A kind that is not connected, as the note names it: with the services that make it. */
const unconnected = (verb) => {
  const names = listProviders().filter((p) => p.verbs.includes(verb)).map((p) => p.name).sort((a, b) => a.localeCompare(b));
  return `${verb} (${names.length > 1 ? `${names.slice(0, -1).join(', ')} or ${names.at(-1)}` : names[0]})`;
};
const CONNECT_ONE = `Each works only once the person connects a service that makes it. ${WHERE_TO_CONNECT}`;
/** The kinds the fake answers, and who makes them here; every other kind goes to the first provider that makes it. */
const CHOSEN = { tts: 'elevenlabs', sfx: 'elevenlabs', music: 'elevenlabs', asr: 'elevenlabs', image: 'fal', video: 'fal', translate: 'openai' };

/** Every provider connected (a key each), and a choice for every kind something makes. */
function connectAll() {
  return changeSettings((s) => {
    for (const p of listProviders()) s.keys[p.id] = `${p.id}-test-0123456789`;
    for (const verb of [...Object.keys(VERBS), 'translate'].filter(made)) {
      const kind = kindOf(verb);
      s.use[kind] ??= CHOSEN[kind] ?? listProviders().find((p) => p.verbs.includes(kind)).id;
    }
  });
}
beforeEach(async () => { calls.length = 0; refuse = null; rmSync(providersFile(), { force: true }); await connectAll(); });

test('audio generation stays off with a connected provider, and an uncertain submission cannot be repeated', async () => {
  const root = project();
  const args = { out: 'score', prompt: 'A quiet piano piece' };
  await changeSettings((s) => { s.use.music = ''; });
  await assert.rejects(runGet(root, 'music', args, { via: 'elevenlabs' }), /is off in Settings/);
  assert.equal(calls.length, 0);

  /* voice-over and voice changing too, listing voices with them */
  await changeSettings((s) => { s.use.tts = ''; s.use.sts = ''; });
  await assert.rejects(runGet(root, 'tts', { out: 'line', text: 'Hello', voice: 'v1' }), /voice-over is off in Settings[^]*recordings already in the project/);
  await assert.rejects(runGet(root, 'voice', {}), /voice-over is off in Settings/);
  writeFileSync(join(root, 'take.wav'), 'RIFF');
  await assert.rejects(runGet(root, 'sts', { out: 'line', src: 'take.wav', voice: 'v1' }), /voice changing is off in Settings/);
  assert.equal(calls.length, 0);
  /* any other kind as well: images, when None is chosen for them */
  await changeSettings((s) => { s.use.image = ''; });
  await assert.rejects(runGet(root, 'image', { out: 'still', prompt: 'A red door' }), /images is off in Settings/);
  assert.equal(calls.length, 0);
  await changeSettings((s) => { delete s.use.image; });
  await changeSettings((s) => { s.use.tts = 'elevenlabs'; delete s.use.sts; });

  await changeSettings((s) => { s.use.music = 'elevenlabs'; });
  refuse = () => [502, { message: 'Bad gateway' }];
  await assert.rejects(runGet(root, 'music', args), /may already have been charged/);
  await assert.rejects(runGet(root, 'music', args), /An earlier ElevenLabs request may have been charged/);
  assert.equal(calls.filter((c) => c.path === '/v1/music').length, 1);

  refuse = null;
  await runGet(root, 'music', { ...args, fresh: true });
  assert.equal(calls.filter((c) => c.path === '/v1/music').length, 2);
  assert.deepEqual(await pendingRuns(root), []);
});

let projects = 0;
function project(film = { stage: { w: 1920, h: 1080 }, tracks: [] }) {
  const root = join(scratch, `p${++projects}`);
  mkdirSync(root, { recursive: true });
  writeFileSync(join(root, 'film.html'), filmHtml(film));
  return root;
}
const b64 = (text) => Buffer.from(text).toString('base64');
/** A multipart request's form, as the fake got it. */
const formOf = (call) => new Request('http://x', { method: 'POST', headers: { 'content-type': call.headers['content-type'] }, body: call.body }).formData();

test('tts: the file lands, its timed words a WebVTT beside it, and the receipt says what landed, not what it cost', async () => {
  const root = project();
  const text = await runGet(root, 'tts', { out: 'intro', text: SAID, voice: 'v-1' });
  const receipt = JSON.parse(text);
  assert.deepEqual(receipt, { src: 'assets/audio/vo/intro.mp3', dur: 2.8, voiceId: 'v-1', transcript: 'assets/audio/vo/intro.vtt' });
  assert.equal(readFileSync(join(root, 'assets/audio/vo/intro.mp3')).length, mp3(2.8).length);

  const [run] = calls;
  assert.equal(run.path, '/v1/text-to-speech/v-1/with-timestamps');
  assert.equal(run.headers['xi-api-key'], 'elevenlabs-test-0123456789');
  assert.deepEqual(JSON.parse(run.body), { text: SAID, model_id: 'eleven_v4' });

  assert.match(readFileSync(join(root, 'assets/audio/vo/intro.vtt'), 'utf8'), /00:00:01\.800 --> 00:00:02\.800\nHow <00:00:02\.050>are <00:00:02\.250>you\?/);
  const transcript = await readTranscript(root, 'assets/audio/vo/intro.mp3');
  assert.deepEqual(transcript.lines.map((l) => l.text), ['Hello there.', 'How are you?']);
  assert.ok(!existsSync(join(root, 'assets/index.jsonl')), 'no ledger');

  /* a voice-over without word times: no transcript, and the receipt says how to get one */
  refuse = () => [200, { audio_base64: mp3(1).toString('base64') }];
  const untimed = JSON.parse(await runGet(root, 'tts', { out: 'two', text: SAID, voice: 'v-1' }));
  assert.match(untimed.transcript, /^none: .*get asr/);
  assert.ok(!existsSync(join(root, 'assets/audio/vo/two.vtt')));
  refuse = null;

  /* voices come from the provider that speaks */
  const voices = JSON.parse(await runGet(root, 'voice', {}));
  assert.deepEqual(voices.voices.map((v) => v.voiceId), ['v-1']);
  assert.equal(calls.at(-1).path, '/v2/voices');
});

test('Fish Audio searches voices and saves a chosen voice through the Studio plugin host', async () => {
  const root = project();
  const voice = '0123456789abcdef0123456789abcdef';
  const pcm = new Uint8Array(44100 * 2);
  refuse = (call) => call.path === '/model'
    ? [200, { items: [{ _id: voice, title: 'Narrator', languages: ['zh'] }] }]
    : [200, Buffer.from(`data: ${JSON.stringify({ audio_base64: Buffer.from(pcm).toString('base64'), chunk_seq: 0, chunk_audio_offset_sec: 0,
      alignment: { audio_duration: 1, segments: [{ text: '你', start: 0.1, end: 0.4 }, { text: '好', start: 0.4, end: 0.8 }] } })}\n\n`)];
  const found = JSON.parse(await runGet(root, 'voice', { language: 'zh' }, { via: 'fishaudio' }));
  assert.equal(found.voices[0].voiceId, voice);
  const receipt = JSON.parse(await runGet(root, 'tts', { out: 'opening', text: '你好。', voice }, { via: 'fishaudio' }));
  /* the person's own voices, then the library's */
  assert.deepEqual(calls.map(c => c.path), ['/model', '/model', '/v1/tts/stream/with-timestamp']);
  assert.equal(calls[2].headers.authorization, 'Bearer fishaudio-test-0123456789');
  assert.equal(calls[2].headers.model, 's3-pro');
  assert.equal(receipt.voiceId, voice);
  assert.equal(receipt.src, 'assets/audio/vo/opening.wav');
  assert.equal(receipt.dur, 1);
  assert.deepEqual(readFileSync(join(root, receipt.src)), Buffer.from(wav(pcm, 44100)));
  assert.equal(receipt.transcript, 'assets/audio/vo/opening.vtt', 'its words, each with its time');
});

test('tts sends the performance tags to the voice provider and saves only the timed dialogue in WebVTT', async () => {
  const root = project();
  const said = '<emotion value="calm"/><speed ratio="1.05"/><volume ratio="1.0"/>Man, listen. <break time="400ms" />[laughter] Here we go.';
  const words = ['<emotion', 'value="calm"/><speed', 'ratio="1.05"/><volume', 'ratio="1.0"/>Man,', 'listen.',
    '<break', 'time="400ms" />', '[laughter]', 'Here', 'we', 'go.'];
  const start = [0, 0, 0, 0.2, 0.4, 0.8, 0.8, 1.2, 1.6, 1.8, 2];
  const end = [0, 0, 0, 0.35, 0.8, 1.2, 1.2, 1.6, 1.75, 1.95, 2.3];
  refuse = () => [200, Buffer.from([
    { type: 'chunk', data: Buffer.alloc(44100 * 2 * 3).toString('base64') },
    { type: 'timestamps', word_timestamps: { words, start, end } },
  ].map((event) => `data: ${JSON.stringify(event)}\n\n`).join(''))];

  const receipt = JSON.parse(await runGet(root, 'tts', { out: 'directed', text: said, voice: 'v-1' }, { via: 'cartesia' }));
  assert.equal(JSON.parse(calls[0].body).transcript, said);
  assert.equal(receipt.transcript, 'assets/audio/vo/directed.vtt');
  assert.doesNotMatch(readFileSync(join(root, receipt.transcript), 'utf8'), /&lt;|laughter|ratio=/);
  const { lines } = await readTranscript(root, receipt.src);
  assert.deepEqual(lines.map(({ text, startMs, marks }) => ({ text, startMs, marks })), [
    { text: 'Man, listen.', startMs: 200, marks: [{ index: 0, startMs: 200 }, { index: 5, startMs: 400 }] },
    { text: 'Here we go.', startMs: 1600, marks: [{ index: 0, startMs: 1600 }, { index: 5, startMs: 1800 }, { index: 8, startMs: 2000 }] },
  ]);
});

test('a file is never written through a link the project brings under assets/', { skip: process.platform === 'win32' }, async () => {
  const root = project();
  const elsewhere = mkdtempSync(join(tmpdir(), 'of-elsewhere-'));
  mkdirSync(join(root, 'assets'), { recursive: true });
  symlinkSync(elsewhere, join(root, 'assets/audio'));
  await runGet(root, 'tts', { out: 'intro', text: SAID, voice: 'v-1' }).catch(() => {});
  assert.ok(!existsSync(join(elsewhere, 'vo/intro.mp3')), 'nothing landed outside the project');
});

test('wrong options are refused before anything is sent (exit 2)', async () => {
  const root = project();
  writeFileSync(join(root, 'note.txt'), 'x');
  const refused = async (verb, args, pattern) => {
    await assert.rejects(runGet(root, verb, args), (e) => e.code === 2 && pattern.test(e.message));
  };
  await refused('tts', { out: 'intro', text: 'hi' }, /needs --voice <voiceId>/);
  /* a folder or an extension is dropped (`vo/intro`, `intro.mp3` are `intro`: get-out.test.mjs), never a way out */
  await refused('tts', { out: '../intro', text: 'hi', voice: 'v' }, /^--out "\.\.\/intro" leaves the project\. --out is a name/);
  await refused('tts', { out: 'vo/intro:1', text: 'hi', voice: 'v' }, /^--out is a name/);
  await refused('tts', { out: 'intro', text: 'hi', voice: 'v', speed: '2' }, /tts has no --speed/);
  await refused('sfx', { out: 'ding', prompt: 'a chime', sec: '40' }, /--sec is a number from 0.5 to 22/);
  await refused('image', { out: 'hero', prompt: 'a key', ratio: '5:4' }, /--ratio is one of/);
  await refused('asr', { src: '../elsewhere.wav' }, /not a path inside the project/);
  await refused('asr', { src: 'missing.wav' }, /not in the project/);
  await refused('asr', { src: 'note.txt' }, /wants a sound or video file/);
  await refused('video', { out: 'shot', prompt: 'p', 'last-frame': 'note.txt' }, /wants a picture/);
  await refused('dance', {}, /there is no dance/);
  assert.equal(calls.length, 0);
});

test('a key at the spending limit set on it: the agent is told to stop and that the key\'s limit is what to change', async () => {
  const root = project();
  refuse = () => [403, { error: { message: 'Key limit exceeded (total limit). $200.03 of $200.00 used; does not reset.' } }];
  const told = [];
  await assert.rejects(runGet(root, 'music', { out: 'bed', prompt: 'calm pad', sec: '30' }, { tell: (n) => told.push(n), ask: async () => 'allow' }),
    (/** @type {any} */ e) => /the ElevenLabs key reached the spending limit set on it/.test(e.message) && /raise or remove that limit/.test(e.message) && !/did not accept your key/.test(e.message));
  assert.deepEqual(told, [], 'not a balance to top up');
  assert.ok(!existsSync(join(root, 'assets')));
});

test('not enough balance: the agent is told to stop and where the person tops it up, the person is told in Studio, nothing landed', async () => {
  const root = project();
  refuse = () => [402, { detail: { status: 'quota_exceeded', message: 'This request exceeds your quota.' } }];
  const told = [];
  const asked = [];
  await assert.rejects(runGet(root, 'music', { out: 'bed', prompt: 'calm pad', sec: '30' }, { tell: (n) => told.push(n), ask: async (s) => { asked.push(s); return 'allow'; } }), {
    message: 'This did not run: ElevenLabs doesn\'t have enough balance. The person can top it up at https://elevenlabs.io/app/subscription, or switch to another service. '
      + 'Nothing was made. Stop and tell them; do not run it again until they say so.',
  });
  assert.deepEqual(told, [{ kind: 'balance', provider: 'ElevenLabs', providerId: 'elevenlabs' }]);
  assert.deepEqual(asked, [], 'nothing to allow');
  assert.equal(calls.length, 1, 'not tried again');
  assert.ok(!existsSync(join(root, 'assets')));
  assert.equal(JSON.parse(calls[0].body).music_length_ms, 30_000);
});

test('the model: the person\'s choice for each kind of media, the provider\'s first otherwise, --model for one run', async () => {
  const root = project();
  await changeSettings((s) => { s.model = { tts: 'eleven_v4_turbo', music: 'music_v2' }; });
  const modelOf = async (verb, args, options) => {
    await runGet(root, verb, args, options);
    return JSON.parse(calls.at(-1).body).model_id;
  };
  assert.equal(await modelOf('tts', { out: 'intro', text: SAID, voice: 'v-1' }), 'eleven_v4_turbo');
  assert.equal(await modelOf('music', { out: 'bed', prompt: 'calm pad' }), 'music_v2');
  assert.equal(await modelOf('sfx', { out: 'ding', prompt: 'a chime' }), 'eleven_text_to_sound_v3', 'the first');
  assert.equal(await modelOf('music', { out: 'bed', prompt: 'calm pad' }, { model: 'music_v2_5' }), 'music_v2_5');
  await assert.rejects(runGet(root, 'sfx', { out: 'ding', prompt: 'a chime' }, { model: 'seedance-2.0' }), (e) => e.code === 2 && /--model is one of eleven_text_to_sound_v3 with ElevenLabs/.test(e.message));
});

test('video: the person confirms what will be made first, without amounts; no page means ask them and run again with --yes', async () => {
  const root = project();
  writeFileSync(join(root, 'first.png'), 'png');
  const args = { out: 'shot', prompt: 'a slow push into a glowing triangle', 'first-frame': 'first.png' };

  await assert.rejects(runGet(root, 'video', args, { ask: async () => null }), (e) => e.code === 1 && /expensive.*--yes/.test(e.message) && !/credit|\d/.test(e.message.replace('--yes', '')));
  assert.equal(calls.length, 0, 'nothing made');

  const asked = [];
  const receipt = JSON.parse(await runGet(root, 'video', args, { ask: async (spend) => { asked.push(spend); return 'allow'; } }));
  assert.deepEqual(asked, [{ kind: 'video', provider: 'fal.ai', model: 'Seedance 2.0', seconds: 5, resolution: '1080p', prompt: args.prompt }]);
  assert.equal(calls[0].path, '/bytedance/seedance-2.0/image-to-video');
  const sent = JSON.parse(calls[0].body);
  assert.deepEqual([sent.image_url, sent.duration], [`data:image/png;base64,${b64('png')}`, '5']);
  assert.equal(receipt.src, 'assets/video/shot.mp4');
  assert.equal(readFileSync(join(root, 'assets/video/shot.mp4'), 'utf8'), 'mp4');

  await assert.rejects(runGet(root, 'video', args, { ask: async () => 'deny' }), /chose not to make this video clip/);
  asked.length = 0;
  await runGet(root, 'video', args, { yes: true, ask: async (spend) => { asked.push(spend); return 'allow'; } });
  assert.deepEqual(asked, [], 'with --yes: no question');
});

test('Kling 4.5: a 45 s draft can be finished from its project file without resubmitting the prompt', async () => {
  const root = project();
  const asked = [];
  const pick = { via: 'fal', model: 'kling-4.5-preview', ask: async (spend) => { asked.push(spend); return 'allow'; } };
  let expiresAt = Date.now() + 60_000;
  let finish = false;
  refuse = (call) => {
    if (call.path.startsWith('/kling/v4.5-preview/')) {
      finish = call.path.endsWith('/draft-to-video');
      return [200, { status_url: `${base}/queue/status`, response_url: `${base}/queue/result` }];
    }
    if (!finish && call.path === '/queue/result') return [200, { video: { url: `${base}/sample.mp4` }, draft_id: 'sample-id', draft_expires_at: expiresAt }];
    if (call.path === '/sample.mp4') return [200, Buffer.from('sample-mp4')];
    return answer(call);
  };
  const input = { out: 'sample', duration: '45', prompt: 'coast', 'aspect-ratio': '21:9' };
  await assert.rejects(runGet(root, 'video', { ...input, duration: '46' }, pick), /to 45/);
  await assert.rejects(runGet(root, 'video', { ...input, duration: '2' }, pick), /3 to 45/);
  await assert.rejects(runGet(root, 'video', { ...input, resolution: '720p' }, pick), /480p or 1080p/);
  await assert.rejects(runGet(root, 'video', input, { ...pick, model: 'kling-3.0-pro' }), /at most 30/);
  assert.equal(asked.length, 0);
  assert.equal(calls.length, 0);
  const draft = JSON.parse(await runGet(root, 'video', input, pick));
  assert.equal(calls[0].path, '/kling/v4.5-preview/text-to-video');
  assert.deepEqual(JSON.parse(calls[0].body), { prompt: 'coast', duration: 45, resolution: '480p', aspect_ratio: '21:9' });
  assert.equal(draft.draftId, undefined, 'the provider id stays in the project record');
  assert.equal(draft.draftExpiresAt, expiresAt);
  const entry = (await madeView(root))[draft.src];
  assert.deepEqual(entry.finishDraft, { out: 'sample-2', expiresAt, via: 'fal' });
  assert.ok(!JSON.stringify(entry).includes('sample-id'));
  const finalArgs = { draft: draft.src, out: entry.finishDraft.out };
  await assert.rejects(runGet(root, 'video', { ...finalArgs, prompt: 'other' }, pick), /only --draft/);
  await assert.rejects(runGet(root, 'video', finalArgs, { ...pick, model: 'kling-3.0-pro' }), /--draft needs/);
  await assert.rejects(runGet(root, 'video', { ...finalArgs, out: 'SAMPLE' }, pick), /different --out/);
  await assert.rejects(runGet(root, 'video', finalArgs, { ask: async () => 'deny' }), /chose not to make/);
  const final = JSON.parse(await runGet(root, 'video', finalArgs, { ask: pick.ask }));
  const posts = calls.filter(c => c.method === 'POST');
  assert.equal(posts.length, 2);
  assert.equal(posts[1].path, '/kling/v4.5-preview/draft-to-video');
  assert.deepEqual(JSON.parse(posts[1].body), { draft_id: 'sample-id' });
  assert.deepEqual(asked.map(s => [s.seconds, s.resolution]), [[45, '480p'], [45, '1080p']]);
  assert.equal(final.dur, 45);
  assert.equal(final.resolution, '1080p');
  assert.equal(final.src, 'assets/video/sample-2.mp4');
  assert.equal((await madeView(root))[final.src].again, undefined, 'a final is not another draft request');
  assert.equal(readFileSync(join(root, draft.src), 'utf8'), 'sample-mp4');
  expiresAt = Date.now() - 1000;
  const expired = JSON.parse(await runGet(root, 'video', { ...input, out: 'expired', prompt: 'sunrise' }, pick));
  const previous = calls.length;
  await assert.rejects(runGet(root, 'video', { ...finalArgs, draft: expired.src }, pick), /expired/);
  assert.equal(calls.length, previous);
  writeFileSync(join(root, draft.src), 'unrelated');
  await assert.rejects(runGet(root, 'video', finalArgs, pick), /original Kling/);
});

test('Kling 4.5: a last frame alone is enough only on a model that supports it', async () => {
  const root = project();
  writeFileSync(join(root, 'end.png'), 'png');
  const args = { out: 'finish', 'last-frame': 'end.png', resolution: '1080p' };
  const pick = { via: 'fal', model: 'kling-4.5-preview', yes: true };
  await assert.rejects(runGet(root, 'video', args, { ...pick, model: 'seedance-2.0' }), /needs --first-frame/);
  await assert.rejects(runGet(root, 'video', { out: 'empty' }, pick), /needs --prompt/);
  assert.equal(calls.length, 0);
  refuse = (call) => call.path === '/kling/v4.5-preview/image-to-video'
    ? [200, { status_url: base + '/queue/status', response_url: base + '/queue/result' }] : answer(call);
  const done = JSON.parse(await runGet(root, 'video', args, pick));
  assert.deepEqual(JSON.parse(calls[0].body), { duration: 5, resolution: '1080p', end_image_url: 'data:image/png;base64,' + b64('png') });
  assert.equal((await madeView(root))[done.src].finishDraft, undefined);
});

test('OpenFilm finishes its own Kling draft without uploading the clip or sending the prompt again', async () => {
  const { default: openfilm } = await import('../../../packages/openfilm/studio/server/providers/openfilm.mjs');
  const original = process.env.OPENFILM_API_URL;
  const root = project();
  const model = 'fal/kling-4.5-preview';
  const draft = { draftId: 'opaque-cloud-reference', draftExpiresAt: Date.now() + 600000 };
  const runs = [];
  refuse = (call) => {
    if (call.path === '/v1/media/models') return [200, { models: { video: [{ id: model, name: 'Kling 4.5 Preview' }] } }];
    if (call.path !== '/v1/media/run') return [404, {}];
    const body = JSON.parse(call.body);
    runs.push(body);
    const src = 'assets/video/' + body.args.out + '.mp4';
    const meta = body.args.draft ? {} : draft;
    return [200, { files: [{ path: src, base64: b64('generated ' + src) }],
      index: [{ src, kind: 'video', dur: 9, from: { sec: 9, ...meta } }], receipt: { src, dur: 9, ...meta } }];
  };
  try {
    process.env.OPENFILM_API_URL = base;
    await openfilm.refresh({ force: true });
    await changeSettings((s) => { s.keys.openfilm = 'ofk_test0123456789'; });
    const clip = JSON.parse(await runGet(root, 'video', { out: 'proof', prompt: 'rain', duration: '9' }, { via: 'openfilm', model, yes: true }));
    assert.equal(clip.draftId, undefined);
    const args = { draft: clip.src, out: 'final' };
    await assert.rejects(runGet(root, 'video', args, { via: 'fal', yes: true }), /same Kling/);
    const final = JSON.parse(await runGet(root, 'video', args, { yes: true }));
    assert.equal(final.src, 'assets/video/final.mp4');
    assert.equal(runs.length, 2);
    assert.deepEqual(runs[1].args, { ...args, draftId: draft.draftId, resolution: '1080p', duration: 9 });
    assert.equal(runs[1].model, model);
    assert.deepEqual(runs[1].inputs, []);
    assert.ok(!calls.some((call) => call.path === '/v1/media/uploads'));
  } finally {
    if (original === undefined) delete process.env.OPENFILM_API_URL;
    else process.env.OPENFILM_API_URL = original;
    await openfilm.refresh({ force: true }).catch(() => {});
    await changeSettings((s) => { delete s.keys.openfilm; });
  }
});

test('video generation reads the selected linked reference pictures, including Windows metadata links', async (t) => {
  for (const metadata of [false, true]) await t.test(metadata ? 'metadata links on a share' : 'file-system links', {
    skip: !metadata && process.platform === 'win32' && 'links require Developer Mode',
  }, async () => {
    calls.length = 0;
    const root = project();
    const away = join(scratch, `references-${projects}`);
    mkdirSync(join(away, 'Pictures'), { recursive: true });
    writeFileSync(join(away, 'person.png'), 'selected person');
    writeFileSync(join(away, 'Pictures', 'scene.png'), 'selected scene');
    const mode = metadata ? { platform: 'win32', makeLink: async () => { throw Object.assign(new Error('share refuses reparse points'), { code: 'UNKNOWN' }); } } : {};
    await bringIn(root, 'assets', [join(away, 'person.png'), join(away, 'Pictures')], 'link', mode);
    const refs = ['assets/person.png', 'assets/Pictures/scene.png'];
    const receipt = JSON.parse(await runGet(root, 'video', { out: 'linked', prompt: 'Use the two selected pictures', 'input-reference': refs }, { yes: true }));
    assert.equal(receipt.src, 'assets/video/linked.mp4');
    const sent = JSON.parse(calls[0].body);
    assert.deepEqual(sent.image_urls, ['selected person', 'selected scene'].map((body) => `data:image/png;base64,${b64(body)}`));
    assert.equal(readFileSync(join(away, 'person.png'), 'utf8'), 'selected person', 'reading a reference does not change it');
    assert.ok(!metadata || !existsSync(join(root, 'assets/person.png')), 'metadata links need no copied file');
  });
});

test('a project cannot approve an external generation reference by forging its link metadata', async () => {
  const root = project();
  const privateFile = join(scratch, 'not-selected.png');
  writeFileSync(privateFile, 'private picture');
  mkdirSync(join(root, 'assets'));
  changeMediaReferences(root, () => [{ name: 'assets/forged.png', to: privateFile, directory: false, added: Date.now() }]);
  await assert.rejects(runGet(root, 'video', { out: 'refused', prompt: 'x', 'input-reference': ['assets/forged.png'] }, { yes: true }), /not a path inside the project/);
  assert.equal(calls.length, 0, 'nothing is uploaded or generated');
});

test('asr: the speech alone is sent, its transcript lands beside the recording, and is not made twice', async () => {
  const root = project();
  mkdirSync(join(root, 'assets/upload'), { recursive: true });
  const wav = join(root, 'assets/upload/talk.wav');
  execFileSync('ffmpeg', ['-v', 'error', '-f', 'lavfi', '-i', 'sine=frequency=440:duration=1:sample_rate=48000', '-ac', '2', wav]);
  const receipt = JSON.parse(await runGet(root, 'asr', { src: 'assets/upload/talk.wav' }));
  assert.deepEqual(receipt, { src: 'assets/upload/talk.wav', text: 'One two.', transcript: 'assets/upload/talk.vtt' });
  assert.match(readFileSync(join(root, 'assets/upload/talk.vtt'), 'utf8'), /^WEBVTT\n\n00:00:00\.100 --> .*\nOne <00:00:00\.500>two\./);
  const file = (await formOf(calls[0])).get('file');
  const proxy = Buffer.from(await file.arrayBuffer());
  assert.equal(file.name, 'talk.mp3', 'ElevenLabs takes its speech as MP3');
  const at = proxy.toString('ascii', 0, 3) === 'ID3' ? 10 + ((proxy[6] << 21) | (proxy[7] << 14) | (proxy[8] << 7) | proxy[9]) : 0;
  assert.equal(proxy[at + 1] & 0xfe, 0xf2, 'MPEG-2 layer III');
  assert.equal((proxy[at + 2] >> 2) & 3, 2, '16 kHz');
  assert.equal(proxy[at + 3] >> 6, 3, 'mono');

  const again = JSON.parse(await runGet(root, 'asr', { src: 'assets/upload/talk.wav' }));
  assert.equal(again.skip, true);
  assert.equal(again.text, 'One two.');
  const transcribed = () => calls.filter((c) => c.path === '/v1/speech-to-text').length;
  assert.equal(transcribed(), 1, 'transcribed once');
  await runGet(root, 'asr', { src: 'assets/upload/talk.wav', force: true });
  assert.equal(transcribed(), 2, '--force transcribes again');
});

test('sts: the part of a recording goes as 16 kHz speech, the changed voice lands as long as it, with the recording\'s own words of that part', async () => {
  const root = project();
  mkdirSync(join(root, 'assets/upload'), { recursive: true });
  execFileSync('ffmpeg', ['-v', 'error', '-f', 'lavfi', '-i', 'sine=frequency=440:duration=4:sample_rate=48000', '-ac', '2', join(root, 'assets/upload/talk.wav')]);
  writeFileSync(join(root, 'assets/upload/talk.vtt'), 'WEBVTT\n\n00:00:00.500 --> 00:00:01.500\nFirst line.\n\n00:00:02.200 --> 00:00:03.400\nSecond <00:00:02.900>line.\n');
  const receipt = JSON.parse(await runGet(root, 'sts', { out: 'talk-ada', src: 'assets/upload/talk.wav', voice: 'v-1', from: '2', to: '3.5' }));
  assert.deepEqual(receipt, { provider: 'elevenlabs', model: 'eleven_voice_changer_v2', src: 'assets/audio/vo/talk-ada.wav', dur: 1.52, voice: 'v-1', of: 'assets/upload/talk.wav' });
  const [run] = calls.filter((c) => c.path.startsWith('/v1/voice-changer/'));
  assert.equal(run.path, '/v1/voice-changer/v-1');
  const sent = await formOf(run);
  /* a second and a half of it, one channel at 16 kHz */
  assert.equal((await sent.get('audio').arrayBuffer()).byteLength, 1.5 * 16000 * 2);
  const landed = readFileSync(join(root, 'assets/audio/vo/talk-ada.wav'));
  assert.equal(landed.readUInt32LE(40), (1.5 * 24000 + 480) * 2, 'as long as the part, and 20 ms after');
  /* the words said in that part, at their times in it */
  const words = await readTranscript(root, 'assets/audio/vo/talk-ada.wav');
  assert.deepEqual(words.lines.map((l) => [l.text, l.startMs, l.endMs]), [['Second line.', 200, 1400]]);
  /* refused before anything is sent: too short, a part past the shortest */
  calls.length = 0;
  await assert.rejects(runGet(root, 'sts', { out: 'x', src: 'assets/upload/talk.wav', voice: 'v-1', from: '2', to: '2.1' }), /at least 0\.3 s/);
  await assert.rejects(runGet(root, 'sts', { out: 'x', src: 'assets/upload/talk.wav', voice: 'v-1', from: '3.9' }), /less than 0\.3 s/);
  assert.equal(calls.filter((c) => c.path.startsWith('/v1/voice-changer/')).length, 0);
});

test('asr: a recording outside assets/ gets its transcript beside it too; the tools\' files are refused', async () => {
  const root = project();
  execFileSync('ffmpeg', ['-v', 'error', '-f', 'lavfi', '-i', 'sine=frequency=440:duration=1', join(root, 'talk.wav')]);
  assert.deepEqual(JSON.parse(await runGet(root, 'asr', { src: 'talk.wav' })), { src: 'talk.wav', text: 'One two.', transcript: 'talk.vtt' });
  assert.match(readFileSync(join(root, 'talk.vtt'), 'utf8'), /^WEBVTT\n\n00:00:00\.100 --> .*\nOne <00:00:00\.500>two\./);

  /* a video the film is made like, kept beside the film but not in it */
  mkdirSync(join(root, 'references'));
  execFileSync('ffmpeg', ['-v', 'error', '-f', 'lavfi', '-i', 'color=c=black:s=64x64:d=1', '-f', 'lavfi', '-i', 'sine=frequency=440:duration=1',
    '-c:v', 'mpeg4', '-c:a', 'aac', '-shortest', join(root, 'references/ref.mp4')]);
  assert.deepEqual(JSON.parse(await runGet(root, 'asr', { src: 'references/ref.mp4' })), { src: 'references/ref.mp4', text: 'One two.', transcript: 'references/ref.vtt' });
  assert.match(readFileSync(join(root, 'references/ref.vtt'), 'utf8'), /\nOne <00:00:00\.500>two\./);
  assert.equal(JSON.parse(await runGet(root, 'asr', { src: 'references/ref.mp4' })).skip, true, 'not made twice');

  /* files and folders starting with a dot are the tools': nothing is sent, nothing is written there */
  mkdirSync(join(root, '.git'));
  writeFileSync(join(root, '.git/talk.wav'), 'RIFF');
  await assert.rejects(runGet(root, 'asr', { src: '.git/talk.wav' }), (e) => e.code === 2 && /belongs to the tools/.test(e.message));
  assert.ok(!existsSync(join(root, '.git/talk.vtt')));
  assert.equal(calls.filter((c) => c.path === '/v1/speech-to-text').length, 2);

  /* a timeline of the project names the project's recordings from its own folder: `..` is not a tool's */
  const timeline = join(root, 'timelines', 'Two');
  mkdirSync(timeline, { recursive: true });
  writeFileSync(join(timeline, 'film.html'), filmHtml({ stage: { w: 1920, h: 1080 }, tracks: [] }));
  rmSync(join(root, 'talk.vtt'));
  assert.deepEqual(JSON.parse(await runGet(timeline, 'asr', { src: '../../talk.wav' })), { src: '../../talk.wav', text: 'One two.', transcript: '../../talk.vtt' });
  assert.ok(existsSync(join(root, 'talk.vtt')), 'beside the recording, for every timeline');
  await assert.rejects(runGet(timeline, 'asr', { src: '../../.git/talk.wav' }), (e) => e.code === 2 && /belongs to the tools/.test(e.message));

  /* no transcript can be written into a linked folder: refused before the service is asked */
  const linked = realpathSync(mkdtempSync(join(tmpdir(), 'of-linked-')));
  copyFileSync(join(root, 'talk.wav'), join(linked, 'talk.wav'));
  mkdirSync(join(root, 'assets'), { recursive: true });
  addLinkedPlaces([linked]);
  changeMediaReferences(root, () => [{ name: 'assets/linked', to: linked, directory: true, added: Date.now() }]);
  const asked = calls.length;
  for (const [folder, src] of [[root, 'assets/linked/talk.wav'], [timeline, '../../assets/linked/talk.wav']]) {
    await assert.rejects(runGet(folder, 'asr', { src }), (e) => e.code === 2 && /linked folder/.test(e.message));
  }
  assert.equal(calls.length, asked);

  /* what is made from one lands in the project, and writes nothing beside it: the voice of a linked recording is changed */
  const changed = JSON.parse(await runGet(root, 'sts', { out: 'linked-ada', src: 'assets/linked/talk.wav', voice: 'v-1' }));
  assert.equal(changed.src, 'assets/audio/vo/linked-ada.wav');
  assert.deepEqual(readdirSync(linked), ['talk.wav']);
});

test('asr: a MiMo transcript lands beside the recording, its words carrying the time each stretch was said', async () => {
  const root = project();
  mkdirSync(join(root, 'assets'), { recursive: true });
  execFileSync('ffmpeg', ['-v', 'error', '-f', 'lavfi', '-i', 'sine=frequency=440:duration=1', join(root, 'assets/talk.wav')]);
  refuse = () => [200, { choices: [{ message: { content: '你好，世界。Hello there.' } }], usage: { seconds: 4 } }];
  const receipt = JSON.parse(await runGet(root, 'asr', { src: 'assets/talk.wav' }, { via: 'mimo' }));
  /* MiMo named with --via, not the person's choice for transcripts: the receipt says what made it, to tell them */
  const { madeWith, ...rest } = receipt;
  assert.match(madeWith, /^Made by Xiaomi MiMo with .*not the person's choice/);
  assert.deepEqual(rest, { src: 'assets/talk.wav', text: '你好，世界。 Hello there.', transcript: 'assets/talk.vtt' });
  const sent = calls.at(-1);
  const body = JSON.parse(sent.body.toString('utf8'));
  assert.equal(sent.path, '/v1/chat/completions');
  assert.equal(sent.headers['api-key'], 'mimo-test-0123456789');
  assert.equal(body.model, 'mimo-v2.5-asr');
  assert.match(body.messages[0].content[0].input_audio.data, /^data:audio\/mpeg;base64,/);
  /* one line a sentence; each word a timestamp tag inside it, the first of a line the cue's own start */
  const vtt = readFileSync(join(root, 'assets/talk.vtt'), 'utf8');
  assert.match(vtt, /^WEBVTT\n\n00:00:00\.000 --> 00:00:00\.\d{3}\n你<00:00:00\.\d{3}>好，<00:00:00\.\d{3}>世<00:00:00\.\d{3}>界。\n\n00:00:00\.\d{3} --> 00:00:01\.\d{3}\nHello <00:00:00\.\d{3}>there\.\n$/);
  assert.equal(JSON.parse(await runGet(root, 'asr', { src: 'assets/talk.wav' })).skip, true, 'not made twice');
});

test('tts: a line spoken as a chat completion lands as a WAV, with no transcript until asr makes one', async () => {
  const root = project();
  refuse = () => [200, { choices: [{ message: { content: '', audio: { data: Buffer.from(wav(new Uint8Array(32000), 16000)).toString('base64') } } }] }];
  const said = JSON.parse(await runGet(root, 'tts', { out: 'line', text: 'Hello there.', voice: 'Chloe' }, { via: 'mimo' }));
  const { madeWith, ...rest } = said;
  assert.match(madeWith, /not the person's choice/);
  assert.deepEqual(rest, { src: 'assets/audio/vo/line.wav', dur: 1, voiceId: 'Chloe', transcript: 'none: the service does not time words; `openfilm media get asr --src` makes one' });
  assert.ok(existsSync(join(root, 'assets/audio/vo/line.wav')));
  const body = JSON.parse(calls.at(-1).body.toString('utf8'));
  assert.equal(calls.at(-1).path, '/v1/chat/completions');
  assert.equal(body.model, 'mimo-v2.5-tts');
  assert.deepEqual(body.messages, [{ role: 'assistant', content: 'Hello there.' }]);
  assert.deepEqual(body.audio, { format: 'wav', voice: 'Chloe' });
});

test('what lands stays in assets/, and the receipt leaves out what it cost', async (t) => {
  const root = project();
  const fal = listProviders().find((p) => p.id === 'fal');
  t.mock.method(fal, 'run', async () => ({
    files: [
      { path: '../escape.txt', bytes: Buffer.from('x') }, { path: 'assets/../../escape2.txt', bytes: Buffer.from('x') }, { path: 'film.html', bytes: Buffer.from('{}') },
      { path: '/tmp/abs.txt', bytes: Buffer.from('x') }, { path: 'assets/image/ok.png', bytes: Buffer.from('png') },
    ],
    index: [{ src: '../escape.txt', kind: 'file' }],
    receipt: { images: [{ src: 'assets/image/ok.png' }], costUsd: 0.04, balance: 12 },
  }));
  const text = await runGet(root, 'image', { out: 'ok', prompt: 'a key' });
  assert.ok(existsSync(join(root, 'assets/image/ok.png')));
  assert.ok(!existsSync(join(scratch, 'escape.txt')) && !existsSync(join(root, '..', 'escape2.txt')));
  assert.notEqual(readFileSync(join(root, 'film.html'), 'utf8'), '{}');
  assert.deepEqual(JSON.parse(text), { images: [{ src: 'assets/image/ok.png' }] });
});

test('subtitles translate through the provider chosen for it: each line its own, kept beside the transcript', async () => {
  const root = project({ stage: { w: 1920, h: 1080 }, tracks: [{ clips: [{ id: 'vo', src: 'assets/audio/vo/intro.mp3' }] }] });
  await runGet(root, 'tts', { out: 'intro', text: SAID, voice: 'v-1' });
  const translate = await subtitleTranslator(root);
  const result = await translateFilmSubtitles(root, 'fr', { translate });
  assert.deepEqual(result, { language: 'fr', translated: ['assets/audio/vo/intro.mp3'], already: 0, same: 0, failed: [] });
  const sent = JSON.parse(calls.at(-1).body);
  assert.equal(calls.at(-1).headers.authorization, 'Bearer openai-test-0123456789');
  assert.deepEqual(JSON.parse(sent.input), { language: 'fr', lines: ['Hello there.', 'How are you?'] });
  const { cues, languages } = await filmCaptions(root, { duration: async () => 2.8 });
  assert.deepEqual(languages, ['fr']);
  assert.deepEqual(cues.map((c) => [c.text, c.alt?.fr]), [['Hello there.', 'Bonjour.'], ['How are you?', 'Comment ça va ?']]);
  assert.ok(existsSync(join(root, 'assets/audio/vo/intro.fr.vtt')));

  /* its key gone: nothing translates, and the route says to connect one */
  await changeSettings((s) => { delete s.keys.openai; });
  assert.equal(await subtitleTranslator(root), null);
});

test('in the app, the agent translates subtitles with its own model: the lines asked as JSON, its answer read even with words around it', async () => {
  const root = project({ stage: { w: 1920, h: 1080 }, tracks: [{ clips: [{ id: 'vo', src: 'assets/audio/vo/intro.mp3' }] }] });
  await runGet(root, 'tts', { out: 'intro', text: SAID, voice: 'v-1' });
  const asked = [];
  const askAgent = async (text) => { asked.push(text); return 'Here they are:\n```json\n{"lines": ["Hallo.", "Wie geht es dir?"]}\n```'; };
  const result = await translateFilmSubtitles(root, 'de', { translate: await subtitleTranslator(root, { askAgent }) });
  assert.deepEqual(result.translated, ['assets/audio/vo/intro.mp3']);
  assert.match(asked[0], /"de"/);
  assert.match(asked[0], /"lines":\["Hello there.","How are you\?"\]/);
  const { cues } = await filmCaptions(root, { duration: async () => 2.8 });
  assert.deepEqual(cues.map((c) => c.alt?.de), ['Hallo.', 'Wie geht es dir?']);

  /* no agent ready: the service connected for translating does it; with none, the route says to connect one */
  const none = async () => { throw Object.assign(new Error('No agent is connected.'), { code: 'no-agent' }); };
  await changeSettings((s) => { s.keys.openai = 'openai-test-0123456789'; s.use.translate = 'openai'; });
  const before = calls.length;
  assert.deepEqual((await translateFilmSubtitles(root, 'fr', { translate: await subtitleTranslator(root, { askAgent: none }) })).translated, ['assets/audio/vo/intro.mp3']);
  assert.equal(calls.length, before + 1);
  await changeSettings((s) => { delete s.keys.openai; });
  await assert.rejects(translateFilmSubtitles(root, 'es', { translate: await subtitleTranslator(root, { askAgent: none }) }), (e) => e.status === 409 && e.code === 'no-translator');
});

test('a post\'s words translate at the agent\'s lightest thinking; a line given back as it was is asked again apart', async () => {
  const root = project({ stage: { w: 1920, h: 1080 }, tracks: [] });
  const asked = [];
  const askAgent = async (text, _signal, _model, _images, _onText, how) => {
    asked.push({ lines: JSON.parse(text.slice(text.indexOf('{"language"'))).lines, how });
    return asked.length === 1 ? '{"lines": ["Toller Schnitt!", "I used Seedance for the second shot.", "OpenFilm"]}' : '{"lines": ["Ich habe Seedance für die zweite Einstellung benutzt."]}';
  };
  const translate = await subtitleTranslator(root, { askAgent });
  const got = await translate({ src: 'community', language: 'de', lines: ['剪得真好！', 'I used Seedance for the second shot.', 'OpenFilm'], times: [], text: '', words: [], dur: 0, kind: 'text' });
  assert.deepEqual(got, ['Toller Schnitt!', 'Ich habe Seedance für die zweite Einstellung benutzt.', 'OpenFilm'], 'a name alone stays as it is, not asked again');
  assert.deepEqual(asked.map((a) => a.lines.length), [3, 1]);
  assert.deepEqual(asked[0].how, { light: true });
});

test('Studio: GET /api/get lists what can be got, never who makes it; a video run asks the page showing the project', async () => {
  {
    const api = (path, init = {}) => fetch(`${studio.origin}${path}`, { ...init, headers: { 'x-studio-key': studio.key, 'content-type': 'application/json', ...init.headers } });
    const { verbs, note } = await (await api('/api/get')).json();
    const media = Object.entries(VERBS).filter(([verb]) => !WEB_VERBS.includes(verb) && made(verb));
    assert.deepEqual(verbs.map((v) => Object.keys(v)), media.map(([, spec]) => ['verb', 'help', ...(spec.dir ? ['dir'] : []), 'options']));
    assert.equal(note, null);
    /* web search and web pages too, for an agent without its own, when something makes them */
    assert.deepEqual((await (await api('/api/get?web=1')).json()).verbs.map((v) => v.verb), Object.keys(VERBS).filter(made));
    assert.equal(verbs.find((v) => v.verb === 'tts').options.out.required, true);
    assert.equal((await api('/api/get?verb=dance')).status, 400);

    const { project: opened } = await (await api('/api/projects', { method: 'POST', body: JSON.stringify({ path: join(scratch, 'Shown') }) })).json();
    const stream = new WebSocket(`${studio.origin.replace(/^http/, 'ws')}/api/projects/${opened.id}/events`, { headers: { 'x-studio-key': studio.key } });
    const seen = [];
    const waiting = new Set();
    stream.onmessage = (e) => { seen.push(JSON.parse(String(e.data))); for (const check of [...waiting]) check(); };
    await new Promise((r) => { stream.onopen = r; });
    const next = (type) => new Promise((done) => {
      const check = () => {
        const index = seen.findIndex((e) => e.type === type);
        if (index >= 0) { waiting.delete(check); done(seen.splice(index, 1)[0]); }
      };
      waiting.add(check);
      check();
    });
    const requestVideo = (args, model) => api('/api/get', { method: 'POST', body: JSON.stringify({ folder: opened.path, verb: 'video', args, model }) }).then((r) => r.json());
    const answerAsk = (id, answer) => api(`/api/get/asks/${id}`, { method: 'POST', body: JSON.stringify(answer) });
    const running = requestVideo({ out: 'shot', prompt: 'p' });
    const { ask } = await next('ask');
    assert.deepEqual([ask.kind, ask.provider, ask.model, ask.seconds, ask.resolution], ['video', 'fal.ai', 'Seedance 2.0', 5, '1080p']);
    const feedback = '用 Seedance 2.0 Fast，改成 720p 和 7 秒。';
    assert.equal((await answerAsk(ask.id, { allow: true, feedback: '   ' })).status, 400);
    assert.deepEqual(await (await answerAsk(ask.id, { allow: true, feedback })).json(), { answered: true });
    assert.equal((await next('asked')).id, ask.id);
    const changed = await running;
    assert.equal(changed.ok, false);
    assert.ok(changed.text.includes(feedback));
    assert.match(changed.text, /without --yes/);
    assert.equal(calls.length, 0, 'feedback cannot submit the original proposal');
    assert.deepEqual(await (await answerAsk(ask.id, { allow: true })).json(), { answered: false });

    const revised = requestVideo({ out: 'shot', prompt: 'p', resolution: '720p', duration: '7' }, 'seedance-2.0-fast');
    const { ask: newAsk } = await Promise.race([next('ask'), revised.then((answer) => assert.fail(answer.text))]);
    assert.deepEqual([newAsk.model, newAsk.seconds, newAsk.resolution], ['Seedance 2.0 Fast', 7, '720p']);
    assert.equal(calls.length, 0, 'the revised proposal still waits for approval');
    assert.deepEqual(await (await answerAsk(newAsk.id, { allow: true })).json(), { answered: true });
    assert.equal((await next('asked')).id, newAsk.id);
    const answer = await revised;
    assert.equal(answer.ok, true);
    assert.equal(JSON.parse(answer.text).src, 'assets/video/shot.mp4');
    assert.equal(calls.filter(({ method }) => method === 'POST').length, 1);

    /* no balance: the page is told, with the provider to top up, and nothing waits for an answer */
    refuse = () => [402, { detail: { status: 'quota_exceeded' } }];
    const failed = await (await api('/api/get', { method: 'POST', body: JSON.stringify({ folder: opened.path, verb: 'sfx', args: { out: 'ding', prompt: 'a chime' } }) })).json();
    assert.deepEqual([failed.ok, failed.code], [false, 1]);
    assert.match(failed.text, /ElevenLabs doesn't have enough balance/);
    const { notice } = await next('notice');
    assert.deepEqual({ ...notice, id: typeof notice.id }, { id: 'string', kind: 'balance', provider: 'ElevenLabs', providerId: 'elevenlabs' });
    stream.close();

    const notProject = await (await api('/api/get', { method: 'POST', body: JSON.stringify({ folder: scratch, verb: 'tts', args: {} }) })).json();
    assert.deepEqual([notProject.ok, notProject.code], [false, 2]);
    assert.equal((await api('/api/get', { headers: { 'x-studio-key': 'wrong' } })).status, 401);
  }
});

const freePort = () => new Promise((done) => { const probe = netServer().listen(0, '127.0.0.1', () => { const { port } = probe.address(); probe.close(() => done(port)); }); });

/**
 * The Studio a command started in `home` (its run.json) asked to quit, as the CLI asks one (studio/client.mjs replace),
 * and waited for; one still there after a while is ended, its supervisor first. It runs apart (detached): nothing
 * else stops it.
 */
async function quitStudio(home) {
  let run;
  try { run = JSON.parse(readFileSync(join(home, 'run.json'), 'utf8')); } catch { return; }
  await fetch(`${run.origin}/api/quit`, { method: 'POST', headers: { 'x-studio-key': run.key }, signal: AbortSignal.timeout(5000) }).catch(() => {});
  const pids = [run.supervisor, run.pid].filter(Boolean);
  const alive = (pid) => { try { process.kill(pid, 0); return true; } catch { return false; } };
  for (const end = Date.now() + 15_000; Date.now() < end && pids.some(alive);) await new Promise((r) => setTimeout(r, 100));
  for (const pid of pids.filter(alive)) process.kill(pid, 'SIGKILL');
}

test('openfilm get: what can be got here, connected, partly or not at all; wrong commands exit 2', { timeout: 60_000 }, async (t) => {
  const bin = fileURLToPath(new URL('../../../packages/openfilm/bin/openfilm.mjs', import.meta.url));
  /* the library's model, where this checkout has none, fetched from nowhere into a cache of the test's own */
  Object.assign(process.env, { OPENFILM_LIBRARY_CACHE: mkdtempSync(join(tmpdir(), 'get-library-')), OPENFILM_LIBRARY_URL: 'http://127.0.0.1:9/library' });
  /* the local services' models as that cache has them (none), not as this computer's own had them when the providers
     loaded: on a machine with a model installed, this process would list what the commands it runs do not */
  await listProviders().find((p) => p.id === 'local')?.refresh?.();
  const env = { ...process.env, OPENFILM_STUDIO_PORT: String(await freePort()) };
  const home = process.env.OPENFILM_HOME;
  /* each command waited for, never run with spawnSync: that holds this process still, and with it the fake services
     the Studio the commands start asks (a run stood five minutes so, far past the deadline, and left its Studio
     running). At the deadline (t.signal) the command running ends and no other starts, so the end below quits the only
     Studio there is */
  const cli = (cwd, args, more = {}) => new Promise((done) => execFile(process.execPath, [bin, 'media', 'get', ...args], { cwd, env: { ...env, ...more }, encoding: 'utf8', signal: t.signal },
    (error, stdout, stderr) => done({ status: error ? (typeof error.code === 'number' ? error.code : null) : 0, stdout, stderr })));
  const get = (cwd, ...args) => cli(cwd, args);
  const root = project();
  /* the listing as the CLI prints it: the verbs' names padded to the longest shown */
  /* the person's own media first (media-library-get.mjs), then OpenFilm's own library (src/library-search.mjs), but
     for one verb's help */
  const { myMediaVerb } = await import('../../../packages/openfilm/studio/server/media-library-get.mjs');
  const own = [myMediaVerb()];
  const free = libraryVerbs();
  const lines = (list, width) => list.flatMap((v) => [`  ${v.verb.padEnd(width)}  ${v.help}${v.dir ? ` Saved under ${v.dir}/.` : ''}`,
    `${' '.repeat(width + 4)}${Object.entries(v.options).map(([n, o]) => flagHelp(n, o)).join(' ')}`]);
  const library = (width) => ['Free, offline, the person\'s own media: look here first.', ...lines(own, width), '',
    'Free, offline, from OpenFilm\'s own library (CC0): search it next, and make only what neither has.', ...lines(free, width), ''];
  const listing = (verbs, { one = false } = {}) => {
    const width = Math.max(...[...(one ? [] : [...own, ...free].map((v) => v.verb)), ...verbs].map((v) => v.length));
    return [
      'openfilm media get <what> [--option value …]   media for this project, saved under assets/',
      '  --yes              the person already agreed to what it spends',
      '',
      ...(one ? [] : [...library(width), 'From a connected service:']),
      /* an opt-in option (web-search's objective) is listed only for a service that takes it: none connected here does */
      ...lines(verbs.map((verb) => ({ verb, ...VERBS[verb], options: Object.fromEntries(Object.entries(VERBS[verb].options).filter(([, o]) => !o.optIn)) })), width),
    ];
  };
  const media = Object.keys(VERBS).filter((verb) => !WEB_VERBS.includes(verb) && made(verb));
  try {
    /* everything connected: the verbs, and nothing else */
    const listed = await get(scratch);
    assert.equal(listed.status, 0, listed.stderr);
    assert.equal(listed.stdout, `${[...listing(media), '', services()].join('\n')}\n`);
    const one = await get(root, 'image', '--help');
    assert.equal(one.status, 0);
    assert.match(one.stdout, /--ratio <16:9\|9:16/);
    assert.doesNotMatch(one.stdout, /--voice/);

    /* --model: this run with another model than the person's choice */
    const modelled = await get(root, 'music', '--model', 'music_v2', '--out', 'bed', '--prompt', 'calm pad');
    assert.equal(modelled.status, 0, modelled.stdout);
    assert.equal(JSON.parse(calls.at(-1).body).model_id, 'music_v2');

    /* web search and web pages: listed for an agent without its own (OPENFILM_GET_WEB=1), when something makes them */
    const withWeb = await cli(scratch, [], { OPENFILM_GET_WEB: '1' });
    assert.equal(withWeb.stdout, `${[...listing(Object.keys(VERBS).filter(made)), '', services()].join('\n')}\n`);

    /* nothing connected: no verbs, what to do instead */
    rmSync(providersFile());
    const nothing = await get(scratch);
    assert.equal(nothing.status, 0, nothing.stderr);
    assert.equal(nothing.stdout, `${library(Math.max(...free.map((v) => v.verb.length))).join('\n')}\n`
      + 'Nothing is connected for media here: each kind works only once the person connects a service that makes it (below). '
      + 'Until then, take what OpenFilm\'s own library has (its verbs are free and need nothing connected), make sound and pictures in code, '
      + 'or use a service the person has a key for (with its API docs), and save them under assets/. '
      + `\`openfilm media get <what> --help\` shows what one kind takes (${media.join(', ')}).\n\n${services()}\n`);
    assert.match(services(), /^Media services, each used with the person's own key: Alibaba \(transcripts, sound effects\), Brave Search \(web search\), Cartesia \(voice-over\), Doubao \(voice-over, transcripts\), ElevenLabs \(voice-over, voice changing, sound effects, music, transcripts\), fal\.ai \(images, video, music, sound effects\), Firecrawl \(web search\), Fish Audio \(voice-over, transcripts\), .*, Microsoft Azure \(voice-over\), .*, Tavily \(web search\), Volcengine \(video, images, sound effects, music\), Xiaomi MiMo \(voice-over, transcripts\)\. Free, open to everyone, connected with no key: Internet Archive \(video search\), NASA \(image search, video search\), Wikimedia Commons \(image search, video search\)\. In Studio, the OpenFilm logo at the top left opens Settings/);

    /* partly: what is connected, then one line for the rest with the services that make each, then the services there
       are; never who makes what is connected */
    await changeSettings((s) => { s.keys.elevenlabs = 'xi-test-0123456789'; for (const v of ['tts', 'sfx', 'music', 'asr']) s.use[v] = 'elevenlabs'; });
    /* the voice changer too: ElevenLabs is the only one connected that changes voices, so it is what changes them */
    const spoken = ['voice', 'tts', 'sts', 'sfx', 'music', 'asr'];
    const rest = media.filter((v) => !spoken.includes(v));
    const partly = await get(scratch);
    assert.equal(partly.stdout, `${[...listing(spoken), '',
      `Not connected here: ${rest.map(unconnected).join(', ')}. ${CONNECT_ONE}`, '', services()].join('\n')}\n`);
    assert.doesNotMatch(partly.stdout.replace(services(), ''), /ElevenLabs|made by/i);
    const image = await get(root, 'image', '--help');
    assert.equal(image.stdout, `${[...listing(['image'], { one: true }), '',
      `Not connected here: ${unconnected('image')}. ${CONNECT_ONE}`].join('\n')}\n`);
    const unavailable = await get(root, 'image', '--out', 'hero', '--prompt', 'a key');
    assert.equal(unavailable.status, 1);
    assert.match(unavailable.stdout, /^Not connected here: image \(ComfyUI, fal\.ai, Google, OpenAI, OpenRouter or Volcengine\)\. .*with their own key/);
    assert.equal(unavailable.stdout, `Not connected here: ${unconnected('image')}. ${CONNECT_ONE} Tell the person. `
      + 'Until then, make it in code, or use a service the person has a key for (with its API docs), and save it under assets/.\n');

    /* a search of the library: answered by the Studio running, which keeps it loaded, as the CLI answers it itself */
    const studio = JSON.parse(readFileSync(join(process.env.OPENFILM_HOME, 'run.json'), 'utf8'));
    const ask = (body) => fetch(`${studio.origin}/api/get/library`, { method: 'POST', headers: { 'content-type': 'application/json', 'x-studio-key': studio.key }, body: JSON.stringify(body) });
    const searched = await (await ask({ verb: 'sticker', args: { prompt: 'heart', limit: '3' } })).json();
    assert.deepEqual(searched, await libraryGet('sticker', { prompt: 'heart', limit: '3' }));
    assert.equal((await get(scratch, 'sticker', '--prompt', 'heart', '--limit', '3')).stdout, `${searched.lines.join('\n')}\n`);
    assert.equal((await ask({ verb: 'sticker', args: { take: 'openfilm/stickers/heart' } })).status, 400, 'taking one is the CLI\'s, in its project');
    assert.equal((await ask({ verb: 'transition', args: { prompt: 'glitch' } })).status, 400, 'transitions are the person\'s to pick in Studio');
    assert.equal((await ask({ verb: 'music', args: { prompt: 'calm' } })).status, 400);

    assert.equal((await get(scratch, 'tts', '--out', 'x')).status, 2, 'not in a project');
    /* a command used wrongly says so on standard error, as every action's command does */
    assert.match((await get(scratch, 'tts')).stderr, /is not in a project; `openfilm open` makes one/);
    /* (`a/b` would be taken as `b` and run) */
    const wrong = await get(root, 'tts', '--out', '../b', '--text', 'hi', '--voice', 'v');
    assert.equal(wrong.status, 2);
    assert.match(wrong.stderr, /--out "\.\.\/b" leaves the project\. --out is a name/);
    assert.equal((await get(root, 'tts', 'extra', '--out', 'x')).status, 2);
    assert.equal((await get(root, 'tts', '--via', 'nobody', '--out', 'x', '--text', 'hi', '--voice', 'v')).status, 2);
  } finally {
    await quitStudio(home);
  }
});

test('nothing connected: no verbs, and a note naming only what the services make', async () => {
  rmSync(providersFile());
  const { verbs, note } = await catalog();
  assert.deepEqual(verbs, []);
  assert.match(note, new RegExp(`\\(${Object.keys(VERBS).filter((v) => !WEB_VERBS.includes(v) && made(v)).join(', ')}\\)`));
  assert.doesNotMatch(note, /account/i);
  /* one kind: which services make it, and where the person connects one */
  assert.equal((await catalog('video')).note, `Not connected here: ${unconnected('video')}. ${CONNECT_ONE}`);
});

test('call: the person\'s own services are listed with what they do, and reached with their key', async () => {
  assert.equal((await catalog()).verbs.some((v) => v.verb === 'call'), false, 'listed only once there is one');
  assert.match((await catalog('call')).note, /added no services of their own/);
  await changeSettings((s) => { s.custom = [{ id: 'whisper', name: 'Whisper', url: `${base}/local`, key: 'local-key-1234', auth: 'Authorization: Bearer {key}', note: 'Transcribes, OpenAI style, word timings' }]; });
  const call = (await catalog()).verbs.find((v) => v.verb === 'call');
  assert.match(call.help, /--service whisper: Whisper at http:\/\/127\.0\.0\.1:\d+\/local\. Transcribes, OpenAI style, word timings/);
  assert.equal(call.help.includes('local-key-1234'), false);
  const root = project();
  mkdirSync(join(root, 'assets'), { recursive: true });
  writeFileSync(join(root, 'assets/vo.wav'), 'RIFF');
  refuse = () => [200, { text: 'hi', words: [{ word: 'hi', start: 0, end: 0.2 }] }];
  const said = await runGet(root, 'call', { service: 'whisper', path: '/v1/audio/transcriptions', file: 'file=assets/vo.wav', form: ['model=whisper-1'] });
  assert.match(said, /^Whisper answered 200 \(application\/json\):/);
  assert.equal(calls.at(-1).path, '/local/v1/audio/transcriptions');
  assert.equal(calls.at(-1).headers.authorization, 'Bearer local-key-1234');
  await assert.rejects(runGet(root, 'call', { service: 'nope' }), (e) => e.code === 2 && /There is no service nope: there is whisper/.test(e.message));
  await assert.rejects(runGet(root, 'call', { service: 'whisper', path: '//evil.com/' }), (e) => e.code === 2);
});

test('a voice-over spoken again without word timings: the last take\'s transcript goes, and the receipt says there is none', async () => {
  process.env.OPENFILM_TRASH_DIR ??= mkdtempSync(join(tmpdir(), 'of-trash-'));
  const root = project();
  mkdirSync(join(root, 'assets/audio/vo'), { recursive: true });
  writeFileSync(join(root, 'assets/audio/vo/intro.wav'), 'old take');
  writeFileSync(join(root, 'assets/audio/vo/intro.vtt'), 'WEBVTT\n\n00:00.000 --> 00:09.000\nThe old take, spoken slower\n');
  /* a WAV of a second of silence, as Groq answers (it times no words) */
  const wav = Buffer.alloc(44 + 32000);
  wav.write('RIFF', 0); wav.writeUInt32LE(36 + 32000, 4); wav.write('WAVEfmt ', 8); wav.writeUInt32LE(16, 16); wav.writeUInt16LE(1, 20); wav.writeUInt16LE(1, 22);
  wav.writeUInt32LE(16000, 24); wav.writeUInt32LE(32000, 28); wav.writeUInt16LE(2, 32); wav.writeUInt16LE(16, 34); wav.write('data', 36); wav.writeUInt32LE(32000, 40);
  await changeSettings((s) => { s.keys.groq = 'gsk-test-0123456789'; });
  refuse = (call) => (call.path === '/openai/v1/audio/speech' ? [200, wav] : [404, {}]);
  const said = await runGet(root, 'tts', { text: 'Hello', voice: 'troy', out: 'intro' }, { via: 'groq' });
  assert.equal(existsSync(join(root, 'assets/audio/vo/intro.vtt')), false);
  assert.match(said, /"transcript": "none: the service does not time words/);
});

test('what a run lands is on record with how it was made, and the run says so once', async () => {
  const root = project();
  const told = [];
  await runGet(root, 'sfx', { out: 'ding', prompt: 'a chime', sec: '1' }, { made: (at) => told.push(at) });
  const { readMade, madeView } = await import('../../../packages/openfilm/studio/server/media-made.mjs');
  const [record] = Object.values(readMade(root));
  assert.deepEqual({ path: record.path, verb: record.verb, via: record.via, by: record.by, model: record.model, args: record.args, refs: record.refs },
    { path: 'assets/audio/sfx/ding.mp3', verb: 'sfx', via: 'elevenlabs', by: 'ElevenLabs', model: 'eleven_text_to_sound_v3', args: { prompt: 'a chime', sec: 1 }, refs: [] });
  assert.deepEqual(told, [root]);
  assert.deepEqual((await madeView(root))['assets/audio/sfx/ding.mp3'].again, { verb: 'sfx', via: 'elevenlabs', model: 'eleven_text_to_sound_v3', args: { out: 'ding-2', prompt: 'a chime', sec: '1' } });
  /* asked again as the record says: a new file beside the first, a version of the same thing */
  const { again } = (await madeView(root))['assets/audio/sfx/ding.mp3'];
  refuse = (call) => (call.path === '/v1/sound-generation' ? [200, mp3(1.5)] : [404, {}]);
  await runGet(root, again.verb, again.args, { via: again.via, model: again.model });
  refuse = null;
  assert.ok(existsSync(join(root, 'assets/audio/sfx/ding-2.mp3')));
  assert.deepEqual((await madeView(root))['assets/audio/sfx/ding-2.mp3'].versions, ['assets/audio/sfx/ding.mp3', 'assets/audio/sfx/ding-2.mp3']);
  told.length = 1;
  /* a transcript makes no media: nothing more is said */
  mkdirSync(join(root, 'assets/upload'), { recursive: true });
  writeFileSync(join(root, 'assets/upload/talk.wav'), wav(new Uint8Array(32000), 16000));
  await runGet(root, 'asr', { src: 'assets/upload/talk.wav' }, { made: (at) => told.push(at) });
  assert.equal(told.length, 1);
});

test('what is found in a public collection keeps whose it is with the film: in its receipt, on record, and in CREDITS.md', async () => {
  const root = project();
  /* connected with no key */
  await changeSettings((s) => { s.keys.nasa = ''; });
  const receipt = JSON.parse(await runGet(root, 'image-search', { out: 'moon', prompt: 'moon' }, { via: 'nasa' }));
  const page = 'https://images.nasa.gov/details/as11-44-6552', license = 'https://www.nasa.gov/nasa-brand-center/images-and-media/';
  assert.deepEqual([receipt.creditsIn, receipt.images[0].credit, receipt.images[0].license, receipt.images[0].page], ['CREDITS.md', 'NASA/JSC', license, page]);
  assert.equal(readFileSync(join(root, 'CREDITS.md'), 'utf8'), `# Credits\n\n- assets/image/moon.jpg: NASA/JSC. ${page} ${license}\n`);
  const { readMade } = await import('../../../packages/openfilm/studio/server/media-made.mjs');
  const [record] = Object.values(readMade(root));
  assert.deepEqual([record.credit, record.page, record.by], ['NASA/JSC', page, 'NASA']);
  /* a service whose pictures are all under one licence of its own writes no such line */
  await runGet(root, 'sfx', { out: 'ding', prompt: 'a chime', sec: '1' });
  assert.equal(readFileSync(join(root, 'CREDITS.md'), 'utf8').split('\n').length, 4);
});

test('generated files retain multilingual names, spaces and URL punctuation on disk and in a film', async () => {
  const root = project();
  for (const out of ['春日长椅 01', '日本語 한글 🎬', 'नमस्ते', 'العَرَبِيَّة', 'Cafe\u0301', "take #1 + 100% & Bob's [$] (v2);=!"]) {
    const receipt = JSON.parse(await runGet(root, 'tts', { out, text: SAID, voice: 'v-1' }));
    const src = `assets/audio/vo/${out}.mp3`;
    assert.equal(receipt.src, src);
    assert.equal(readFileSync(join(root, src)).length, mp3(2.8).length);
    assert.ok(existsSync(join(root, `assets/audio/vo/${out}.vtt`)));
    const written = filmHtml({ stage: { w: 1920, h: 1080 }, tracks: [{ clips: [{ id: 'speech', src, at: 0, time: [0, 2.8] }] }] });
    const { doc, problems } = readFilmFile(written);
    assert.deepEqual(problems, []);
    assert.equal(doc.tracks[0].clips[0].src, src);
  }
});

test('invalid output names fail before contacting a paid provider', async () => {
  const root = project();
  /* (a folder in the project is dropped, `a\b` being `b` as on Windows: get-out.test.mjs) */
  for (const out of ['../outside', '..\\outside', 'vo/../../outside', '/tmp/outside', '..', '.hidden', 'a:b', 'a?b', 'a*b', 'a"b', 'a<b', 'a>b', 'a|b', 'a\0b', 'a\nb',
    'CON', 'aux', 'nul', 'LPT1', 'COM¹', 'vo/CON.mp3', 'trailing.', 'trailing ', '图'.repeat(81)]) {
    await assert.rejects(runGet(root, 'tts', { out, text: SAID, voice: 'v-1' }), (e) => e.code === 2, JSON.stringify(out));
  }
  assert.equal(calls.length, 0);
});

test('OpenFilm: a recording the lips follow (--audio) is refused before the person is asked, and nothing is sent', async () => {
  const { default: openfilm } = await import('../../../packages/openfilm/studio/server/providers/openfilm.mjs');
  const original = process.env.OPENFILM_API_URL;
  const root = project({ stage: { w: 1920, h: 1080 }, tracks: [] });
  mkdirSync(join(root, 'assets/audio/vo'), { recursive: true });
  writeFileSync(join(root, 'assets/audio/vo/line.wav'), 'wav');
  const asked = [], sent = [];
  refuse = (call) => {
    if (call.path === '/v1/media/models') return [200, { models: { video: [{ id: 'volcengine/doubao-seedance-2-0-fast-260128', name: 'Seedance 2.0 Fast', spec: { voice: 3 } }] } }];
    sent.push(call.path);
    return [500, {}];
  };
  try {
    process.env.OPENFILM_API_URL = base;
    await openfilm.refresh({ force: true });
    await changeSettings((s) => { s.keys.openfilm = 'ofk_test0123456789'; });
    await assert.rejects(runGet(root, 'video', { out: 'host', prompt: 'p', audio: 'assets/audio/vo/line.wav' }, { via: 'openfilm', ask: async (spend) => { asked.push(spend); return 'allow'; } }),
      /--audio: Seedance 2\.0 Fast cannot make lips follow a recording word for word\. No model of OpenFilm's service does: .*own fal key \(--via fal --model omnihuman-v2 or kling-avatar-v2\).*Nothing was made or charged/);
    assert.deepEqual([asked, sent], [[], []]);
  } finally {
    refuse = null;
    if (original === undefined) delete process.env.OPENFILM_API_URL;
    else process.env.OPENFILM_API_URL = original;
    await openfilm.refresh({ force: true }).catch(() => {});
    await changeSettings((s) => { delete s.keys.openfilm; });
  }
});

test('a service chosen with the person\'s own key that makes the kind no more: the run stops, and no credits are used', async () => {
  const { default: openfilm } = await import('../../../packages/openfilm/studio/server/providers/openfilm.mjs');
  const original = process.env.OPENFILM_API_URL;
  const root = project();
  mkdirSync(join(root, 'assets'), { recursive: true });
  execFileSync('ffmpeg', ['-v', 'error', '-f', 'lavfi', '-i', 'sine=frequency=440:duration=1', join(root, 'assets/talk.wav')]);
  const sent = [];
  refuse = (call) => {
    if (call.path === '/v1/media/models') return [200, { models: { asr: [{ id: 'elevenlabs/scribe_v2', name: 'Scribe v2' }] } }];
    sent.push(call.path);
    return call.path === '/v1/media/uploads' ? [404, {}] : [500, {}];
  };
  try {
    process.env.OPENFILM_API_URL = base;
    await openfilm.refresh({ force: true });
    /* as 0.5.8 kept it: OpenAI picked for transcripts in Settings, with a key; OpenFilm signed in to as well */
    await changeSettings((s) => { s.keys = { openai: 'sk-test0123456789', openfilm: 'ofk_test0123456789' }; s.use.asr = 'openai'; s.pin = ['asr']; });
    const error = await runGet(root, 'asr', { src: 'assets/talk.wav' }).then(() => null, (e) => e);
    assert.deepEqual(sent, [], 'nothing was sent to OpenFilm');
    assert.match(String(error?.message), /The person chose OpenAI for transcripts, and it does not make that now\. Nothing is sent.* choose another model/);
    /* what an agent reads first says it as well */
    const { note } = await catalog();
    assert.match(String(note), /The person chose OpenAI for transcripts/);
    assert.doesNotMatch(String(note), /Not connected here:[^.]*\basr\b/);
  } finally {
    refuse = null;
    if (original === undefined) delete process.env.OPENFILM_API_URL;
    else process.env.OPENFILM_API_URL = original;
    await openfilm.refresh({ force: true }).catch(() => {});
    await changeSettings((s) => { delete s.keys.openfilm; delete s.keys.openai; delete s.use.asr; s.pin = []; });
  }
});

test('OpenFilm video uploads real first and last frames unchanged and saves a result with special characters', async () => {
  const { default: openfilm } = await import('../../../packages/openfilm/studio/server/providers/openfilm.mjs');
  const original = process.env.OPENFILM_API_URL;
  const root = join(project(), '工程 🎬 #1 & 100%');
  mkdirSync(join(root, 'assets'), { recursive: true });
  writeFileSync(join(root, 'film.html'), filmHtml({ stage: { w: 1920, h: 1080 }, tracks: [] }));
  const first = "assets/首帧 Cafe\u0301 #1 + 100% & Bob's [`$].PNG";
  const last = 'assets/尾帧 日本語 한글 👩🏽‍🎨.png';
  const files = { [first]: Buffer.from('first picture'), [last]: Buffer.from('last picture') };
  for (const [path, bytes] of Object.entries(files)) writeFileSync(join(root, path), bytes);
  const out = "春日 🎬 #1 + 100% & Bob's [$]";
  const src = `assets/video/${out}.mp4`;
  const model = 'openrouter/bytedance/seedance-2.6';
  refuse = (call) => {
    if (call.path === '/v1/media/models') return [200, { models: { video: [{ id: model, name: 'Seedance 2.6' }] } }];
    /* a service from before uploads: the frames go with the run, as they are */
    if (call.path === '/v1/media/uploads') return [404, {}];
    assert.equal(call.path, '/v1/media/run');
    const body = JSON.parse(call.body.toString('utf8'));
    assert.equal(body.args['first-frame'], first);
    assert.equal(body.args['last-frame'], last);
    assert.deepEqual(body.inputs, Object.entries(files).map(([path, bytes]) => ({ path, base64: bytes.toString('base64') })));
    return [200, { files: [{ path: src, base64: b64('generated mp4') }], index: [{ src, kind: 'video', dur: 5 }], receipt: { src, dur: 5 } }];
  };
  try {
    process.env.OPENFILM_API_URL = base;
    await openfilm.refresh({ force: true });
    await changeSettings((s) => { s.keys.openfilm = 'ofk_test0123456789'; });
    const receipt = JSON.parse(await runGet(root, 'video', { out, prompt: '两人在长椅上相视而笑', 'first-frame': first, 'last-frame': last }, { via: 'openfilm', model, yes: true }));
    assert.equal(receipt.src, src);
    assert.equal(readFileSync(join(root, src), 'utf8'), 'generated mp4');
    assert.equal(calls.filter((call) => call.path === '/v1/media/run').length, 1);
  } finally {
    if (original === undefined) delete process.env.OPENFILM_API_URL;
    else process.env.OPENFILM_API_URL = original;
  }
});

test('a job on the person\'s own key cut off mid-run is waited for when the same run starts again; one over is let go', async (t) => {
  const root = project();
  const fal = listProviders().find((p) => p.id === 'fal');
  const resumed = [];
  let step = 0;
  t.mock.method(fal, 'run', async (_verb, _args, ctx) => {
    resumed.push(ctx.resume?.request_id ?? null);
    step++;
    if (step === 1) { await ctx.checkpoint({ request_id: 'job-1' }); throw Object.assign(new Error('fal.ai could not be reached (socket hang up).'), { unreached: true }); }
    if (step === 3) throw Object.assign(new Error('fal.ai answered 422: the prompt was refused'), { status: 422, answered: true });
    return { files: [{ path: 'assets/image/key.png', bytes: Buffer.from('png') }], index: [], receipt: { images: [{ src: 'assets/image/key.png' }] } };
  });
  const args = { out: 'key', prompt: 'a brass key' };
  await assert.rejects(runGet(root, 'image', args), /could not be reached/);
  await runGet(root, 'image', args);
  assert.deepEqual(resumed, [null, 'job-1'], 'the job taken before, waited for: not submitted and paid again');
  /* done: the next run of the same is a new one; a refused one is over too */
  await assert.rejects(runGet(root, 'image', { ...args, out: 'key2' }), /refused/);
  await runGet(root, 'image', { ...args, out: 'key2' });
  assert.deepEqual(resumed, [null, 'job-1', null, null]);
});

test('a job taken and paid for is kept while only its answer, its file or the save went wrong, and let go once the service says it is over', async (t) => {
  const root = project();
  const fal = listProviders().find((p) => p.id === 'fal');
  const png = { files: [{ path: 'assets/image/paid.png', bytes: Buffer.from('png') }], index: [], receipt: { images: [{ src: 'assets/image/paid.png' }] } };
  let submitted = 0;
  /** @type {(() => object) | null} */
  let trouble = null;
  t.mock.method(fal, 'run', async (_verb, _args, ctx) => {
    if (!ctx.resume) { submitted++; await ctx.checkpoint({ request_id: `job-${submitted}` }); }
    if (trouble) return trouble();
    return png;
  });
  const args = { out: 'paid', prompt: 'a paid key' };
  const said = (status, more) => () => { throw Object.assign(new Error(`fal.ai answered ${status}`), { status, answered: true, ...more }); };
  /* nothing here says the job is over: the same command collects it */
  const target = join(root, 'assets/image/paid.png');
  for (const [name, wrong] of Object.entries({
    'a gateway\'s 502': said(502), 'a 503': said(503), 'a 504': said(504), 'asked too often': said(429), 'the key refused for now': said(401), 'an account locked until it is topped up': said(403, { code: 'balance' }),
    'its file cut off': () => { throw new TypeError('terminated'); },
    /* a folder is where the file goes, as a full disk or a held file refuses it */
    'its file not saved': () => { rmSync(target, { force: true }); mkdirSync(target, { recursive: true }); return png; },
  })) {
    submitted = 0; trouble = wrong;
    const error = await runGet(root, 'image', args).then(() => null, (e) => e);
    assert.ok(error, name);
    assert.equal((await pendingRuns(root)).length, 1, `${name}: kept`);
    assert.match(error.message, /same command again before .*24 hours from the original request.*same service and key/, `${name}: how to have it without paying again`);
    assert.doesNotMatch(error.message, /or use another key|or switch to another service/, `${name}: another key or service pays again`);
    trouble = null; rmSync(target, { recursive: true, force: true });
    await runGet(root, 'image', args);
    assert.equal(submitted, 1, `${name}: collected, not submitted and paid again`);
    assert.deepEqual(await pendingRuns(root), [], name);
  }
  /* the service says it is over, at once or when it is collected later: nothing is left pending to collect in vain */
  for (const [name, over] of Object.entries({
    'it failed': () => { throw Object.assign(new Error('fal.ai could not make it: FAILED'), { rejected: true }); },
    'its prompt was refused': said(422), 'it is not there any more': said(404), 'its file is gone': said(410), 'not this key\'s': said(403),
  })) {
    submitted = 0; trouble = over;
    await assert.rejects(runGet(root, 'image', args));
    assert.deepEqual(await pendingRuns(root), [], `${name}: let go`);
    trouble = said(502);
    await assert.rejects(runGet(root, 'image', args));
    trouble = over;
    assert.equal((await recoverRuns(root)).failed.length, 1, name);
    assert.deepEqual(await pendingRuns(root), [], `${name}: let go when collected`);
    assert.equal(submitted, 2, name);
  }
  /* a job that could not be written down cannot be collected: nothing says that it can */
  const runs = join(root, '.openfilm', 'media-runs');
  t.mock.method(fal, 'run', async (_verb, _args, ctx) => {
    const file = join(runs, readdirSync(runs).find((name) => name.endsWith('.request.json')));
    rmSync(file); mkdirSync(file);
    await ctx.checkpoint({ request_id: 'job-lost' });
    return png;
  });
  const lost = await runGet(root, 'image', args).then(() => null, (e) => e);
  assert.match(lost?.message ?? '', /EPERM|EISDIR|EEXIST|ENOTEMPTY|EACCES|EBUSY/);
  assert.doesNotMatch(lost.message, /without paying again/);
});

test('an expired result address does not retire a paid job or blame the service key', async t => {
  const root = project();
  const fal = listProviders().find(p => p.id === 'fal');
  const args = { out: 'delivered', prompt: 'collect the original job' };
  let submitted = 0;
  const downloads = [];
  t.mock.method(fal, 'run', async (_verb, _args, ctx) => {
    if (!ctx.resume) await ctx.checkpoint({ request_id: ++submitted });
    else assert.equal(ctx.resume.request_id, 1);
    const path = 'assets/image/delivered.png';
    const door = { ...ctx.door, fetch: async url => {
      downloads.push(url);
      return downloads.length === 1 ? new Response('Expired', { status: 403 }) : new Response('image data');
    } };
    const address = 'https://storage.example.invalid/' + (ctx.resume ? 'renewed' : 'expired');
    const { bytes } = await download('fal.ai', address, { ...ctx, door }, {}, takenJob);
    return { files: [{ path, bytes }], index: [], receipt: { images: [{ src: path }] } };
  });
  await assert.rejects(runGet(root, 'image', args), /result file .*403.*before/);
  assert.equal((await pendingRuns(root)).length, 1);
  assert.deepEqual((await recoverRuns(root)).recovered, ['delivered']);
  assert.equal(submitted, 1);
  assert.deepEqual(downloads.map(url => new URL(url).pathname), ['/expired', '/renewed']);
  assert.equal(readFileSync(join(root, 'assets/image/delivered.png'), 'utf8'), 'image data');
  assert.deepEqual(await pendingRuns(root), []);
});

test('an expired paid picture requires an explicit new take; one kept under another key is not said to be unpaid', async (t) => {
  const root = project();
  const fal = listProviders().find((p) => p.id === 'fal');
  let submitted = 0, away = true;
  /** @type {any[]} */
  const seen = [];
  t.mock.method(fal, 'run', async (_verb, _args, ctx) => {
    seen.push(ctx.patience ?? null);
    if (!ctx.resume) { submitted++; await ctx.checkpoint({ request_id: `job-${submitted}` }); }
    if (away) throw Object.assign(new Error('fal.ai answered 502'), { status: 502 });
    return { files: [{ path: 'assets/image/later.png', bytes: Buffer.from('png') }], index: [], receipt: { images: [{ src: 'assets/image/later.png' }] } };
  });
  const args = { out: 'later', prompt: 'a day later' };
  await assert.rejects(runGet(root, 'image', args), /24 hours from the original request/);
  const runs = join(root, '.openfilm', 'media-runs');
  const file = join(runs, readdirSync(runs).find((name) => name.endsWith('.request.json')));
  const row = JSON.parse(readFileSync(file, 'utf8'));
  const hour = 60 * 60_000;
  writeFileSync(file, JSON.stringify({ ...row, created: row.created - 23 * hour }));
  await assert.rejects(runGet(root, 'image', args), e => e.message.includes(new Date(row.created + hour).toISOString()));
  assert.equal(submitted, 1, 'collecting close to expiry does not reset the deadline');
  writeFileSync(file, JSON.stringify({ ...row, created: row.created - 25 * hour }));
  assert.deepEqual(await pendingRuns(root), []);
  await assert.rejects(runGet(root, 'image', args), /expired.*--fresh/);
  assert.equal(submitted, 1, 'an expired record cannot silently charge again');
  assert.equal(JSON.parse(readFileSync(file, 'utf8')).key, row.key);
  await assert.rejects(runGet(root, 'image', { ...args, fresh: true }), /24 hours from the original request/);
  assert.equal(submitted, 2, 'only an explicit fresh take submits another job');
  assert.equal((await pendingRuns(root)).length, 1, 'the new one is kept');
  const before = (await readSettings()).keys.fal;
  try {
    await changeSettings((s) => { s.keys.fal = 'another-key'; });
    const { failed } = await recoverRuns(root);
    assert.match(failed[0]?.why ?? '', /no job of this run to collect with the key in use/);
  } finally { await changeSettings((s) => { s.keys.fal = before; }); }
  assert.equal((await pendingRuns(root)).length, 1, 'still there for its own key');
  away = false;
  assert.deepEqual((await recoverRuns(root)).recovered, ['later']);
  assert.equal(submitted, 2, 'collected, not made again');
  assert.ok(seen.at(-1) > 0 && seen[0] === null, 'someone waits while runs are collected: a service away is not asked for minutes');
});

test('Google\'s video, run in the background, is kept with its run and waited for when it starts again; its pictures are not kept', async (t) => {
  const root = project();
  const google = listProviders().find((p) => p.id === 'google');
  const asked = [];
  let videos = 0;
  t.mock.method(google, 'run', async (verb, _args, ctx) => {
    asked.push([verb, ctx.resume?.id ?? null, typeof ctx.checkpoint]);
    if (verb === 'image') return { files: [{ path: 'assets/image/key.png', bytes: Buffer.from('png') }], index: [], receipt: { images: [{ src: 'assets/image/key.png' }] } };
    if (++videos === 1) { await ctx.checkpoint({ id: 'v1_kept' }); throw Object.assign(new Error('Google could not be reached (socket hang up).'), { unreached: true }); }
    return { files: [{ path: 'assets/video/dusk.mp4', bytes: Buffer.from('mp4') }], index: [{ src: 'assets/video/dusk.mp4', kind: 'video', dur: 8 }], receipt: { src: 'assets/video/dusk.mp4', dur: 8 } };
  });
  const args = { out: 'dusk', prompt: 'Dusk over the harbour', duration: '8' };
  await assert.rejects(runGet(root, 'video', args, { via: 'google', yes: true }), /could not be reached/);
  assert.deepEqual((await pendingRuns(root)).map(({ verb, via }) => ({ verb, via })), [{ verb: 'video', via: 'google' }]);
  await runGet(root, 'video', args, { via: 'google', yes: true });
  await runGet(root, 'image', { out: 'key', prompt: 'a brass key' }, { via: 'google' });
  assert.deepEqual(asked, [['video', null, 'function'], ['video', 'v1_kept', 'function'], ['image', null, 'undefined']],
    'the interaction taken before is asked after, not started and paid again; a picture is made at once and kept by no one');
  assert.deepEqual(await pendingRuns(root), []);
});

test('paid runs left pending are listed and collected from the project; one never taken is not started from there', async (t) => {
  const root = project();
  const fal = listProviders().find((p) => p.id === 'fal');
  let calls = 0, taken = true;
  t.mock.method(fal, 'run', async (_verb, _args, ctx) => {
    calls++;
    if (!ctx.resume) {
      if (taken) await ctx.checkpoint({ request_id: 'job-9' });
      throw Object.assign(new Error('fal.ai could not be reached (socket hang up).'), { unreached: true });
    }
    return { files: [{ path: 'assets/image/lost.png', bytes: Buffer.from('png') }], index: [], receipt: { images: [{ src: 'assets/image/lost.png' }] } };
  });
  await assert.rejects(runGet(root, 'image', { out: 'lost', prompt: 'a lost key' }), /could not be reached/);
  assert.deepEqual((await pendingRuns(root)).map(({ verb, out, via }) => ({ verb, out, via })), [{ verb: 'image', out: 'lost', via: 'fal' }]);
  const got = await recoverRuns(root); assert.deepEqual(got, { recovered: ['lost'], failed: [] }, JSON.stringify(got.failed));
  assert.ok(existsSync(join(root, 'assets/image/lost.png')));
  assert.deepEqual(await pendingRuns(root), []);
  /* asked, but never taken by the provider: nothing to collect, and not made (and paid) from here */
  taken = false;
  await assert.rejects(runGet(root, 'image', { out: 'never', prompt: 'never sent' }), /could not be reached/);
  const before = calls;
  const { recovered, failed } = await recoverRuns(root);
  assert.deepEqual(recovered, []);
  assert.match(failed[0]?.why ?? '', /no job of this run to collect/);
  assert.equal(calls, before, 'the provider was not asked to make it');
  assert.deepEqual(await pendingRuns(root), []);
});

test('web-search: `objective` is offered, and sent, only while a service that takes it serves the search', async () => {
  const searches = () => calls.filter((c) => c.path === '/res/v1/web/search' || c.path === '/v1/search');
  const options = async (via) => {
    await changeSettings((s) => { s.use['web-search'] = via; });
    return (await catalog('web-search')).verbs.find((v) => v.verb === 'web-search').options;
  };
  /* Brave does not take it: the options the agent sees are exactly the verb's own, less the opt-in one */
  const { objective: _, ...usual } = VERBS['web-search'].options;
  assert.deepEqual(await options('brave'), usual);
  assert.equal((await catalog()).verbs.some((v) => v.verb === 'web-search'), false, 'web search is listed only for an agent without its own');
  assert.deepEqual((await catalog(undefined, { web: true })).verbs.find((v) => v.verb === 'web-search').options, usual);
  /* what Brave is sent is the same with and without one given */
  const root = project();
  const usageListsObjective = (via, expected) => assert.rejects(
    runGet(root, 'web-search', { querry: 'blender' }, { via }),
    (e) => e.code === 2 && e.message.includes('--query') && e.message.includes('--objective') === expected,
  );
  await usageListsObjective(undefined, false);
  await usageListsObjective('keenable', true);
  await runGet(root, 'web-search', { query: 'blender' });
  await runGet(root, 'web-search', { query: 'blender', objective: 'Find the Blender site.' });
  const [plain, given] = searches();
  assert.equal(searches().length, 2);
  assert.equal(plain.path, '/res/v1/web/search');
  assert.deepEqual(given, plain);
  /* Keenable takes it: offered, and sent with the query only when given */
  calls.length = 0;
  assert.deepEqual(Object.keys(await options('keenable')), ['query', 'objective']);
  assert.equal((await options('keenable')).objective.optIn, undefined);
  await usageListsObjective(undefined, true);
  await usageListsObjective('brave', false);
  await runGet(root, 'web-search', { query: 'blender' });
  await runGet(root, 'web-search', { query: 'blender', objective: 'Find the Blender site.' });
  assert.deepEqual(searches().map((c) => JSON.parse(c.body.toString())), [
    { query: 'blender', max_results: 8 },
    { query: 'blender', max_results: 8, objective: 'Find the Blender site.' },
  ]);
  /* a blank one is refused where it is typed, as every option is */
  await assert.rejects(runGet(root, 'web-search', { query: 'blender', objective: '  ' }), (e) => e.code === 2 && /--objective needs a value/.test(e.message));
});
