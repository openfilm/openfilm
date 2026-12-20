/**
 * Model services on the person's own machines (#674): Ollama, LM Studio, vLLM, llama.cpp and the like, on this computer
 * or another one on their local network. One of these takes no key (the agent sends `NO_KEY`, as Pi has to send one),
 * and may be reached over http:// (agent-roster.mjs keyAddress). Settings' own-model form offers the ones running on
 * this computer (`localServices`) and the models served at an address on the person's own machines (`modelsAt`), each
 * said not to read pictures where the service says so (the agent has to: saving one still checks, probeModel).
 *
 * Reads no Electron module, so `node --test` can use it. Studio's Settings say which addresses are the person's own
 * with the same rule (studio/ui/src/lib/agent-row.ts ownNetwork).
 */

/** The key sent to a service on the person's own machines that takes none: Pi sends one, and such a service reads none. */
export const NO_KEY = 'none';

/**
 * Where `baseUrl` is, when it is on the person's own machines: 'computer' (localhost, 127.x.x.x, ::1) or 'network'
 * (a private address: 10.x, 172.16–31.x, 192.168.x, fc00::/7, or a .local name); null for anywhere else, or no address.
 * @param {string} baseUrl @returns {'computer' | 'network' | null}
 */
export function ownNetwork(baseUrl) {
  let url;
  try { url = new URL(String(baseUrl ?? '').trim()); } catch { return null; }
  if (url.protocol !== 'http:' && url.protocol !== 'https:') return null;
  const host = url.hostname.replace(/^\[|\]$/g, '').toLowerCase();
  if (host === 'localhost' || host.endsWith('.localhost') || host === '::1' || /^127(\.\d{1,3}){3}$/.test(host)) return 'computer';
  const v4 = /^(\d{1,3})\.(\d{1,3})\.\d{1,3}\.\d{1,3}$/.exec(host);
  if (v4) {
    const [a, b] = [Number(v4[1]), Number(v4[2])];
    return a === 10 || (a === 172 && b >= 16 && b <= 31) || (a === 192 && b === 168) ? 'network' : null;
  }
  if (/^f[cd][0-9a-f]{0,2}:/.test(host)) return 'network';
  return /^[a-z0-9-]+(\.[a-z0-9-]+)*\.local$/.test(host) ? 'network' : null;
}

/** Where each kind listens on this computer unless told otherwise, the address the agent is given for it. */
export const LOCAL_SERVICES = Object.freeze([
  { name: 'Ollama', baseUrl: 'http://127.0.0.1:11434/v1' },
  { name: 'LM Studio', baseUrl: 'http://127.0.0.1:1234/v1' },
  { name: 'vLLM', baseUrl: 'http://127.0.0.1:8000/v1' },
  { name: 'llama.cpp', baseUrl: 'http://127.0.0.1:8080/v1' },
]);
/* what a service's models say they are owned by, where it is not the kind its address is the default of */
const OWNERS = { vllm: 'vLLM', llamacpp: 'llama.cpp', 'rapid-mlx': 'Rapid-MLX' };

/** JSON from `url`, or null: what does not answer within `ms`, answers otherwise or is no JSON. */
async function json(fetchImpl, url, ms, init = {}) {
  try {
    const res = await fetchImpl(url, { ...init, signal: AbortSignal.timeout(ms) });
    return res.ok ? await res.json() : null;
  } catch { return null; }
}

/**
 * The models list of an OpenAI-shaped (or Anthropic-shaped) `/models`: `[{ id, owner, capabilities? }]`, or null when it
 * is not one. `capabilities` is the list a model carries there, where it carries one (Rapid-MLX's: text, vision, …).
 */
async function listed(fetchImpl, url, ms) {
  const body = await json(fetchImpl, url, ms);
  if (!Array.isArray(body?.data)) return null;
  return body.data.flatMap((m) => (typeof m?.id === 'string' && m.id.trim()
    ? [{ id: m.id.trim(), owner: typeof m.owned_by === 'string' ? m.owned_by : '', ...(Array.isArray(m.capabilities) ? { capabilities: m.capabilities } : {}) }]
    : []));
}

/**
 * The model services running on this computer, at the address each kind listens on by default: `[{ name, baseUrl,
 * models }]`, each asked for at most `ms` (they are asked at once). One whose models say another kind it is named so.
 * @param {{ fetch?: typeof fetch, ms?: number }} [o]
 */
export async function localServices({ fetch: fetchImpl = fetch, ms = 1000 } = {}) {
  const found = await Promise.all(LOCAL_SERVICES.map(async (service) => {
    const models = await listed(fetchImpl, `${service.baseUrl}/models`, ms);
    if (!models) return [];
    const owner = models.map((m) => OWNERS[m.owner]).find(Boolean);
    return [{ name: owner ?? service.name, baseUrl: service.baseUrl, models: models.map((m) => m.id) }];
  }));
  return found.flat();
}

/**
 * The models served at `baseUrl`, when it is on the person's own machines (nothing is asked of anywhere else):
 * `[{ id, pictures? }]`, `pictures: false` where the service says the model reads none (Ollama's /api/show, LM Studio's
 * /api/v0/models, Rapid-MLX's capabilities in its /models), or null when nothing there lists its models. In the format's
 * own shape: …/models, or for the Anthropic one …/v1/models.
 * @param {{ format: string, baseUrl: string, fetch?: typeof fetch, ms?: number }} o
 * @returns {Promise<Array<{ id: string, pictures?: false }> | null>}
 */
export async function modelsAt({ format, baseUrl, fetch: fetchImpl = fetch, ms = 2000 }) {
  if (!ownNetwork(baseUrl)) return null;
  const base = String(baseUrl).trim().replace(/\/+$/, '');
  const models = await listed(fetchImpl, format === 'anthropic' ? `${base}/v1/models` : `${base}/models`, ms);
  if (!models) return null;
  const origin = new URL(base).origin;
  /* what reads no pictures, as the service says: LM Studio's list says each model's type, Ollama tells it model by model,
     Rapid-MLX lists each model's capabilities with it */
  const [studio, ollama] = await Promise.all([
    json(fetchImpl, `${origin}/api/v0/models`, ms).then((body) => (Array.isArray(body?.data) ? body.data : null)),
    Promise.all(models.slice(0, 40).map((m) => json(fetchImpl, `${origin}/api/show`, ms,
      { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify({ model: m.id }) }))),
  ]);
  /** @type {Set<string>} */
  const blind = new Set();
  for (const m of studio ?? []) if (typeof m?.id === 'string' && (m.type === 'llm' || m.type === 'embeddings')) blind.add(m.id);
  ollama.forEach((shown, i) => { if (Array.isArray(shown?.capabilities) && !shown.capabilities.includes('vision')) blind.add(models[i].id); });
  for (const m of models) if (m.owner === 'rapid-mlx' && m.capabilities?.length && !m.capabilities.includes('vision')) blind.add(m.id);
  return models.map((m) => (blind.has(m.id) ? { id: m.id, pictures: /** @type {const} */ (false) } : { id: m.id }));
}
