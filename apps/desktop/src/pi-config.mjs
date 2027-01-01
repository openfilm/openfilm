/**
 * What the app's own agent (Pi, src/pi-agent.mjs) runs with, and how what it does reads in the chat (ACP).
 *
 * The person's own models, each set up on its own (agent-roster.mjs): its name, its service (an address on one of three
 * APIs, and its own key), the model asked for there, its reasoning efforts and its context length. Each is a provider
 * of its own in Pi's `models.json`, so the chat's menu switches between them (`modelOption`), one service to another.
 *
 * Reads no Electron module, so `node --test` can use it.
 */
import { createHash } from 'node:crypto';
import { EFFORT_NAMES } from './effort-levels.mjs';

/** The person's own key's API, as Pi names it. */
export const PI_APIS = Object.freeze({ chat: 'openai-completions', responses: 'openai-responses', anthropic: 'anthropic-messages' });

/**
 * The reasoning efforts a model of the person's own can offer, in order: `auto` sends no reasoning setting (the
 * service decides, as it always did), the others are Pi's thinking levels. Which of them a model offers is the
 * person's to say in Settings (OpenFilm cannot know what a service's model takes); a model they said nothing of offers
 * `auto` alone.
 */
export const EFFORTS = Object.freeze(['auto', 'off', 'minimal', 'low', 'medium', 'high', 'xhigh', 'max']);

/** The efforts a model offers, as kept: known ones, each once, in EFFORTS' order; `auto` alone when none. */
export function effortLevels(value) {
  const asked = new Set(Array.isArray(value) ? value.map(String) : []);
  const levels = EFFORTS.filter((e) => asked.has(e));
  return levels.length ? levels : ['auto'];
}

/**
 * A model's efforts: the ones it offers (`levels`) and the one a conversation starts on (`effort`, one of them; the
 * first when the one asked is not).
 * @returns {{ levels: string[], effort: string }}
 */
export function modelEffort(/** @type {unknown} */ levels, /** @type {unknown} */ effort) {
  const offered = effortLevels(levels);
  return { levels: offered, effort: offered.includes(String(effort)) ? String(effort) : offered[0] };
}

/** A context length for a model the person gave none: 128K. */
const CONTEXT = 128_000;
/** The most a model is asked to write in one answer: a quarter of 128K, so a long context does not ask for more. */
const MAX_OUTPUT = 32_000;

/**
 * Each picture as a model is sent it, by Pi's own setting for a model (`inputLimits.images.resize`), at the values
 * Pi's documentation gives a model that sees pictures: at most 1568 px on a side (as Claude sees one) and 512 KB as
 * sent (base64), a JPEG at quality 75 when it has to be one. Pi encodes a picture once, as it enters the conversation
 * (attached to a message, read, or given by a tool), notes beside one it
 * made smaller the size of the original, and never encodes it again: what was sent stays as it was, so a service's
 * cache of the conversation holds.
 */
export const PICTURE_LIMIT = { maxWidth: 1568, maxHeight: 1568, maxBytes: 512 * 1024, jpegQuality: 75 };

/**
 * The desktop's request-size guard, including base64 pictures. Gateways may accept less than the model's own API;
 * a 413 lowers the session's picture budget. Leave room for the provider's envelope and tool serialization too.
 */
export const IMAGE_BUDGET = 32 * 1024 * 1024;
const REQUEST_HEADROOM = 1024 * 1024;
/** A model service refusing a request as too large: HTTP 413, as services and the proxies before them say it. */
export const TOO_LARGE = /^\s*413\b|request entity too large|payload too large|request_too_large|request too large/i;

/**
 * History is left intact until a request exceeds a size/count limit, then a batch of the oldest pictures is removed
 * with room for more: in between, a service's cache of the conversation holds.
 * `omitted` identifies occurrences, not files: rereading the same file adds a new picture. Persist these keys in Pi's
 * custom session entries so an omitted picture stays omitted across requests, compaction and session restoration.
 * The original conversation and files remain intact. Pi owns token-based compaction.
 * @param {any[]} messages @param {number} budget
 * @param {{ omitted?: Set<string>, maxImages?: number, maxRequestBytes?: number, headroom?: number }} options
 */
