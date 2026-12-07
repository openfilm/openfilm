// @ts-check
/** Alibaba Cloud Model Studio's Qwen Audio generation and transcription. */
import { execFile } from 'node:child_process';
import { mkdtemp, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { promisify } from 'node:util';
import { billedBy, call, failure, mediaSeconds, modelOf, needed, noBalance, service, serviceUrl } from 'openfilm/service';
import { fileTranscription } from './dashscope-filetrans.mjs';
import { QWEN_AUDIO_MAX_SECONDS, QWEN_AUDIO_MIN_MUSIC_SECONDS, QWEN_AUDIO_MODEL, QWEN_AUDIO_PATH, qwenAudioGeneration } from './dashscope-audio.mjs';

/** @typedef {import('openfilm/service').Provider} Provider */
/** @typedef {{ token: string, start: number, end: number }} Word */
/** @typedef {{ start: number, end: number, from: number, to: number }} Window */
/** @typedef {{ text: string, begin_time: number, end_time: number, punctuation?: string, fixed?: boolean }} QwenWord */
/** @typedef {{ sentence_id: number, sentence_end: boolean, words?: QwenWord[] }} Sentence */
/** @typedef {{ code?: string, message?: string, output?: { text?: string, sentence?: Sentence, sentences?: Sentence[] } }} Event */
/** @typedef {import('openfilm/service').RunContext} RunContext */

const NAME = 'Alibaba';
/** @type {NonNullable<Provider['models']>} */
const MODELS = { asr: [
  { id: 'qwen-audio-3.1-asr-flash', name: 'Qwen Audio 3.1 ASR Flash' },
  { id: 'qwen-audio-3.0-asr-flash', name: 'Qwen Audio 3.0 ASR Flash' },
  { id: 'qwen-audio-3.1-asr-flash-filetrans', name: 'Qwen Audio 3.1 ASR Flash Filetrans' },
  { id: 'qwen-audio-3.0-asr-flash-filetrans', name: 'Qwen Audio 3.0 ASR Flash Filetrans' },
  { id: 'qwen3-asr-flash-filetrans', name: 'Qwen3 ASR Flash Filetrans' },
], music: [{ ...QWEN_AUDIO_MODEL, spec: { seconds: [QWEN_AUDIO_MIN_MUSIC_SECONDS, QWEN_AUDIO_MAX_SECONDS] } }], sfx: [QWEN_AUDIO_MODEL] };
const API_LIMIT_SECONDS = 300;
const CORE_SECONDS = 285;
const OVERLAP_SECONDS = 2;
const ffmpeg = promisify(execFile);
/* DashScope's code for an account with an overdue bill: nothing runs until it is paid */
const ARREARS = /^Arrearage$/i;

/**
 * A request to DashScope's own API, through `call` (its reason in the error, the key blanked out of it, asked again
 * while it can't be reached): a refusal for an overdue bill is the account's balance, said as every provider says it.
 * @param {URL} url @param {RequestInit} init @param {RunContext} ctx
 */
export async function ask(url, init, ctx) {
  const response = await call(NAME, url.href, { ...init, redirect: 'error' }, ctx, { keep: [400, 403] });
  if (response.ok) return response;
  const body = await response.clone().json().catch(() => null);
  if (ARREARS.test(String(body?.code ?? ''))) { await response.body?.cancel(); throw noBalance(NAME); }
  throw Object.assign(await failure(NAME, response, ctx), { status: response.status, answered: true });
}

/** What an answer's `code` says, as an error: an overdue bill is the account's balance. @param {Event} event */
export function eventError(event) {
  if (ARREARS.test(String(event.code))) return noBalance(NAME);
  return Object.assign(new Error(`${NAME} could not transcribe it: ${event.message || event.code}`), { rejected: true });
}

/**
 * Where a key answers. Workspace keys can be paired with their native API host as `<host>:<key>`, like Azure's region
 * and key: the door reads it by the key's shape and gives the host as `account.host`; the key itself is held to its
 * pattern by the door (`key.valid`).
 */
function credentials(/** @type {Readonly<Record<string, string>>} */ account) {
  const base = !account.host ? serviceUrl('DASHSCOPE', 'https://dashscope.aliyuncs.com/api/v1')
    : `https://${account.host}/api/v1`;
  const url = new URL(base);
  const publicHost = /^dashscope(?:-intl|-us)?\.aliyuncs\.com$/.test(url.hostname);
  const workspace = /^[a-z0-9-]+\.(?:cn|ap|us)-[a-z0-9-]+\.maas\.aliyuncs\.com$/.test(url.hostname);
  if (url.protocol !== 'https:' || (!publicHost && !workspace) || url.port || url.username || url.password
      || url.search || url.hash || url.pathname.replace(/\/+$/, '') !== '/api/v1') {
    throw new Error('Use a DashScope HTTPS API host or its native /api/v1 address.');
  }
  return { url: new URL('/api/v1/services/aigc/multimodal-generation/generation', url) };
}

/** The nonoverlapping cores own the words; overlapping audio gives the recognizer context across each cut. */
export function speechWindows(/** @type {number} */ duration) {
  if (duration <= API_LIMIT_SECONDS) return [{ start: 0, end: duration, from: 0, to: duration }];
  return Array.from({ length: Math.ceil(duration / CORE_SECONDS) }, (_, i) => {
    const start = i * CORE_SECONDS;
    const end = Math.min(duration, start + CORE_SECONDS);
    return { start, end, from: Math.max(0, start - OVERLAP_SECONDS), to: Math.min(duration, end + OVERLAP_SECONDS) };
  });
}

/** Parse both DashScope's native SSE response and its JSON form. The latter is used by some deployments. */
async function eventsOf(/** @type {Response} */ response) {
  try {
    if (!response.headers.get('content-type')?.includes('text/event-stream')) return /** @type {Event[]} */ ([await response.json()]);
    const data = (await response.text()).split(/\r?\n\r?\n/).map(event => event.split(/\r?\n/)
      .filter(line => line.startsWith('data:')).map(line => line.slice(5).trimStart()).join('\n'));
    return /** @type {Event[]} */ (data.filter(line => line && line !== '[DONE]').map(line => JSON.parse(line)));
  } catch {
    throw new Error(`${NAME} returned a transcription it could not be read from.`);
  }
}

/** A sentence can arrive repeatedly. Keep its final word timings and ignore interim revisions. */
async function transcribe(/** @type {Uint8Array} */ audio, /** @type {string} */ model, /** @type {ReturnType<typeof credentials>} */ auth,
  /** @type {RunContext} */ ctx, /** @type {Window} */ span) {
  const response = await ask(auth.url, {
    method: 'POST',
    headers: { Authorization: 'Bearer {key}', 'Content-Type': 'application/json', 'X-DashScope-SSE': 'enable' },
    body: JSON.stringify({
      model,
      input: { messages: [{ role: 'user', content: [{ type: 'input_audio',
        input_audio: { data: 'data:audio/mpeg;base64,' + Buffer.from(audio).toString('base64') } }] }] },
      parameters: { format: 'mp3', sample_rate: '16000' },
    }),
  }, { ...ctx, signal: AbortSignal.any([ctx.signal, AbortSignal.timeout(120_000)]) });

  const events = await eventsOf(response);
  const sentences = /** @type {Map<number, Sentence>} */ (new Map());
  let text = '';
  for (const event of events) {
    if (event.code) throw eventError(event);
    const out = event.output;
    if (!out) continue;
    if (typeof out.text === 'string') text = out.text;
    for (const sentence of out.sentences ?? (out.sentence ? [out.sentence] : [])) {
      if (sentence.sentence_end) sentences.set(sentence.sentence_id, sentence);
    }
  }
  const raw = [...sentences.values()].flatMap(sentence => sentence.words ?? []).filter(word =>
    word.fixed !== false && typeof word.text === 'string' && word.text.trim()
    && Number.isFinite(word.begin_time) && Number.isFinite(word.end_time) && word.end_time > word.begin_time);
  if (text.trim() && !raw.length) throw new Error(`${NAME} returned speech without final word timestamps.`);
  const words = raw.map(word => ({
    token: word.text.trim() + (word.punctuation ?? ''),
    start: Math.max(span.from, span.from + word.begin_time / 1000),
    end: Math.min(span.to, span.from + word.end_time / 1000),
  })).filter(word => {
    const middle = (word.start + word.end) / 2;
    return word.end > word.start && middle >= span.start && middle < span.end;
  });
  return { words, text };
}

/** Punctuation and adjacent CJK tokens join without an intervening space. */
function joinWords(/** @type {Word[]} */ words) {
  return words.map(word => word.token).join(' ')
    .replace(/([\p{Script=Han}\p{Script=Hiragana}\p{Script=Katakana}\p{Script=Hangul}，。！？、：；]) (?=[\p{Script=Han}\p{Script=Hiragana}\p{Script=Katakana}\p{Script=Hangul}])/gu, '$1')
    .replace(/ (?=[.!?,;:，。！？、：；])/g, '');
}

/** @param {string} src @param {string} model @param {number|null} dur @param {string} text @param {Word[]} words */
function transcript(src, model, dur, text, words) {
  return {
    files: [],
    index: [{ src, dur, text, words, transcribed: true }],
    receipt: { provider: 'dashscope', model, src, dur, text, words: words.length },
    cost: billedBy(NAME),
  };
}

/** @type {Provider} */
const definition = {
  id: 'dashscope',
  name: NAME,
  env: 'DASHSCOPE_API_KEY',
  key: { hosts: ['dashscope.aliyuncs.com', 'dashscope-intl.aliyuncs.com', 'dashscope-us.aliyuncs.com', '*.maas.aliyuncs.com'], urls: ['OPENFILM_DASHSCOPE_URL'],
    shape: '^(?<host>[^:]*):(?<key>.*)$', valid: '^[a-z0-9._-]{8,}$', flags: 'i', strict: true, invalid: 'Enter a valid DashScope API key.' },
  keysUrl: 'https://help.aliyun.com/en/model-studio/get-api-key',
  billingUrl: 'https://bailian.console.aliyun.com/',
  pricingUrl: 'https://help.aliyun.com/en/model-studio/model-pricing',
  verbs: ['asr', 'music', 'sfx'],
  models: MODELS,
  speechFormat: 'mp3',
  checkAccount(account) { credentials(account); },
  async run(verb, args, ctx) {
    if (verb !== 'asr' && verb !== 'music' && verb !== 'sfx') throw new Error(`${NAME} does not do ${verb}.`);
    const auth = credentials(ctx.door.account);
    if (verb === 'music' || verb === 'sfx') {
      modelOf(MODELS, verb, ctx);
      const url = new URL(QWEN_AUDIO_PATH, auth.url);
      return qwenAudioGeneration(verb, args, ctx, { provider: 'dashscope', name: NAME, submit: (init) => ask(url, init, ctx) });
    }
    const src = needed(args, 'src');
    const model = modelOf(MODELS, 'asr', ctx);
    if (model.endsWith('-filetrans')) {
      const { dur, text, words } = await fileTranscription(auth, model, src, ctx);
      return transcript(src, model, dur, text, words);
    }
    const audio = await ctx.read(src);
    const dir = await mkdtemp(join(tmpdir(), 'openfilm-dashscope-'));
    try {
      const input = join(dir, 'speech.mp3');
      await writeFile(input, audio, { mode: 0o600 });
      const encoded = await mediaSeconds(dir, 'speech.mp3');
      if (encoded === null) throw new Error(`Could not measure the prepared speech for ${NAME}.`);
      const source = ctx.root ? await mediaSeconds(ctx.root, src) : null;
      const dur = Math.min(encoded, source ?? encoded);
      const windows = speechWindows(encoded).filter(span => span.start < dur)
        .map(span => ({ ...span, end: Math.min(span.end, dur), to: Math.min(span.to, dur) }));
      const words = /** @type {Word[]} */ ([]);
      let text = '';
      for (const [i, span] of windows.entries()) {
        if (windows.length > 1) ctx.say(`Transcribing with ${NAME} (${i + 1}/${windows.length}).`);
        const part = encoded <= API_LIMIT_SECONDS ? audio : (await ffmpeg('ffmpeg', ['-nostdin', '-v', 'error',
          '-ss', span.from.toFixed(3), '-i', input, '-t', (span.to - span.from).toFixed(3), '-vn',
          '-ac', '1', '-ar', '16000', '-c:a', 'libmp3lame', '-b:a', '32k', '-f', 'mp3', 'pipe:1'],
        { signal: ctx.signal, windowsHide: true, encoding: 'buffer', maxBuffer: 4 << 20 })).stdout;
        const result = await transcribe(part, model, auth, ctx, span);
        text = result.text;
        words.push(...result.words);
      }
      words.sort((a, b) => a.start - b.start);
      if (windows.length > 1 || !text) text = joinWords(words);
      return transcript(src, model, dur, text, words);
    } finally {
      await rm(dir, { recursive: true, force: true });
    }
  },
};

export default service(definition);
