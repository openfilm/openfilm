/**
 * Studio's quick work (translating) asked of OpenFilm's own agent's model straight: one Chat Completions request to the
 * account's gateway, the agent (Pi) not started for it. Starting it took 0.6–1.8 s on its own (median 0.8 s on this
 * Mac, 2026-12-02), as long as DeepSeek V4.1 Flash's whole answer to a comment with thinking off (about 1 s). The
 * question is all the model is sent: none of the agent's instructions or tools, which quick work does not use.
 *
 *   const text = await quickAsk({ harness, options, text, signal, onText, light: true });   // null: ask the agent
 */
import { freeOnlyRequested } from './festival-status.mjs';
import { freeDeepSeekTurn } from './deepseek-offer.mjs';
import { lightestEffort } from './effort-levels.mjs';

/**
 * @typedef {{ id: string, model: string, api: string, baseUrl: string, keyEnv: string, levels?: string[], effort?: string }} QuickModel
 * @typedef {{ models: QuickModel[], model?: string, env?: Record<string, string>, disconnected?: AbortSignal }} QuickHarness
 */

/**
 * The request for `options` (the agent's model and effort options, ids `model` and `effort`), or null when this model
 * is not one asked this way (another API than Chat Completions, no key): then the agent is asked.
 * @param {QuickHarness} harness @param {Record<string, string | number | boolean>} options @param {boolean} light
 */
export function quickRequest(harness, options, light, freeOnly = freeOnlyRequested()) {
  const id = typeof options.model === 'string' ? options.model : harness.model;
  const model = harness.models.find((m) => m.id === id);
  const key = model ? harness.env?.[model.keyEnv] : null;
  if (!model || model.api !== 'openai-completions' || !key) return null;
  /* the effort chosen, else (quick work) the lightest it offers, else its own; `auto`: none sent, the service decides */
  const effort = typeof options.effort === 'string' ? options.effort
    : (light ? lightestEffort(model.levels ?? []) : null) ?? model.effort ?? 'auto';
  return {
    url: `${model.baseUrl.replace(/\/+$/, '')}/chat/completions`,
    key,
    freeDeepSeek: freeDeepSeekTurn(model, freeOnly),
    body: { model: model.model, stream: true, ...(effort === 'auto' ? {} : { reasoning: { effort: effort === 'off' ? 'none' : effort } }) },
  };
}

/**
 * The model's answer to `text`, whole, and each piece as it comes to `onText`; null when the agent must be asked
 * instead (quickRequest). A refusal is thrown with the service's own words and `status`.
 * @param {{ harness: QuickHarness, options?: Record<string, string | number | boolean>, text: string, signal?: AbortSignal,
 *   onText?: (piece: string) => void, light?: boolean, freeOnly?: boolean, fetch?: typeof fetch }} o
 * @returns {Promise<string | null>}
 */
export async function quickAsk({ harness, options = {}, text, signal, onText, light = false, freeOnly, fetch: fetchImpl = fetch }) {
  const request = quickRequest(harness, options, light, freeOnly);
  if (!request) return null;
  if (harness.disconnected) {
    harness.disconnected.throwIfAborted();
    signal = signal ? AbortSignal.any([signal, harness.disconnected]) : harness.disconnected;
  }
  const res = await fetchImpl(request.url, {
    method: 'POST',
    headers: {
      authorization: `Bearer ${request.key}`, 'content-type': 'application/json', accept: 'text/event-stream',
      ...(request.freeDeepSeek ? { 'x-openfilm-free-offer': 'ny27' } : {}),
    },
    body: JSON.stringify({ ...request.body, messages: [{ role: 'user', content: text }] }),
    signal,
  });
  if (!res.ok || !res.body) {
    const body = await res.text().catch(() => '');
    let said = '';
    try { said = JSON.parse(body)?.error?.message ?? ''; } catch { said = body.slice(0, 300); }
    throw Object.assign(new Error(said || `The model answered ${res.status}.`), { status: res.status });
  }
  /* the stream's `data:` lines: the words as they come; thinking and usage are not the answer */
  let said = '';
  let rest = '';
  const decoder = new TextDecoder();
  const take = (/** @type {string} */ line) => {
    if (!line.startsWith('data:')) return;
    const data = line.slice(5).trim();
    if (!data || data === '[DONE]') return;
    let chunk;
    try { chunk = JSON.parse(data); } catch { return; }
    if (chunk?.error) throw Object.assign(new Error(String(chunk.error.message ?? 'The model stopped.')), { status: Number(chunk.error.code) || 502 });
    const piece = chunk?.choices?.[0]?.delta?.content;
    if (typeof piece === 'string' && piece) { said += piece; onText?.(piece); }
  };
  for await (const bytes of /** @type {AsyncIterable<Uint8Array>} */ (/** @type {unknown} */ (res.body))) {
    rest += decoder.decode(bytes, { stream: true });
    const lines = rest.split('\n');
    rest = lines.pop() ?? '';
    for (const line of lines) take(line.trim());
  }
  take((rest + decoder.decode()).trim());
  return said;
}