export function fitImages(messages, budget, { omitted = new Set(), maxImages = 100, maxRequestBytes = IMAGE_BUDGET, headroom = 0.5 } = {}) {
  /* which file each tool call read, to name a picture left out */
  const paths = new Map();
  for (const m of messages) {
    if (m?.role !== 'assistant' || !Array.isArray(m.content)) continue;
    for (const c of m.content) if (c?.type === 'toolCall' && typeof c.arguments?.path === 'string') paths.set(c.id, c.arguments.path);
  }
  const pictures = [];
  const byMessage = new Map();
  for (const m of messages) {
    if (!Array.isArray(m?.content) || !m.content.some((c) => c?.type === 'image')) continue;
    const blocks = new Map();
    byMessage.set(m, blocks);
    const identity = m.toolCallId ?? `${m.timestamp ?? 0}:${createHash('sha256').update(JSON.stringify(m.content)).digest('hex')}`;
    for (let i = 0; i < m.content.length; i++) {
      const block = m.content[i];
      if (block.type !== 'image') continue;
      const picture = { key: `${m.role}:${identity}:${i}`, size: String(block.data ?? '').length };
      pictures.push(picture);
      blocks.set(i, picture);
    }
  }
  // Count text/tools without copying every historical base64 payload, including already omitted pictures.
  const textBytes = Buffer.byteLength(JSON.stringify(messages, (_key, value) => value?.type === 'image' && typeof value.data === 'string'
    ? { ...value, data: '' } : value));
  const byteLimit = Math.max(0, Math.min(budget, maxRequestBytes - textBytes - REQUEST_HEADROOM));
  const remaining = pictures.filter((p) => !omitted.has(p.key));
  let kept = remaining.reduce((n, p) => n + p.size, 0);
  let count = remaining.length;
  const reason = kept > byteLimit ? 'bytes' : count > maxImages ? 'count' : null;
  const pruned = [];
  if (reason) {
    for (const picture of remaining) {
      if (kept <= byteLimit * headroom && count <= Math.floor(maxImages * headroom)) break;
      if (count === 1 && kept <= byteLimit && count <= maxImages) break;
      omitted.add(picture.key);
      pruned.push(picture.key);
      kept -= picture.size;
      count--;
    }
  }
  const removed = pictures.length - count;
  const out = removed ? messages.map((m) => {
    const blocks = byMessage.get(m);
    if (!blocks || ![...blocks.values()].some((p) => omitted.has(p.key))) return m;
    const path = m.role === 'toolResult' ? paths.get(m.toolCallId) : undefined;
    return { ...m, content: m.content.map((b, i) => b.type === 'image' && omitted.has(blocks.get(i).key)
      ? { type: 'text', text: `[A picture${path ? ` (${path})` : ''} was left out of this request to keep it small. Read it again to see it.]` }
      : b) };
  }) : messages;
  return { messages: out, kept, removed, pruned, reason };
}

/**
 * A model's context length as kept: a whole number of tokens from 32K to 10M, as the person gave it in Settings (the
 * service documents it; OpenFilm cannot know it). Null for none or anything else: the model gets 128K.
 */
export function contextLength(/** @type {unknown} */ value) {
  return typeof value === 'number' && Number.isInteger(value) && value >= 32_000 && value <= 10_000_000 ? value : null;
}

/**
 * One of the person's own models as the agent runs it: `id` (the app's, never shown), `name` (the menu's), Pi's `api`,
 * the service's `baseUrl`, the variable its key is in (`keyEnv`), the `model` asked for there, its efforts and its
 * `context` length in tokens (128K when none).
 * @typedef {{ id: string, name: string, api: string, baseUrl: string, keyEnv: string, model: string, levels: string[], effort: string, context?: number, compat?: Record<string, unknown> }} OwnModel
 */

/** Pi's provider for one of the person's own models: each its own service. */
export const providerOf = (/** @type {string} */ id) => `byok-${id}`;

/** The provider that thinks: the same service, its models told which levels they take. */
export const THINKING = (/** @type {string} */ id) => `${id}-thinking`;

/* what a level is called on the wire: Pi's own names, but "none" for off on OpenAI's APIs */
const wire = (/** @type {string} */ api, /** @type {string} */ level) => (level === 'off' && api !== 'anthropic-messages' ? 'none' : level);

/**
 * Pi's `models.json` for the person's own models: each its own provider (its address and key), twice when it offers
 * levels: as itself, told not to reason (`auto`: no reasoning setting is sent), and as THINKING(provider) told exactly
 * which levels it takes (Pi sends the one picked; the others are not there).
 * @param {OwnModel[]} models
 */
