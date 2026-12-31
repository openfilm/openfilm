// @ts-check
/**
 * What the own-key providers share: calling a service and saying plainly what went wrong, the flags as values, where
 * results land, word timings, WAV and picture sizes, and subtitle translation's prompt and answer.
 */
import { execFile } from 'node:child_process';
import { createHash } from 'node:crypto';
import { createWriteStream, readFileSync } from 'node:fs';
import { copyFile, mkdtemp, rename, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { basename, extname, join } from 'node:path';
import { Readable } from 'node:stream';
import { pipeline } from 'node:stream/promises';

/** @typedef {import('./contract.mjs').RunContext} RunContext */

/** `text` without the runs of `char` at its end, in one pass (`/x+$/` scans each run again). */
const withoutTrailing = (/** @type {string} */ text, /** @type {string} */ char) => { let b = text.length; while (b > 0 && text[b - 1] === char) b -= 1; return text.slice(0, b); };
/** A model's answer without the code fence it may come in (```json … ```), read in from both ends. */
const unfenced = (/** @type {string} */ answer) => {
  let s = answer.trim();
  if (s.startsWith('```')) { s = s.slice(3); if (s.slice(0, 4).toLowerCase() === 'json') s = s.slice(4); }
  s = s.trim();
  if (s.endsWith('```')) s = s.slice(0, -3);
  return s.trim();
};

/** A service's address: the public one, or `OPENFILM_<NAME>_URL` (a test server, a proxy). */
export const serviceUrl = (/** @type {string} */ name, /** @type {string} */ fallback) =>
  withoutTrailing(process.env[`OPENFILM_${name}_URL`]?.trim() || fallback, '/');

/** This OpenFilm's version, read when it is first asked for. @type {string | undefined} */
let version;
/** How OpenFilm names itself to a place open to everyone that asks it of each program: its name, its version, and where its makers are reached. */
export const programHeaders = () => {
  version ??= /** @type {string} */ (JSON.parse(readFileSync(new URL('../../../package.json', import.meta.url), 'utf8')).version);
  return { 'user-agent': `OpenFilm/${version} (https://openfilm.dev; https://github.com/openfilm/openfilm)` };
};

/** A service between two of its own processes (a release restarting it), or a gateway before it that lost it a moment. */
const PASSING = new Set([502, 503, 504, 520, 521, 522, 523, 524]);
/** How long to wait before saying a request again, then how long at most (tests make it short). */
export const steadily = { first: 1000, most: 10_000 };
/**
 * How (`call`, `download`) a job a service has taken is asked after and what it made is fetched: it may be paid for
 * already, so a service away for a moment, or one that wants to be asked less often, is asked again for up to
 * `patience` (tests make it short).
 */
export const takenJob = { patience: 3 * 60_000, paidJob: true };

/**
 * What sends a run's requests: its door (door.mjs), which puts the key where the request writes `{key}`; without one
 * (a request that needs no key), `fetch` itself, which refuses a request that names a key it has nobody to fill in.
 * @param {{ door?: import('./door.mjs').Door }} ctx
 */
const sender = (ctx) => ctx.door?.fetch ?? ((/** @type {string | URL} */ url, /** @type {RequestInit} */ init = {}) => {
  const named = /\{key\}|%7Bkey%7D/i.test(String(url)) || [...new Headers(init.headers ?? {}).values()].some((v) => v.includes('{key}'));
  if (named) throw new Error('This request names a key ({key}) but was not sent through a door to fill it in.');
  return globalThis.fetch(url, init);
});

/**
 * `fetch` that answers only when the service said yes. Otherwise it throws a sentence naming the service and its
 * reason, with the key blanked out wherever the service echoed it. The request goes through the run's door
 * (`ctx.door`), which puts the key where it writes `{key}`. `patience`: said again (the same request) while the
 * service cannot be reached or is passing between processes, for up to that long (`ctx.patience`: no longer than this,
 * when someone sits before the page and waits); `keep`: answers handed back as they are, for the caller to read (an
 * asynchronous run's 404 or 409); `paidJob` waits out rate limits for a job already taken.
 * `resultFile` identifies a file request, whose refusal says nothing about the job itself.
 * @param {string} service @param {string} url @param {RequestInit} init @param {RunContext} ctx
 * @param {{ patience?: number, keep?: number[], stopOnCommandFailure?: boolean, retryThrottle?: boolean, paidJob?: boolean, resultFile?: boolean }} [how]
 */
export async function call(service, url, init, ctx, how = {}) {
  const until = Date.now() + Math.min(how.patience ?? 0, /** @type {{ patience?: number }} */ (ctx).patience ?? Infinity);
  const send = sender(ctx);
  let res;
  let retriedThrottle = false;
  let connects = 0;
  for (let wait = steadily.first; ; wait = Math.min(steadily.most, wait * 2)) {
    try {
      /* a short call can be given its own limit (`networkTimeoutMs`), so a silent connection is retried instead of awaited */
      res = await send(url, { ...init, signal: ctx.networkTimeoutMs ? AbortSignal.any([ctx.signal, AbortSignal.timeout(ctx.networkTimeoutMs)]) : ctx.signal });
      if (how.retryThrottle && res.status === 429 && !retriedThrottle) {
        const delay = await throttleDelay(res);
        if (delay !== null) {
          retriedThrottle = true;
          try { await sleep(delay, ctx.signal); } catch { break; }
          await res.body?.cancel();
          continue;
        }
      }
      const busy = Boolean(how.paidJob) && res.status === 429 && !outOfBalance(429, await res.clone().text().catch(() => ''));
      if (!(busy || PASSING.has(res.status)) || Date.now() + wait > until) break;
      if (how.stopOnCommandFailure && /application\/json/i.test(res.headers.get('content-type') ?? '')) {
        const terminal = await res.clone().json().catch(() => null);
        if (terminal?.error === 'command_failed') break;
      }
      /* the answer not taken: let its connection go before asking again */
      await res.body?.cancel();
    } catch (e) {
      const once = init.method === 'POST' && !new Headers(init.headers).has('idempotency-key');
      /* no connection was made, so nothing was sent and nothing can have been billed: asked again, then a plain failure */
      if (once && !ctx.signal.aborted && neverConnected(e)) {
        if (connects++ < CONNECT_RETRIES) { await sleep(wait, ctx.signal); continue; }
        throw new Error(`${service} could not be reached (${whyOf(e)}).`);
      }
      if (once) throw Object.assign(new Error(`${service} connection ended before its outcome was confirmed (${whyOf(e)}).`), { mediaUncertain: true });
      if (ctx.signal.aborted) throw e;
      /* never reached: whether it was taken is not known (`unreached`) */
      if (Date.now() + wait > until) throw Object.assign(new Error(`${service} could not be reached (${/** @type {Error} */ (e).message}).`), { unreached: true });
    }
    await sleep(wait, ctx.signal);
  }
  if (res.ok || how.keep?.includes(res.status)) return res;
  // Access to a result URL can expire before the job does. Poll the saved job again for a fresh URL.
  if (how.resultFile && res.status >= 400 && res.status < 500) {
    await res.body?.cancel().catch(() => {});
    throw Object.assign(new Error(`${service} could not deliver the result file (${res.status}).`), { status: res.status, mediaUncertain: true });
  }
  /* its status, and whether the service itself said it (a JSON answer, not a gateway's page): a run it refused is over */
  const error = Object.assign(await failure(service, res, ctx), { status: res.status, answered: /json/i.test(res.headers.get('content-type') ?? '') });
  if (init.method === 'POST' && res.status >= 500 && !new Headers(init.headers).has('idempotency-key')) Object.assign(error, { mediaUncertain: true });
  throw error;
}

/** How often a request that must be sent once only is begun again while no connection to its service could be made. */
const CONNECT_RETRIES = 2;
/** What `fetch` says when it never connected: the name not found, the connection refused, or not made in time. */
const NEVER_CONNECTED = new Set(['UND_ERR_CONNECT_TIMEOUT', 'ECONNREFUSED', 'ENOTFOUND', 'EAI_AGAIN', 'EHOSTUNREACH', 'ENETUNREACH']);

/** Whether a request failed before a connection was made (each of the addresses tried, when there were several). @param {any} e @returns {boolean} */
function neverConnected(e) {
  const cause = e?.cause;
  if (!cause) return false;
  if (Array.isArray(cause.errors) && cause.errors.length) return cause.errors.every((/** @type {any} */ x) => x?.syscall === 'connect' || NEVER_CONNECTED.has(x?.code));
  return NEVER_CONNECTED.has(cause.code) || cause.syscall === 'connect';
}

/** A failed request's reason in a word: its cause's code, else what it said. @param {any} e */
const whyOf = (e) => String(e?.cause?.code ?? e?.code ?? e?.message ?? e).slice(0, 120);

/** Wait once for an explicit transient rejection. */
async function throttleDelay(/** @type {Response} */ response) {
  const body = await response.clone().text().catch(() => '');
  const retryAfter = response.headers.get('retry-after');
  if (outOfBalance(429, body) || (!retryAfter && !/heavy traffic|too many concurrent requests|rate.limit/i.test(body))) return null;
  const delay = retryAfter === null ? 750 + Math.round(Math.random() * 500)
    : /^\d+$/.test(retryAfter) ? Number(retryAfter) * 1000 : Math.max(0, Date.parse(retryAfter) - Date.now());
  return Number.isFinite(delay) && delay <= 5000 ? delay : null;
}

/**
 * The error a service's refusal (`res`, not ok) is, as `call` says it: its key or plan, its balance, or what it said.
 * @param {string} service @param {Response} res @param {RunContext} ctx @returns {Promise<Error>}
 */
export async function failure(service, res, ctx) {
  const text = await res.text().catch(() => '');
  if (KEY_LIMIT.test(text)) return keyLimit(service);
  if (outOfBalance(res.status, text)) return noBalance(service);
  /* the key blanked out by the door that holds it; with none (no key) there is nothing to blank out */
  const reason = (ctx.door ? ctx.door.hide(reasonOf(text)) : reasonOf(text)).slice(0, 500);
  if (PAID_PLAN.test(text)) return new Error(`${service} needs a paid plan for this (${res.status})${reason ? `: ${reason}` : ''}`);
  /* one used without a key refuses something else than the key */
  if ((res.status === 401 || res.status === 403) && !ctx.door?.keyless) return new Error(`${service} did not accept your key (${res.status}). Check it in Studio: Settings (the OpenFilm logo at the top left) → Services.`);
  if (res.status >= 500 && !reason) return new Error(`${service} is not answering right now (${res.status}). Try again in a moment.`);
  return new Error(`${service} answered ${res.status}${reason ? `: ${reason}` : ''}`);
}

/**
 * What the account's plan does not include, balance or not: ElevenLabs' free plan and its music, or a voice from its
 * library. Its documented codes are `subscription_required` and `feature_not_available` (403s); `paid_plan_required`
 * comes as a 402.
 */
const PAID_PLAN = /paid_plan_required|subscription_required|feature_not_available/i;

/**
 * Whether a service's error says its account has no balance left for this, as each says it: 402 Payment Required
 * (but a plan that does not include it); Tavily's 432 and 433; OpenAI's `insufficient_quota` (a 429) and
 * `credit_balance_exhausted`; ElevenLabs'
 * `quota_exceeded` (a 401); fal's "Exhausted balance" (a 403, the account locked until it is topped up); Gemini's
 * depleted prepayment credits (a 429). A plain rate limit is not one, nor Doubao's `quota_exceeded` for as many runs at
 * once as the account takes (a 429, "quota exceeded for types: concurrency").
 * @param {number} status @param {string} text the error's body
 */
export function outOfBalance(status, text) {
  if (PAID_PLAN.test(text) || (status === 429 && /quota exceeded for types: *concurrency/i.test(text))) return false;
  if (status === 402) return true;
  /* Tavily's plan and pay-as-you-go limits */
  if (status === 432 || status === 433) return true;
  return /insufficient_quota|credit_balance_exhausted|quota_exceeded|insufficient_credits|insufficient[ _]balance|exhausted balance|credit balance is too low|credits are depleted/i.test(text);
}

/**
 * What a provider throws when its account has no balance left: `get` tells the person (with where to top it up) and
 * the agent, the same for every provider.
 * @param {string} service
 */
export const noBalance = (service) => Object.assign(new Error(`${service} doesn't have enough balance for this.`), { code: 'balance' });

/** A key that reached the spending limit set on the key itself (OpenRouter: "Key limit exceeded"), money left or not. */
const KEY_LIMIT = /key limit exceeded/i;

/**
 * What a provider throws when its key reached the spending limit set on it: like a balance used up (`code: 'balance'`,
 * nothing more runs until the person acts), but what to change is the key's limit (`limit`), not the balance.
 * @param {string} service
 */
export const keyLimit = (service) => Object.assign(new Error(`${service}: this key reached the spending limit set on it.`), { code: 'balance', limit: true });

/** The human part of a service's error body (each service nests it its own way). */
function reasonOf(/** @type {string} */ text) {
  let body;
  /* a web page (a gateway's error page): only its title says anything */
  if (/^\s*</.test(text)) return (text.match(/<title[^>]*>([^<]*)<\/title>/i)?.[1] ?? '').replace(/\s+/g, ' ').trim();
  try { body = JSON.parse(text); } catch { return text.trim(); }
  const detail = body?.error?.message ?? body?.detail?.message ?? body?.detail ?? body?.message ?? body?.error;
  if (Array.isArray(detail)) return detail.map((d) => d?.msg ?? d?.message ?? JSON.stringify(d)).join('; ');
  return typeof detail === 'string' ? detail : body && typeof body === 'object' && !Object.keys(body).length ? '' : JSON.stringify(body);
}

/**
 * An address a service answered with, which its key goes to: only on the service's own origin (`base`), so a key is
 * never sent anywhere else. Throws a sentence otherwise (`rejected`: asked again, it answers the same address).
 * @param {string} service @param {unknown} url @param {string} base
 */
export function ownAddress(service, url, base) {
  let at = null;
  try { at = new URL(String(url)); } catch { /* not an address */ }
  if (!at || at.origin !== new URL(base).origin) throw Object.assign(new Error(`${service} answered with an address that is not its own; your key was not sent there.`), { rejected: true });
  return at.href;
}

/** Wait `ms`, or stop when the run is cancelled. */
export function sleep(/** @type {number} */ ms, /** @type {AbortSignal} */ signal) {
  return new Promise((done, fail) => {
    if (signal.aborted) { fail(signal.reason); return; }
    const timer = setTimeout(() => { signal.removeEventListener('abort', stop); done(undefined); }, ms);
    const stop = () => { clearTimeout(timer); fail(signal.reason); };
    signal.addEventListener('abort', stop, { once: true });
  });
}

/** A flag as text ('' when not given). */
export const text = (/** @type {unknown} */ v) => typeof v === 'string' ? v.trim() : typeof v === 'number' ? String(v) : '';
/** A flag as a number (null when not given or not one). */
export const number = (/** @type {unknown} */ v) => v === undefined || v === null || v === '' || typeof v === 'boolean' ? null : Number.isFinite(Number(v)) ? Number(v) : null;
/** A flag that may be repeated, as a list. */
export const list = (/** @type {unknown} */ v) => (Array.isArray(v) ? v : v === undefined || v === null || v === '' ? [] : [v]).map(text).filter(Boolean);
export const clamp = (/** @type {number} */ v, /** @type {number} */ lo, /** @type {number} */ hi) => Math.min(hi, Math.max(lo, v));

/** A required flag, or a sentence saying it is missing. */
export function needed(/** @type {Record<string, unknown>} */ args, /** @type {string} */ flag) {
  const value = text(args[flag]);
  if (!value) throw new Error(`--${flag} is required.`);
  return value;
}

/**
 * A result's name can use every script, combining marks, emoji, spaces and punctuation that file systems allow.
 * Leave room for the extension and numbered results, and reject Windows device names even on macOS or Linux.
 * @param {unknown} name @returns {name is string}
 */
export function isOutputName(name) {
  return typeof name === 'string' && name.length <= 120 && Buffer.byteLength(name, 'utf8') <= 240 && portableName(name);
}

/** A single file name, without any size limit (the completed name includes its extension). @param {string} name */
function portableName(name) {
  return name.length > 0 && name === name.trim() && !name.startsWith('.') && !name.endsWith('.')
    && !/[/\\:*?"<>|\u0000-\u001f\u007f]/.test(name)
    && !/^(?:con|conin\$|conout\$|prn|aux|nul|com[1-9¹²³]|lpt[1-9¹²³])(?:\.|$)/i.test(name);
}

/** Where a result lands: `assets/<dir>/<out>.<ext>`; `--out` is a name, not a path. */
export function landing(/** @type {string} */ dir, /** @type {unknown} */ out, /** @type {string} */ ext) {
  const name = text(out).replace(/\.[a-z0-9]{2,4}$/i, '');
  if (!portableName(name) || Buffer.byteLength(`${name}.${ext}`, 'utf8') > 255) throw new Error('--out is a name (no folders, no extension), e.g. --out intro.');
  return `assets/${dir}/${name}.${ext}`;
}

/** The extension for a media type a service answered with. */
export function extOf(/** @type {string | null | undefined} */ mime, fallback = 'bin') {
  const m = (mime ?? '').toLowerCase().split(';')[0].trim();
  return ({ 'image/png': 'png', 'image/jpeg': 'jpg', 'image/webp': 'webp', 'image/gif': 'gif', 'image/svg+xml': 'svg', 'video/mp4': 'mp4', 'video/webm': 'webm', 'video/quicktime': 'mov',
    'audio/mpeg': 'mp3', 'audio/mp3': 'mp3', 'audio/wav': 'wav', 'audio/x-wav': 'wav' })[m] ?? fallback;
}

/** The media type of a project file, by its extension (what an upload says it is). */
export function mimeOf(/** @type {string} */ path) {
  const ext = extname(path).slice(1).toLowerCase();
  return ({ png: 'image/png', jpg: 'image/jpeg', jpeg: 'image/jpeg', webp: 'image/webp', mp3: 'audio/mpeg', wav: 'audio/wav', m4a: 'audio/mp4',
    aac: 'audio/aac', ogg: 'audio/ogg', flac: 'audio/flac', webm: 'video/webm', mp4: 'video/mp4', mov: 'video/quicktime', mpeg: 'audio/mpeg', mpga: 'audio/mpeg' })[ext] ?? 'application/octet-stream';
}

/**
 * The speech of a project file as an upload part. What `read` gives may be a copy in another format than the file's
 * name says, so the format is told by the bytes themselves.
 */
export async function speechUpload(/** @type {string} */ path, /** @type {RunContext} */ ctx) {
  const bytes = await ctx.read(path);
  const b = Buffer.from(bytes.buffer, bytes.byteOffset, bytes.byteLength);
  const ext = b.toString('ascii', 0, 4) === 'RIFF' && b.toString('ascii', 8, 12) === 'WAVE' ? 'wav'
    : b.toString('ascii', 4, 8) === 'ftyp' ? (b.toString('ascii', 8, 11) === 'M4A' ? 'm4a' : 'mp4')
    : b.toString('ascii', 0, 4) === 'OggS' ? 'ogg'
    : b.toString('ascii', 0, 4) === 'fLaC' ? 'flac'
    : b.readUInt32BE(0) === 0x1a45dfa3 ? 'webm'
    : b.toString('ascii', 0, 3) === 'ID3' || (b[0] === 0xff && (b[1] & 0xe0) === 0xe0) ? 'mp3'
    : extname(path).slice(1).toLowerCase();
  const name = `${basename(path, extname(path))}.${ext}`;
  return { blob: new Blob([new Uint8Array(bytes)], { type: mimeOf(name) }), name, size: bytes.length };
}

/** A project file as a data: URI (services that take a picture inline). */
export const dataUri = async (/** @type {string} */ path, /** @type {RunContext} */ ctx) => `data:${mimeOf(path)};base64,${Buffer.from(await ctx.read(path)).toString('base64')}`;

/** Download what a service made (a file address it answered with); with patience (`how`, as `call`), one cut off on its way is fetched again. */
export async function download(/** @type {string} */ service, /** @type {string} */ url, /** @type {RunContext} */ ctx, /** @type {RequestInit} */ init = {}, /** @type {Parameters<typeof call>[4]} */ how = {}) {
  for (let tries = how.patience ? 3 : 1, wait = steadily.first; ; wait *= 2) {
    const res = await call(service, url, init, ctx, how.paidJob ? { ...how, resultFile: true } : how);
    try {
      return { bytes: new Uint8Array(await res.arrayBuffer()), type: res.headers.get('content-type') };
    } catch (e) {
      if (ctx.signal.aborted) throw e;
      tries -= 1;
      /* what it made is still at the service: not known to be lost (`unreached`) */
      if (!tries) throw Object.assign(new Error(`${service}: the file was cut off on its way (${/** @type {Error} */ (e).message}).`), { unreached: true });
    }
    await sleep(wait, ctx.signal);
  }
}

/**
 * Download a file to `file` on this computer as it comes, never held in memory: its media type, or null for one larger
 * than `most` bytes, said to be so or found to be (what came of it is left for the caller to remove).
 * @param {string} service @param {string} url @param {string} file @param {number} most @param {RunContext} ctx @param {RequestInit} [init]
 * @returns {Promise<{ type: string | null } | null>}
 */
export async function downloadTo(service, url, file, most, ctx, init = {}) {
  const res = await call(service, url, init, ctx);
  if (Number(res.headers.get('content-length')) > most) { await res.body?.cancel(); return null; }
  let size = 0;
  const upTo = async function* (/** @type {AsyncIterable<Uint8Array>} */ source) {
    for await (const chunk of source) {
      size += chunk.length;
      if (size > most) return;
      yield chunk;
    }
  };
  if (res.body) await pipeline(Readable.fromWeb(/** @type {import('node:stream/web').ReadableStream} */ (res.body)), upTo, createWriteStream(file), { signal: ctx.signal });
  return size > most ? null : { type: res.headers.get('content-type') };
}

/**
 * Words with their times from per-character timings (speech services time each character). Spaces end a word; each
 * Chinese or Japanese character is a word of its own, as those scripts have no spaces; punctuation stays with the
 * word before it. Times are clamped to the file's length.
 * @param {string[]} chars @param {number[]} starts @param {number[]} ends @param {number | null} [dur]
 */
export function wordsFromCharacters(chars, starts, ends, dur = null) {
  /** @type {{ token: string, start: number, end: number }[]} */
  const words = [];
  /** @type {{ token: string, start: number, end: number } | null} */
  let word = null;
  const cut = (/** @type {number} */ t) => round(dur === null ? t : Math.min(t, dur));
  chars.forEach((ch, i) => {
    const start = cut(Number(starts[i]) || 0);
    const end = cut(Number(ends[i]) || start);
    if (/\s/.test(ch)) { word = null; return; }
    if (/\p{P}/u.test(ch) && !word && words.length) { words[words.length - 1].token += ch; words[words.length - 1].end = end; return; }
    if (/[\p{Script=Han}\p{Script=Hiragana}\p{Script=Katakana}]/u.test(ch)) { words.push({ token: ch, start, end }); word = null; return; }
    if (word) { word.token += ch; word.end = end; }
    else words.push(word = { token: ch, start, end });
  });
  return words;
}

/**
 * Words with their times from per-word timings, as services that time words give them: a token with no letter or
 * digit (a space, punctuation) stays with the word before it. Times are clamped to the file's length and kept to the
 * millisecond.
 * @param {unknown[]} tokens @param {unknown[]} starts @param {unknown[]} ends @param {number | null} [dur]
 */
export function wordsFromTokens(tokens, starts, ends, dur = null) {
  /** @type {{ token: string, start: number, end: number }[]} */
  const words = [];
  const cut = (/** @type {number} */ t) => round(dur === null ? t : Math.min(t, dur));
  tokens.forEach((raw, i) => {
    const token = text(raw);
    if (!token) return;
    const start = cut(Number(starts[i]) || 0);
    const end = cut(Number(ends[i]) || start);
    const last = words.at(-1);
    if (!/[\p{L}\p{N}]/u.test(token)) { if (last) { last.token += token; last.end = Math.max(last.end, end); } return; }
    words.push({ token, start, end });
  });
  return words;
}

/** 16-bit mono PCM as a WAV file. */
export function wav(/** @type {Uint8Array} */ pcm, rate = 24000) {
  const head = Buffer.alloc(44);
  head.write('RIFF', 0); head.writeUInt32LE(36 + pcm.length, 4); head.write('WAVE', 8);
  head.write('fmt ', 12); head.writeUInt32LE(16, 16); head.writeUInt16LE(1, 20); head.writeUInt16LE(1, 22);
  head.writeUInt32LE(rate, 24); head.writeUInt32LE(rate * 2, 28); head.writeUInt16LE(2, 32); head.writeUInt16LE(16, 34);
  head.write('data', 36); head.writeUInt32LE(pcm.length, 40);
  return new Uint8Array(Buffer.concat([head, pcm]));
}

/** The rate of the speech `sts` is given (RunContext.read): what every voice changer takes, 16-bit mono. */
export const STS_SPEECH_RATE = 16000;

/**
 * The samples of a 16-bit mono PCM WAV, as `sts` is given its speech: `{ rate, samples }`, the data as far as it goes (a
 * size the header leaves open, as a stream writes it, is the rest of the file). Null when it is not such a WAV.
 * @param {Uint8Array} bytes @returns {{ rate: number, samples: Int16Array } | null}
 */
export function wavPcm(bytes) {
  const b = Buffer.from(bytes.buffer, bytes.byteOffset, bytes.byteLength);
  if (b.length < 44 || b.toString('ascii', 0, 4) !== 'RIFF' || b.toString('ascii', 8, 12) !== 'WAVE') return null;
  let rate = 0, mono16 = false;
  for (let at = 12; at + 8 <= b.length;) {
    const id = b.toString('ascii', at, at + 4);
    const size = b.readUInt32LE(at + 4);
    if (id === 'fmt ' && at + 24 <= b.length) {
      mono16 = b.readUInt16LE(at + 8) === 1 && b.readUInt16LE(at + 10) === 1 && b.readUInt16LE(at + 22) === 16;
      rate = b.readUInt32LE(at + 12);
    }
    if (id === 'data') {
      if (!mono16 || !rate) return null;
      const there = b.length - at - 8;
      const length = (size && size <= there ? size : there) & ~1;
      /* copied out: the samples are read two bytes at a time, from an even place */
      const samples = new Int16Array(length / 2);
      for (let i = 0; i < samples.length; i++) samples[i] = b.readInt16LE(at + 8 + i * 2);
      return { rate, samples };
    }
    at += 8 + size + (size & 1);
  }
  return null;
}

/** 16-bit samples as the bytes of PCM (little-endian, as a WAV holds them). @param {Int16Array} samples */
export function pcmBytes(samples) {
  const out = Buffer.alloc(samples.length * 2);
  for (let i = 0; i < samples.length; i++) out.writeInt16LE(samples[i], i * 2);
  return new Uint8Array(out.buffer, out.byteOffset, out.byteLength);
}

/**
 * PCM bytes made exactly `count` samples long: cut, or followed by silence. What a voice changer gives back of a piece
 * is fitted so, to the sample, so the pieces of a long recording stay where they were in it.
 * @param {Uint8Array} pcm @param {number} count
 */
export function fitPcm(pcm, count) {
  const out = new Uint8Array(count * 2);
  out.set(pcm.subarray(0, Math.min(pcm.length & ~1, out.length)));
  return out;
}

/**
 * Where a recording goes to a voice changer that takes `most` seconds at once: in pieces as long as they may be, each
 * cut in its last minute where the recording is quietest (in tenths of a second), so a word is never cut in two. The
 * pieces as [first sample, sample after the last], in order, together all of it.
 * @param {Int16Array} samples @param {number} rate @param {number} most
 * @returns {[number, number][]}
 */
export function speechPieces(samples, rate, most) {
  const longest = Math.floor(most * rate);
  /** @type {[number, number][]} */
  const pieces = [];
  const window = Math.max(1, Math.round(rate / 10));
  let start = 0;
  while (samples.length - start > longest) {
    /* the quietest tenth of a second in the piece's last minute (or its last half, when it is shorter than two) */
    const from = start + Math.max(window, longest - Math.min(60 * rate, Math.floor(longest / 2)));
    let cut = start + longest, quietest = Infinity;
    for (let at = from; at + window <= start + longest; at += window) {
      let energy = 0;
      for (let i = at; i < at + window; i++) energy += samples[i] * samples[i];
      if (energy < quietest) { quietest = energy; cut = at + Math.floor(window / 2); }
    }
    pieces.push([start, cut]);
    start = cut;
  }
  if (samples.length > start || !pieces.length) pieces.push([start, samples.length]);
  return pieces;
}

/** How long a PCM WAV plays, in seconds, excluding trailing chunks and capped by the data that is there. */
export function wavSeconds(/** @type {Uint8Array} */ bytes) {
  const b = Buffer.from(bytes.buffer, bytes.byteOffset, bytes.byteLength);
  if (b.length < 44 || b.toString('ascii', 0, 4) !== 'RIFF') return null;
  let rate = 0;
  for (let at = 12; at + 8 <= b.length;) {
    const id = b.toString('ascii', at, at + 4);
    const size = b.readUInt32LE(at + 4);
    if (id === 'fmt ') rate = b.readUInt32LE(at + 16);
    if (id === 'data') {
      const there = b.length - at - 8;
      return rate ? round((size && size < there ? size : there) / rate) : null;
    }
    at += 8 + size + (size & 1);
  }
  return null;
}

/** The first `seconds` of a 16-bit mono PCM WAV (the voice samples Studio keeps), as a WAV of its own. */
export function wavFirst(/** @type {Uint8Array} */ bytes, /** @type {number} */ seconds) {
  const b = Buffer.from(bytes.buffer, bytes.byteOffset, bytes.byteLength);
  if (b.length < 44 || b.toString('ascii', 0, 4) !== 'RIFF' || b.toString('ascii', 36, 40) !== 'data') return bytes;
  const rate = b.readUInt32LE(24);
  const keep = Math.min(b.length - 44, Math.floor(rate * seconds) * 2);
  return wav(new Uint8Array(b.subarray(44, 44 + keep)), rate);
}

/** How long a constant-bitrate MP3 plays (what the services here deliver at the bitrate asked for). */
export const mp3Seconds = (/** @type {Uint8Array} */ bytes, kbps = 128) => round((bytes.length * 8) / (kbps * 1000));

export const round = (/** @type {number} */ s) => Math.round(s * 1000) / 1000;

/** A picture's pixel size from its header (PNG, JPEG, WebP), null when it is none of those. */
export function imageSize(/** @type {Uint8Array} */ bytes) {
  const b = Buffer.from(bytes.buffer, bytes.byteOffset, bytes.byteLength);
  if (b.length > 24 && b.readUInt32BE(0) === 0x89504e47) return { w: b.readUInt32BE(16), h: b.readUInt32BE(20) };
  if (b.length > 30 && b.toString('ascii', 0, 4) === 'RIFF' && b.toString('ascii', 8, 12) === 'WEBP') {
    const kind = b.toString('ascii', 12, 16);
    if (kind === 'VP8X') return { w: 1 + b.readUIntLE(24, 3), h: 1 + b.readUIntLE(27, 3) };
    if (kind === 'VP8L') { const v = b.readUInt32LE(21); return { w: 1 + (v & 0x3fff), h: 1 + ((v >> 14) & 0x3fff) }; }
    if (kind === 'VP8 ') return { w: b.readUInt16LE(26) & 0x3fff, h: b.readUInt16LE(28) & 0x3fff };
  }
  if (b.length > 4 && b[0] === 0xff && b[1] === 0xd8) {
    for (let at = 2; at + 9 < b.length;) {
      if (b[at] !== 0xff) { at += 1; continue; }
      const marker = b[at + 1];
      if (marker >= 0xc0 && marker <= 0xcf && ![0xc4, 0xc8, 0xcc].includes(marker)) return { w: b.readUInt16BE(at + 7), h: b.readUInt16BE(at + 5) };
      at += 2 + b.readUInt16BE(at + 2);
    }
  }
  if (b.length > 10 && b.toString('ascii', 0, 4) === 'GIF8') return { w: b.readUInt16LE(6), h: b.readUInt16LE(8) };
  /* an SVG: its width and height, else its viewBox's */
  const head = b.toString('utf8', 0, Math.min(b.length, 4096));
  const svg = /<svg\b[^>]*>/i.exec(head)?.[0];
  if (svg) {
    const attr = (/** @type {string} */ name) => Number(new RegExp(`\\s${name}\\s*=\\s*["']\\s*([\\d.]+)(?:px)?\\s*["']`, 'i').exec(svg)?.[1]);
    const box = /\sviewBox\s*=\s*["']\s*[-\d.]+[\s,]+[-\d.]+[\s,]+([\d.]+)[\s,]+([\d.]+)/i.exec(svg);
    const w = attr('width') || Number(box?.[1]);
    const h = attr('height') || Number(box?.[2]);
    if (w > 0 && h > 0) return { w: Math.round(w), h: Math.round(h) };
  }
  return null;
}

/**
 * An MP4's length and picture size from its boxes (moov: mvhd, and the first track with a picture size in its tkhd),
 * null when it has no movie header.
 * @returns {{ seconds: number, w: number | null, h: number | null } | null}
 */
export function mp4Facts(/** @type {Uint8Array} */ bytes) {
  const b = Buffer.from(bytes.buffer, bytes.byteOffset, bytes.byteLength);
  /** The boxes between two offsets: type, where the body starts, where the box ends. */
  const boxes = function* (/** @type {number} */ start, /** @type {number} */ end) {
    for (let at = start; at + 8 <= end;) {
      let size = b.readUInt32BE(at);
      let head = 8;
      if (size === 1 && at + 16 <= end) { size = Number(b.readBigUInt64BE(at + 8)); head = 16; }
      else if (size === 0) size = end - at;
      if (size < head || at + size > end) return;
      yield { type: b.toString('ascii', at + 4, at + 8), body: at + head, end: at + size };
      at += size;
    }
  };
  let seconds = null, w = null, h = null;
  for (const moov of boxes(0, b.length)) {
    if (moov.type !== 'moov') continue;
    for (const box of boxes(moov.body, moov.end)) {
      const v1 = b[box.body] === 1;
      if (box.type === 'mvhd' && box.body + (v1 ? 32 : 20) <= box.end) {
        const scale = b.readUInt32BE(box.body + (v1 ? 20 : 12));
        const length = v1 ? Number(b.readBigUInt64BE(box.body + 24)) : b.readUInt32BE(box.body + 16);
        if (scale) seconds = round(length / scale);
      }
      if (box.type !== 'trak' || w !== null) continue;
      for (const tkhd of boxes(box.body, box.end)) {
        const at = tkhd.body + (b[tkhd.body] === 1 ? 88 : 76);
        if (tkhd.type !== 'tkhd' || at + 8 > tkhd.end) continue;
        const tw = Math.round(b.readUInt32BE(at) / 65536), th = Math.round(b.readUInt32BE(at + 4) / 65536);
        if (tw && th) { w = tw; h = th; }
      }
    }
  }
  return seconds === null ? null : { seconds, w, h };
}

/**
 * How long a recording in the project lasts (ffprobe), in seconds, or null when it cannot be told.
 * @param {string} root the project @param {string} rel the file, in it
 * @returns {Promise<number | null>}
 */
export function mediaSeconds(root, rel) {
  return new Promise((done) => {
    execFile('ffprobe', ['-v', 'error', '-show_entries', 'format=duration', '-of', 'csv=p=0', join(root, rel)], { timeout: 15_000 }, (error, out) => {
      const seconds = Number(String(out).trim());
      done(!error && seconds > 0 ? seconds : null);
    });
  });
}

/** A picture service that makes PNGs alone refuses a GIF or an SVG, and says where they are made. */
export function pngOnly(/** @type {Record<string, unknown>} */ args, /** @type {string} */ name) {
  const format = text(args.format);
  if (format && format !== 'png') throw new Error(`--format ${format}: ${name} makes still pictures. A GIF or an SVG is GPT Image 2.6's: use OpenAI for it.`);
}

/* GPT Image makes a GIF's frames on one sheet: by how many there are, the grids it lays them out on (columns × rows) */
const GIF_GRIDS = (/** @type {number} */ n) => (n <= 8 ? [[4, 2], [2, 4]] : n === 9 ? [[3, 3]] : n <= 12 ? [[4, 3], [3, 4], [4, 4]] : [[4, 4]]);

/**
 * The largest frame of a GIF of `frames` frames in `ratio`'s shape, no larger than `cap` (the size asked), that GPT Image
 * makes: each side a multiple of 16, and the sheet of all of them at most 3840 px on its longest side, of 655,360 to
 * 8,294,400 pixels. null when none fits.
 * @param {string} ratio @param {number} frames @param {{ width: number, height: number }} cap
 */
export function gifFrameSize(ratio, frames, cap) {
  const shape = RATIO_SIZE[ratio];
  const a = shape.width / shape.height;
  /** @type {{ width: number, height: number } | null} */
  let best = null;
  for (const [cols, rows] of GIF_GRIDS(frames)) {
    const h = Math.min(3840 / rows, 3840 / (cols * a), Math.sqrt(8_294_400 / (cols * rows * a)), cap.height, cap.width / a);
    const height = Math.floor(h / 16) * 16;
    const width = Math.floor((height * a) / 16) * 16;
    if (cols * rows * width * height < 655_360) continue;
    if (!best || width * height > best.width * best.height) best = { width, height };
  }
  return best;
}

/** Pixel sizes for `--ratio` at about 1.3 megapixels, each side a multiple of 16 (what image services accept). */
export const RATIO_SIZE = /** @type {Record<string, { width: number, height: number }>} */ ({
  '16:9': { width: 1536, height: 864 }, '9:16': { width: 864, height: 1536 }, '1:1': { width: 1024, height: 1024 },
  '4:3': { width: 1344, height: 1008 }, '3:4': { width: 1008, height: 1344 }, '3:2': { width: 1536, height: 1024 }, '2:3': { width: 1024, height: 1536 },
  '21:9': { width: 1680, height: 720 },
});

/** The pixels a picture of each `--size` has, about: 1K a square of 1024, 2K of 2048, 4K as many as 3840 × 2160. */
const SIZE_PIXELS = /** @type {Record<string, number>} */ ({ '2k': 2048 * 2048, '4k': 3840 * 2160 });

/**
 * A picture's width and height for `--ratio` and `--size` (1k, 2k, 4k), in multiples of 16 as image models take them:
 * 1K as RATIO_SIZE has it, 2K and 4K that many pixels in that shape, no side past 3840.
 * @param {string} ratio @param {string} size
 */
export function pictureSize(ratio, size) {
  const one = RATIO_SIZE[ratio];
  const pixels = SIZE_PIXELS[size];
  if (!one || !pixels) return one ?? null;
  /* the longer side at most 3840, the other in proportion */
  const scale = Math.min(Math.sqrt(pixels / (one.width * one.height)), 3840 / Math.max(one.width, one.height));
  const side = (/** @type {number} */ v) => Math.floor((v * scale) / 16) * 16;
  return { width: side(one.width), height: side(one.height) };
}

/** The index row and receipt of one picture made from a prompt. */
export function madePicture(/** @type {{ path: string, bytes: Uint8Array, prompt: string, provider: string, model: string, notes: string[] }} */ p) {
  const size = imageSize(p.bytes);
  /* PNG color types 4 and 6 carry an alpha channel */
  const alpha = p.path.endsWith('.png') && (p.bytes[25] === 4 || p.bytes[25] === 6);
  return {
    files: [{ path: p.path, bytes: p.bytes }],
    index: [{ src: p.path, kind: 'image', ...(size ? { w: size.w, h: size.h } : {}), from: { mode: 'generate', prompt: p.prompt, provider: p.provider, model: p.model } }],
    receipt: { provider: p.provider, model: p.model, images: [{ src: p.path, width: size?.w ?? null, height: size?.h ?? null, alpha }], ...notes(p.notes) },
  };
}

/**
 * Something found on the web, to be downloaded: its file, its page, and whose it is (the credit a film gives it). In a
 * place whose things each have a licence of their own (a public collection) also: `license`, where that licence is read
 * (its name when it has no page), said with it and written with its credit in the project's CREDITS.md (credits.mjs);
 * `note`, what else to know of this one, said when it lands.
 * @typedef {{ url: string, page: string, credit: string, license?: string, note?: string }} Found
 */

/** A search's words with nothing a search engine reads as a sign of its own (`site:`, quotes, brackets, a leading `-`). */
export const plainWords = (/** @type {string} */ prompt) =>
  prompt.replace(/[^\p{L}\p{M}\p{N}.'’-]+/gu, ' ').split(' ').map(bareWord).filter(Boolean).join(' ');
/* a word without the signs at its ends, each looked at once however many there are */
function bareWord(/** @type {string} */ word) {
  let from = 0, to = word.length;
  while (from < to && "-.'".includes(word[from])) from += 1;
  while (from < to && "-.'".includes(word[to - 1])) to -= 1;
  return word.slice(from, to);
}

/**
 * Pictures found on the web, downloaded and landed as `assets/image/<out>.<ext>`, `<out>_2.<ext>`, ...: as many as were
 * asked, from the hits in order (one that cannot be downloaded is skipped), each with whose it is and its page. `init`:
 * what a download is asked with (a header the place wants of everyone). Throws a sentence when none landed.
 * @param {{ service: string, provider: string, args: Record<string, unknown>, hits: Found[], notes: string[], init?: RequestInit }} p
 * @param {RunContext} ctx
 */
export async function foundPictures({ service, provider, args, hits, notes: said, init }, ctx) {
  const told = [...said];
  const prompt = needed(args, 'prompt');
  const asked = Math.round(number(args.n) ?? 1);
  /** @type {{ path: string, bytes: Uint8Array }[]} */
  const files = [];
  const index = [];
  const images = [];
  for (const hit of hits) {
    if (files.length >= asked) break;
    const got = await download(service, hit.url, ctx, init).catch((e) => { if (ctx.signal.aborted) throw e; return null; });
    if (!got) continue;
    const name = files.length ? `${text(args.out).replace(/\.[a-z0-9]{2,4}$/i, '')}_${files.length + 1}` : args.out;
    const path = landing('image', name, extOf(got.type, 'jpg'));
    const size = imageSize(got.bytes);
    const license = hit.license ? { license: hit.license } : {};
    if (hit.note) told.push(`${path}: ${hit.note}`);
    files.push({ path, bytes: got.bytes });
    index.push({ src: path, kind: 'image', ...(size ? { w: size.w, h: size.h } : {}), from: { mode: 'search', prompt, provider, sourceUrl: hit.page, credit: hit.credit, ...license } });
    images.push({ src: path, width: size?.w ?? null, height: size?.h ?? null, source: 'web', alpha: false, credit: hit.credit, ...license, page: hit.page });
  }
  if (!files.length) throw new Error(`${service} found no pictures for "${prompt}". Try other words.`);
  return {
    files,
    index,
    receipt: { provider, images, asked, landed: files.length, ...notes(told) },
  };
}

/**
 * Clips found on the web, downloaded and landed as `assets/video/<out>.mp4`, `<out>_2.mp4`, ...: as many as were asked,
 * from the hits in order (one that cannot be downloaded is skipped), each with its length and size as the search said
 * (else as the file does, `ffprobe`), whose it is and its page; `init` as a picture's (foundPictures). `most`: for a
 * place whose clips may be whole films, the bytes one may be: each is then written to this computer's temporary folder
 * as it comes, never held in memory, and one that is larger is skipped. Throws a sentence when none landed.
 * @param {{ service: string, provider: string, args: Record<string, unknown>, hits: (Found & { dur: number | null, w: number | null, h: number | null })[], notes: string[], init?: RequestInit, most?: number }} p
 * @param {RunContext} ctx
 * @returns {Promise<import('./contract.mjs').RunResult>}
 */
export async function foundClips({ service, provider, args, hits, notes: said, init, most }, ctx) {
  const told = [...said];
  const prompt = needed(args, 'prompt');
  const asked = Math.round(number(args.n) ?? 1);
  /** @type {({ path: string, bytes: Uint8Array } | { path: string, commit: (target: string) => Promise<void> })[]} */
  const files = [];
  const index = [];
  const clips = [];
  const kept = most ? await mkdtemp(join(tmpdir(), 'openfilm-found-')) : null;
  const cleanup = async () => { if (kept) await rm(kept, { recursive: true, force: true }); };
  try {
    for (const [i, hit] of hits.entries()) {
      if (files.length >= asked) break;
      const file = kept ? join(kept, String(i)) : null;
      const got = await (file && most ? downloadTo(service, hit.url, file, most, ctx, init) : download(service, hit.url, ctx, init))
        .catch((e) => { if (ctx.signal.aborted) throw e; return null; });
      if (!got) { if (file) await rm(file, { force: true }); continue; }
      const name = files.length ? `${text(args.out).replace(/\.[a-z0-9]{2,4}$/i, '')}_${files.length + 1}` : args.out;
      const path = landing('video', name, extOf(got.type, 'mp4'));
      files.push(file ? { path, commit: (target) => rename(file, target).catch(() => copyFile(file, target)) } : { path, bytes: /** @type {{ bytes: Uint8Array }} */ (/** @type {unknown} */ (got)).bytes });
      const its = file && !(hit.dur && hit.w && hit.h) ? { ...hit, ...await clipFacts(file) } : hit;
      const facts = { ...(its.dur ? { dur: its.dur } : {}), ...(its.w && its.h ? { w: its.w, h: its.h } : {}) };
      const license = hit.license ? { license: hit.license } : {};
      if (hit.note) told.push(`${path}: ${hit.note}`);
      index.push({ src: path, kind: 'video', ...facts, from: { mode: 'search', prompt, provider, sourceUrl: hit.page, credit: hit.credit, ...license } });
      clips.push({ src: path, ...facts, source: 'web', credit: hit.credit, ...license, page: hit.page });
    }
    if (!files.length) throw new Error(`${service} found no clips for "${prompt}". Try other words.`);
  } catch (e) { await cleanup(); throw e; }
  return { files, index, receipt: { provider, clips, asked, landed: files.length, ...notes(told) }, ...(kept ? { cleanup } : {}) };
}

/** A clip's length and picture size as its file says them (ffprobe); nothing where it cannot be read. @param {string} file */
function clipFacts(file) {
  return new Promise((/** @type {(facts: { dur?: number, w?: number, h?: number }) => void} */ done) => {
    execFile('ffprobe', ['-v', 'error', '-select_streams', 'v:0', '-show_entries', 'stream=width,height:format=duration', '-of', 'json', file], { timeout: 15_000, windowsHide: true }, (error, out) => {
      try {
        const said = JSON.parse(String(out));
        const { width: w, height: h } = said.streams?.[0] ?? {};
        const dur = round(Number(said.format?.duration));
        done(error ? {} : { ...(dur > 0 ? { dur } : {}), ...(w > 0 && h > 0 ? { w, h } : {}) });
      } catch { done({}); }
    });
  });
}

/** The receipt's `notes` (flags a service could not honor), only when there are some. */
/**
 * The model a run uses: the one the person chose (`ctx.model`) when the provider has it for `verb`, else its first.
 * @param {Partial<Record<string, { id: string, name: string }[]>>} models @param {string} verb @param {RunContext} ctx
 */
export function modelOf(models, verb, ctx) {
  const all = models[verb] ?? [];
  const model = all.find((m) => m.id === ctx.model) ?? all[0];
  if (!model) throw new Error(`no model for ${verb}`);
  return model.id;
}

export const notes = (/** @type {string[]} */ list) => list.length ? { notes: list } : {};

/**
 * A provider's cloned voices, as the voice-from-a-recording runs (`sampleVoice`) and Studio's own voices use them:
 * `make` clones one from a WAV and gives its id; `remove` deletes one; `list` gives the account's own clones, each with
 * the name and description it was made with.
 * @typedef {{
 *   make: (ctx: RunContext, voice: { name: string, description?: string, wav: Uint8Array, language?: string | null }) => Promise<string>,
 *   remove: (ctx: RunContext, voiceId: string) => Promise<void>,
 *   list: (ctx: RunContext) => Promise<{ voiceId: string, name: string, description: string }[]>,
 * }} VoiceClones
 */

const SAMPLE_PREFIX = 'openfilm-';
const MADE = /made (\d{4}-\d\d-\d\dT[\d:.]+Z)/;
/** The voices this process found or made, by provider and name, and when each was last spoken in. */
const samples = new Map();
const lastUsed = new Map();
/** A provider saying the account has no room for another cloned voice. */
const FULL = /maximum number of custom voices|voice_limit_reached|voice limit|too many voices|custom voice slots/i;

/**
 * The name a recording's clone goes by at a provider: from whose it is (`scope`) and the recording's SHA-256, so the
 * same recording is cloned once for each person, and the service can find it again to delete it.
 * @param {string} scope @param {string} sampleSha256
 */
export const sampleVoiceName = (scope, sampleSha256) => `${SAMPLE_PREFIX}${createHash('sha256').update(scope).update('\0').update(sampleSha256).digest('hex').slice(0, 32)}`;

/**
 * Whether a voice of the account is a recording's clone (`sampleVoiceName`). Such a voice is spoken by sending its
 * recording again (`--voice-sample`), never chosen by name, so a service's voice list leaves it out. On an account
 * that speaks for many people (OpenFilm's cloud) it is someone else's voice.
 * @param {string} name
 */
export const isSampleVoice = (name) => /^openfilm-[0-9a-f]{32}$/.test(name);

/**
 * The voice of a recording a run brings (`--voice-sample`, a WAV): cloned at the provider the first time, then found
 * there by its name (`sampleVoiceName`). The clone is kept as long as there is room: when the account has none, the
 * one spoken in longest ago (or, not known here, made longest ago) gives way; cloning it again costs nothing.
 * @param {Record<string, unknown>} args @param {RunContext & { scope?: string }} ctx @param {string} service @param {VoiceClones} clones
 */
export async function sampleVoice(args, ctx, service, clones) {
  const bytes = await ctx.read(needed(args, 'voice-sample'));
  const name = sampleVoiceName(ctx.scope ?? '', createHash('sha256').update(bytes).digest('hex'));
  const at = `${service}\0${name}`;
  const seen = samples.get(at);
  if (seen && Date.now() - seen.at < 10 * 60_000) { lastUsed.set(seen.voiceId, Date.now()); return seen.voiceId; }
  const now = Date.now();
  const ours = (await clones.list(ctx)).filter((v) => v.name.startsWith(SAMPLE_PREFIX))
    .map((v) => ({ ...v, used: lastUsed.get(v.voiceId) ?? (Date.parse(MADE.exec(v.description)?.[1] ?? '') || 0) }));
  let voiceId = ours.find((v) => v.name === name)?.voiceId;
  if (!voiceId) {
    const make = () => clones.make(ctx, { name, description: `OpenFilm voice sample, made ${new Date().toISOString()}`, wav: bytes, language: text(args.language) || null });
    try { voiceId = await make(); }
    catch (e) {
      if (!FULL.test(/** @type {Error} */ (e)?.message ?? '')) throw e;
      /* the one spoken in longest ago gives way, never one used in the last ten minutes (it may be speaking now) */
      const oldest = ours.filter((v) => now - v.used > 10 * 60_000).sort((a, b) => a.used - b.used)[0];
      if (!oldest) throw Object.assign(new Error(`${service} has no room for another voice now. Try again in a few minutes.`), { code: 'balance' });
      await forgetSampleVoice(ctx, clones, oldest.voiceId);
      voiceId = await make();
    }
  }
  samples.set(at, { voiceId, at: Date.now() });
  lastUsed.set(voiceId, Date.now());
  return voiceId;
}

/** Delete a recording's clone at a provider, and forget it here. @param {RunContext} ctx @param {VoiceClones} clones @param {string} voiceId */
export async function forgetSampleVoice(ctx, clones, voiceId) {
  await clones.remove(ctx, voiceId);
  lastUsed.delete(voiceId);
  for (const [key, value] of samples) if (value.voiceId === voiceId) samples.delete(key);
}

/** What a run tells the person about the bill. */
export const billedBy = (/** @type {string} */ service) => ({ note: `billed by ${service} to your key` });

/**
 * A language code's name in English with the code after it ("German (de)", "Traditional Chinese (zh-TW)"): what a
 * translation is asked for in, so a model need not guess a code. The code alone when it names nothing known.
 * @param {string} code
 */
export function languageForPrompt(code) {
  /* zh-CN and zh-TW name a script, not a country, here (simplified and traditional characters) */
  const named = /^zh(-CN|-SG|-Hans)?$/i.test(code) ? 'zh-Hans' : /^zh-(TW|HK|MO|Hant)$/i.test(code) ? 'zh-Hant' : code;
  let name = null;
  try { name = new Intl.DisplayNames(['en'], { type: 'language', fallback: 'none' }).of(named) ?? null; } catch { /* not a code */ }
  return name ? `${name} (${code})` : `the language with the code "${code}"`;
}

/**
 * Subtitle translation's instruction: one request for all the lines (strings, or `{ text }`), the answer as
 * `{ "lines": [...] }` with exactly one translated line per line given, in order (the lines keep their own times).
 */
export function translationAsk(/** @type {unknown} */ lines, /** @type {unknown} */ language, /** @type {'subtitles' | 'text'} */ kind = 'subtitles') {
  const texts = (Array.isArray(lines) ? lines : []).map((l) => text(typeof l === 'object' && l ? /** @type {{ text?: unknown }} */ (l).text : l));
  const target = text(language);
  if (!target) throw new Error('translate needs a language.');
  if (!texts.length) throw new Error('translate needs lines.');
  const into = languageForPrompt(target);
  /* a post or a comment: each string a paragraph of it, its Markdown kept as it is. Said so a model that does not
     think first still translates them all: told that a string already in the language stays, or to keep names, it
     kept whole English sentences full of names (DeepSeek V4.1 Flash, thinking off, 2026-12-02) */
  if (kind === 'text') {
    return {
      count: texts.length,
      system: `The strings below are in one language or several. Rewrite every one of them in ${into}: each string you give back must read in ${into}. `
        + `Keep Markdown, links, code, product names and emoji as they are. Answer with JSON only: {"lines": [string, ...]} holding exactly ${texts.length} strings, in order.`,
      user: JSON.stringify({ language: target, lines: texts }),
    };
  }
  return {
    count: texts.length,
    system: `You translate video subtitles into ${into}. Answer with JSON only, no other text: `
      + `{"lines": [string, ...]} holding exactly ${texts.length} strings, the i-th being the translation of the i-th line given. `
      + 'Keep each line\'s meaning in its own line: never merge, split, drop or reorder lines. Keep names as they are. Add no notes.',
    user: JSON.stringify({ language: target, lines: texts }),
  };
}

/** The translated lines from a model's answer, one string per line asked. Throws when it does not fit. */
export function translatedLines(/** @type {string} */ answer, /** @type {number} */ count) {
  let body;
  try { body = JSON.parse(unfenced(answer)); } catch { throw new Error('The translation did not come back as JSON.'); }
  const out = body?.lines;
  if (!Array.isArray(out) || out.length !== count || out.some((l) => typeof l !== 'string')) {
    throw new Error(`The translation came back with ${Array.isArray(out) ? out.length : 'no'} lines for ${count}.`);
  }
  return out.map((l) => l.trim());
}

/**
 * A service's voices as the resource library lists them (its library/voices.json, refreshed by the repository's
 * scripts/library-voices.mjs): what a service that speaks in stock voices says of each (its language, its gender).
 * Where the services run without the library beside them (OpenFilm's own service ships them alone), none: the
 * person's Studio has the catalog.
 * @param {string} provider its id @returns {{ provider: string, id: string, name: string, language: string | null, gender: string | null, description: string | null, legacy?: true }[]}
 */
export function libraryVoicesOf(provider) {
  try {
    const { voices } = JSON.parse(readFileSync(new URL('../../../library/voices.json', import.meta.url), 'utf8'));
    return Array.isArray(voices) ? voices.filter((/** @type {{ provider?: unknown }} */ v) => v?.provider === provider) : [];
  } catch { return []; }
}