export function modelsJson(models) {
  const entry = (/** @type {OwnModel} */ m, /** @type {string[] | null} */ levels) => {
    const context = contextLength(m.context) ?? CONTEXT;
    return {
      id: m.model,
      name: m.name,
      input: ['text', 'image'],
      inputLimits: { images: { resize: PICTURE_LIMIT } },
      contextWindow: context,
      maxTokens: Math.min(Math.floor(context / 4), MAX_OUTPUT),
      reasoning: Boolean(levels),
      ...(m.compat ? { compat: m.compat } : {}),
      ...(levels ? { thinkingLevelMap: Object.fromEntries(EFFORTS.slice(1).map((l) => [l, levels.includes(l) ? wire(m.api, l) : null])) } : {}),
      cost: { input: 0, output: 0, cacheRead: 0, cacheWrite: 0 },
    };
  };
  /** @type {Record<string, any>} */
  const providers = {};
  for (const m of models) {
    const service = { baseUrl: m.baseUrl, api: m.api, apiKey: `$${m.keyEnv}` };
    const levels = m.levels.filter((l) => l !== 'auto');
    providers[providerOf(m.id)] = { ...service, models: [entry(m, null)] };
    if (levels.length) providers[THINKING(providerOf(m.id))] = { ...service, models: [entry(m, levels)] };
  }
  return { providers };
}

/** The model as a config option the chat's menu reads (ACP): the person's models by their names, and the one a session runs. */
export function modelOption(/** @type {Array<{ id: string, name: string }>} */ models, /** @type {string} */ current) {
  return { id: 'model', name: 'Model', category: 'model', type: 'select', currentValue: current, options: models.map((m) => ({ value: m.id, name: m.name })) };
}

/** The reasoning effort as a config option (ACP), for a model offering more than one; null otherwise. */
export function effortOption(/** @type {string[]} */ levels, /** @type {string} */ current) {
  if (levels.length < 2) return null;
  return { id: 'effort', name: 'Effort', category: 'thought_level', type: 'select', currentValue: current,
    options: levels.map((l) => ({ value: l, name: EFFORT_NAMES[l] ?? l })) };
}

/** Only reuse a person's own Astra connection. Third-party endpoints must speak Responses.
 * On the official OpenAI host the same key can use Responses even for a Chat Completions model.
 * @param {OwnModel | undefined} own
 */
export function canReadVideo(own) {
  if (!own?.keyEnv?.startsWith('OPENFILM_BYOK_KEY_') || !/^(?:openai\/)?gpt-6\.3-astra$/.test(own.model)) return false;
  try {
    const url = new URL(own.baseUrl);
    if (url.username || url.password || url.search || url.hash) return false;
    if (url.protocol !== 'https:' && !(url.protocol === 'http:' && ['localhost', '127.0.0.1', '[::1]'].includes(url.hostname))) return false;
    return own.api === PI_APIS.responses ||
      (own.api === PI_APIS.chat && url.href.replace(/\/$/, '') === 'https://api.openai.com/v1');
  } catch { return false; }
}

/**
 * Pi's tools for the app's own agent. Its commands run in PowerShell on Windows: Pi's `bash` there needs Git Bash,
 * which most people do not have, and failed every command without it. PowerShell comes with Windows.
 * @param {NodeJS.Platform} [platform] @param {OwnModel} [model]
 */
export function agentTools(platform = process.platform, model = undefined) {
  return ['read', platform === 'win32' ? 'powershell' : 'bash', 'edit', 'write', 'ask', ...(canReadVideo(model) ? ['inspect_video'] : [])];
}

/** A tool call as the chat reads it (ACP): its kind, its title, and what it was run with. */
export function toolCall(name, args) {
  const a = args && typeof args === 'object' ? args : {};
  const path = typeof a.path === 'string' ? a.path : typeof a.file_path === 'string' ? a.file_path : '';
  switch (name) {
    case 'bash': case 'powershell': return { kind: 'execute', title: String(a.command ?? name), rawInput: { command: String(a.command ?? '') } };
    case 'inspect_video': return { kind: 'read', title: `Inspect video ${path}`, rawInput: { path, from: a.from, to: a.to } };
    case 'read': return { kind: 'read', title: `Read ${path}`, rawInput: { path } };
    case 'edit': return { kind: 'edit', title: `Edit ${path}`, rawInput: { path } };
    case 'write': return { kind: 'edit', title: `Write ${path}`, rawInput: { path } };
    case 'ask': return { kind: 'other', title: String(a.questions?.[0]?.question ?? 'Ask'), rawInput: a };
    case 'grep': case 'find': case 'ls': return { kind: 'search', title: `${name} ${String(a.pattern ?? a.path ?? '')}`.trim(), rawInput: a };
    default: return { kind: 'other', title: name, rawInput: a };
  }
}

/** A tool's result as ACP content: its text, and its pictures (a frame it read). */
export function toolContent(result) {
  const blocks = Array.isArray(result?.content) ? result.content : [];
  return blocks.flatMap((b) => (b?.type === 'text' && typeof b.text === 'string' ? [{ type: 'content', content: { type: 'text', text: b.text } }]
    : b?.type === 'image' && typeof b.data === 'string' ? [{ type: 'content', content: { type: 'image', data: b.data, mimeType: String(b.mimeType ?? 'image/png') } }]
      : []));
}

/**
 * How a run ended, as ACP says it, from Pi's last answer; an error is thrown (the chat shows it), in plain words
 * (`failureText`), with Pi's own words as its `details`.
 */
export function stopReason(message, modelConnection = null) {
  switch (message?.stopReason) {
    case 'length': return 'max_tokens';
    case 'aborted': return 'cancelled';
    case 'error': {
      const said = String(message.errorMessage || 'The model did not answer.');
      throw Object.assign(new Error(failureText(said)), { details: said, ...(modelConnection ? { modelConnection } : {}) });
    }
    default: return 'end_turn';
  }
}

/** How long Pi waits for a model service to send anything (pi-agent.mjs), before it tries once more. */
export const WAIT_MINUTES = 15;

/* what the model service's client says when no answer came in time */
const TIMED_OUT = /request timed out|headers timeout|body timeout/i;
const GATEWAY_TIMEOUT = /^\s*(?:504|524)\b|origin_response_timeout|upstream_timeout|timed out waiting for Volcengine|error 524: a timeout occurred/i;
const GATEWAY_TIMEOUT_HINT = 'The model service took too long to respond. Try again or switch models.';
const CONNECTION_LOST = /^(?:connection error|network error|fetch failed|terminated|socket hang up)\.?$|^(?:read )?ECONNRESET\b|^other side closed\b/i;
const CONNECTION_LOST_HINT = 'The connection to the model service was interrupted. Continue to pick up this task.';

export function isModelConnectionError(said) {
  return CONNECTION_LOST.test(String(said ?? '').trim());
}

/** Whether the line itself may be at fault, a dropped connection or nothing in time, not an answer the service gave. */
export function isLineFailure(said) {
  return isModelConnectionError(said) || TIMED_OUT.test(String(said ?? ''));
}

/**
 * How Pi tries again after the connection was lost, as its retry settings, or null when `said` is anything else: after
 * 1, 2, 4, 8, 16 and then 20 s, about two minutes of waiting in all. A line that changes its node, a computer that changes
 * its network or wakes up needs longer than the two tries within 6 s other failures get, and a long turn ended there.
 */
export function connectionRetry(said) {
  return isModelConnectionError(said) ? { maxRetries: 9, baseDelayMs: 1000, maxAgentDelayMs: 20_000 } : null;
}
/** From this try on the chat says that the line is poor: the first ones pass unnoticed. */
const SAID_FROM_TRY = 3;

/* asked too often for now (HTTP 429), as Pi's clients say it */
const RATE_LIMITED = /^(?:API Error:\s*)?429(?:[\s:]|$)|^\S+ API error \(429\):/i;
/* OpenFilm's own limit, which says it in its framework's words */
const OWN_RATE_LIMIT = /ThrottlerException/;
const RATE_LIMIT_HINT = 'Too many requests to the model service just now. Wait a minute, then continue.';
/* a refusal that lasts longer ends the turn at once: a day's allowance, not a busy minute */
const RATE_LIMIT_MAX_WAIT_MS = 120_000;

/**
 * How Pi tries again after a service refused a request as one too many (429), as its retry settings, or null when `said`
 * is anything else: after what the service asked for (`Retry-After`), else after 10, 20 and 40 s, and not at all when it
 * asks for longer than is worth waiting. Such a refusal lasts up to a minute, so the one retry after 2 s that other
 * failures get met it again, and a long turn ended there.
 */
export function rateLimitRetry(said, retryAfterMs) {
  if (!RATE_LIMITED.test(String(said ?? '').trim())) return null;
  if (retryAfterMs > RATE_LIMIT_MAX_WAIT_MS) return { maxRetries: 0 };
  return retryAfterMs > 0 ? { maxRetries: 3, baseDelayMs: retryAfterMs, maxAgentDelayMs: retryAfterMs } : { maxRetries: 3, baseDelayMs: 10_000 };
}
/* a conversation longer than the model takes: as Pi says it, then as services commonly do */
const PI_OVERFLOW = /^context overflow recovery failed/i;
const OVERFLOW = /context (?:length|window|size)|prompt (?:is )?too long/i;
const CONTEXT_HINT = "The model's context may be smaller than set in Settings: lower it there.";

/* a refusal as Pi's clients word it: `<their own name for the service> API error (400): {"message":"…"}`, or `400: {…}` */
const WRAPPED = /^(?:\S+ API error \((\d{3})\)|(\d{3})):\s*(\{[\s\S]*\})$/;
/** What the service itself said in a refusal Pi's client wrapped, with its status; anything else as it is. */
function serviceWords(text) {
  const [, named, bare, json] = WRAPPED.exec(text) ?? [];
  if (!json || isBalanceError(text)) return text;
  try {
    const { message, error } = JSON.parse(json);
    const said = String(message ?? error?.message ?? '').trim();
    return said ? `${said} (${named ?? bare})` : text;
  } catch { return text; }
}

/** Why a turn failed, in plain words where Pi's own are technical; anything else as Pi said it. */
export function failureText(said) {
  const text = String(said ?? '').trim();
  if (GATEWAY_TIMEOUT.test(text)) return GATEWAY_TIMEOUT_HINT;
  if (TIMED_OUT.test(text)) return 'The model request timed out. Check the connection to the service, then try again.';
  if (isModelConnectionError(text)) return CONNECTION_LOST_HINT;
  if (OWN_RATE_LIMIT.test(text)) return RATE_LIMIT_HINT;
  if (PI_OVERFLOW.test(text)) return `${text} ${CONTEXT_HINT}`;
  if (OVERFLOW.test(text)) return `The conversation is too long for the model. ${CONTEXT_HINT}`;
  if (TOO_LARGE.test(text)) return 'The request is too large for the model service, even with older pictures left out. Send your message again to go on with fewer, or start a new conversation.';
  return serviceWords(text);
}

/**
 * Pi trying a model service again after it failed (its `auto_retry_start`), as the notice the chat shows, or null. A
 * plain retry (the connection dropped, nothing came in time, the service failed) says nothing: it is the app's own
 * business, and when every try fails the turn ends on that failure, which the chat shows (the model log keeps each
 * try). A connection lost again and again is said once, as the person waits by then and may mend it. A request refused
 * as too large is said, as the next one carries fewer pictures.
 */
export function retryNotice(event) {
  const said = String(event?.errorMessage ?? '').trim();
  if (isModelConnectionError(said) && event?.attempt === SAID_FROM_TRY) {
    return { sessionUpdate: 'notice', severity: 'warning', title: 'The connection is unstable; reconnecting.', _meta: { openfilm: { noticeKey: 'composer.modelConnectionRetry' } } };
  }
  if (!TOO_LARGE.test(said)) return null;
  return { sessionUpdate: 'notice', severity: 'warning', title: `The request was too large for the model service; trying again (${event?.attempt ?? 1} of ${event?.maxAttempts ?? 1}) with half of the older pictures left out.` };
}

/** How full the context is after an answer (ACP usage_update): what the conversation takes, of the model's window. */
export function contextUsed(message, model) {
  const u = message?.usage;
  if (!u || !model?.contextWindow) return null;
  return { used: (u.input ?? 0) + (u.cacheRead ?? 0) + (u.cacheWrite ?? 0) + (u.output ?? 0), size: model.contextWindow };
}

/** Where each service the person's own key may be for is topped up, by its address. */
const BILLING = [
  { host: /(^|\.)openfilm\.dev$/, name: 'OpenFilm', url: 'https://openfilm.dev/account' },
  { host: /(^|\.)openai\.com$/, name: 'OpenAI', url: 'https://platform.openai.com/settings/organization/billing' },
  { host: /(^|\.)anthropic\.com$/, name: 'Anthropic', url: 'https://console.anthropic.com/settings/billing' },
  { host: /(^|\.)openrouter\.ai$/, name: 'OpenRouter', url: 'https://openrouter.ai/settings/credits' },
  { host: /(^|\.)deepseek\.com$/, name: 'DeepSeek', url: 'https://platform.deepseek.com/top_up' },
  { host: /(^|\.)googleapis\.com$/, name: 'Google Gemini', url: 'https://aistudio.google.com/apikey' },
];

/**
 * Errors that come back as 402 for a plan or feature gate rather than an empty balance (same set as Studio's
 * providers/common.mjs): topping up credits would not fix them.
 */
const PAID_PLAN = /paid_plan_required|subscription_required|feature_not_available/i;

/**
 * When the model's service has no balance left for an answer, as each says it (not a plain rate limit): HTTP 402 from
 * Chat Completions (`402 …`, `402: {…}`) or Responses (`<provider> API error (402): {…}`), OpenAI's
 * `insufficient_quota`, Anthropic's "credit balance is too low", DeepSeek's "Insufficient Balance", or an error object
 * whose `code`/`type` is `request_over_budget`.
 */
const STATUS_402 = /^(?:(?:API Error:\s*)?402(?:[\s:]|$)|[\w.-]+ API error \(402\):)/i;
const RETRYABLE_HTTP = /^(?:(?:API Error:\s*)?(?:413|5\d\d)(?:[\s:]|$)|[\w.-]+ API error \((?:413|5\d\d)\):)/i;
const NO_BALANCE = /payment required|insufficient_quota|insufficient[ _]balance|insufficient[ _]credits|credit balance is too low|exhausted balance|credits are depleted/i;

/** Extract candidate error strings from a thrown Error, plain string, or ACP JSON-RPC error payload. */
function errorTexts(error) {
  const e = /** @type {any} */ (error);
  // Keep error codes separate from the message. ACP can carry them in data.error
  // even when the message only says "Internal error". Ignore unrelated metadata.
  const raw = [error, e?.data, e?.data?.details, e?.error, e?.data?.error].flatMap((part) =>
    typeof part === 'string' ? [part] : [part?.message, part?.code, part?.type]);
  return raw
    .filter((s) => typeof s === 'string')
    .map((s) => s.replace(/^Internal error:\s*/i, '').trim())
    .filter(Boolean);
}

const isOverBudgetObject = (/** @type {any} */ obj) => Boolean(obj && typeof obj === 'object'
  && (obj.code === 'request_over_budget' || obj.type === 'request_over_budget'));

/** True when `text` embeds a JSON error object whose own `code` or `type` is `request_over_budget`. */
function isOverBudgetJson(text) {
  if (!text.includes('request_over_budget')) return false;
  const end = text.lastIndexOf('}');
  if (end < 0) return false;
  for (let start = text.indexOf('{'); start >= 0 && start < end; start = text.indexOf('{', start + 1)) {
    try {
      const parsed = JSON.parse(text.slice(start, end + 1));
      if (isOverBudgetObject(parsed) || isOverBudgetObject(parsed?.error)) return true;
    } catch { /* try the next opening brace if a prefix contained `{` */ }
  }
  return false;
}

/**
 * Whether an error from Pi or its model service means the service rejected the request for insufficient balance or
 * credit budget. Shared by `outOfBalance` (chat notice) and Pi's retry guard (do not retry a 402 even when credit
 * counts inside its JSON look like a 5xx/429 code).
 * @param {unknown} error
 */
export function isBalanceError(error) {
  const texts = errorTexts(error);
  if (!texts.length || texts.some((t) => PAID_PLAN.test(t) || RETRYABLE_HTTP.test(t) || isModelConnectionError(t))) return false;
  return texts.some((t) => STATUS_402.test(t) || NO_BALANCE.test(t) || t === 'request_over_budget' || isOverBudgetJson(t));
}

/**
 * The service an answer failed on for want of balance, and where it is topped up, the same for every service: an
 * Error with `code: 'balance'` and `balance: { provider, url }` (url null for a service not known here), else null.
 * @param {{ id: string, baseUrl: string }} provider Pi's provider (`harness(id).provider`) @param {unknown} error
 */
export function outOfBalance(provider, error) {
  if (!isBalanceError(error)) return null;
  let host = '';
  try { ({ host } = new URL(provider.baseUrl)); } catch { /* no address: named by its id */ }
  const known = BILLING.find((b) => b.host.test(host.replace(/:\d+$/, '')));
  const balance = { provider: known?.name ?? (host || provider.id), url: known?.url ?? null };
  return Object.assign(new Error(`${balance.provider} doesn't have enough balance for this. Top it up there, or switch to another service, then try again.`), { code: 'balance', balance });
}
