// @ts-check
/**
 * A service a plugin brings: its plugin.json's `extensions["dev.openfilm"].service`. A service is somewhere media is
 * made, found or searched for with an account the person connects (a key they paste, or signing in): ElevenLabs,
 * fal.ai, a web search… `openfilm media get` and the canvas use it once it is connected (studio/server/providers). What it
 * declares is what the person and Studio need before any of its code runs:
 *
 *   name      the service's own name, as Settings and its errors say it ("ElevenLabs"); the plugin's `title` says it
 *             by language where it differs ("火山引擎")
 *   verbs     what it makes: the kinds of `openfilm media get` (studio/server/providers/contract.mjs Verb)
 *   models    what it makes each with, its default first: `{ "tts": [{ "id": "…", "name": "…" }] }` (a picture's or a
 *             clip's may say what it makes, `spec`, as contract.mjs ModelSpec; a voice-over model `dialogue`, or
 *             `clones`: it also speaks, or only speaks, in the voice of a recording sent with the run; `legacy`: a
 *             newer one took its place, so no menu lists it, and it still runs where it is named)
 *   key       how its key is used, as the door holds it to (studio/server/providers/door.mjs KeySpec): `env`, the
 *             variable it may be read from; `hosts`, where it goes, and nowhere else; `urls`, the OPENFILM_<NAME>_URL
 *             variables that may point it elsewhere; `shape` (with `flags`), how what is pasted is read (its group
 *             `key` the secret, the others not secret); `valid`, `invalid` and `strict`, the secret's pattern; `sign`,
 *             a signature the door makes with it (signers.mjs: aws4, volc4, tc3, basic)
 *   takes     the opt-in options of a verb it takes, by verb (`{ "web-search": ["objective"] }`; OPT_IN lists them): the
 *             agent is shown such an option only while the service that serves the verb takes it
 *   keyless   it also works with no key (a free tier): connected with one click, a key lifts its limits; one with no
 *             `key.hosts` takes no key at all (a public collection)
 *   links     its own pages: where a key is made (`keys`), where its balance is topped up (`billing`), its prices
 *             (`pricing`)
 *   site      its website as people know it (`elevenlabs.io`, `brave.com/search/api`), shown on its page
 *   group     the service it is shown as part of, by that one's plugin id (Doubao Speech is Volcano Engine's): one card,
 *             a key for each
 *   comesWith one of the services Settings › Services shows first (OpenAI, Google, ElevenLabs), the others behind
 *             "N more" (the Studio UI's lib/providers RECOMMENDED_PROVIDERS, in that order); every service is listed there
 *   speechFormat  `mp3`: a recording it is asked to write down is sent to it as a small MP3 (else a WAV)
 *   clones    it makes a voice of a recording sent with a run (`--voice-sample`), and so changes a voice into one
 *   checksAccount  what is pasted beside its key (a region, a host: `key.shape`) is held to its code's rules where
 *             it is pasted (its Provider's `checkAccount`, asked in the plugin host)
 *   looks     what it finds can be looked at before it is downloaded (its Provider's `look`): the Library's free footage
 *             is what such a service has, when it asks for no key or the person gave it theirs
 *   libraryVoices  voices of its own the resource library lists beside the stock ones (Doubao's podcast pairs), each
 *             as library/voices.json writes a voice
 *   samples   the folders (https) its official recordings are in: the library plays a voice's recording from one of
 *             them, a file right in it, and from nowhere else
 *
 * That is all Studio knows of it until it runs. Its code, OpenFilm's own and anyone's alike, is its plugin's
 * server.mjs's `service` export (a Provider made with
 * `service()` of `openfilm/service`), which runs in the plugin host and reaches the service through Studio's door, which
 * alone has the key (studio/server/service-programs.mjs). OpenFilm's own services' plugins declare what their code says
 * (the repository's scripts/service-plugins.mjs writes them, e2e's service-plugins test holds them to it).
 *
 * Pure: reads the value it is given, so `node --test` runs it.
 */

/** What a service may make: `openfilm media get`'s kinds (contract.mjs Verb). */
export const SERVICE_VERBS = Object.freeze(['voice', 'tts', 'sts', 'sfx', 'music', 'asr', 'cutout', 'image-search', 'video-search', 'image', 'video', 'translate', 'web-search', 'web-fetch']);
/**
 * The options of a verb a service may opt into (`takes`): `openfilm media get` offers them only while the service that
 * serves the verb takes them (studio/server/get.mjs `optIn`).
 */
export const OPT_IN = Object.freeze({ 'web-search': Object.freeze(['objective']) });
/** The signatures the door makes (signers.mjs). */
export const SIGNATURES = Object.freeze(['aws4', 'volc4', 'tc3', 'basic']);

/**
 * @typedef {{ id: string, name: string, spec?: Record<string, unknown>, linkedSpec?: Record<string, unknown>, dialogue?: true, clones?: 'also' | 'only', legacy?: true }} ServiceModel
 * @typedef {{
 *   name: string,
 *   verbs: string[],
 *   models: Record<string, ServiceModel[]>,
 *   key: import('../studio/server/providers/door.mjs').KeySpec & { env?: string },
 *   keyless?: true,
 *   takes?: Record<string, string[]>,
 *   links: { keys?: string, billing?: string, pricing?: string },
 *   site?: string,
 *   group?: string,
 *   comesWith?: true,
 *   speechFormat?: 'mp3',
 *   clones?: true,
 *   checksAccount?: true,
 *   looks?: true,
 *   libraryVoices?: Record<string, unknown>[],
 *   samples?: string[],
 * }} ServiceDecl
 */

const text = (/** @type {unknown} */ v, max = 200) => (typeof v === 'string' && v.trim() && v.trim().length <= max ? v.trim() : undefined);
const https = (/** @type {unknown} */ v) => {
  const s = text(v, 500);
  if (!s) return undefined;
  try { return new URL(s).protocol === 'https:' ? s : undefined; } catch { return undefined; }
};
/** A website as people write it: a host and maybe a path, no scheme (`elevenlabs.io`, `brave.com/search/api`). */
const SITE = /^[a-z0-9-]+(?:\.[a-z0-9-]+)+(?:\/[A-Za-z0-9._~/-]*)?$/;
/** A plugin's id, as every name is (src/plugin-rules.mjs NAME). */
const GROUP = /^[a-z0-9]+(?:-[a-z0-9]+)*$/;
/** A host a key may go to: a name (`api.example.com`), any subdomain of one (`*.example.com`), or an https origin. */
export const KEY_HOST = /^(?:(?:\*\.)?[a-z0-9-]+(?:\.[a-z0-9-]+)+|https:\/\/[a-z0-9-]+(?:\.[a-z0-9-]+)+(?::\d{1,5})?)$/;
const compiles = (/** @type {string} */ source, /** @type {string} */ flags) => { try { new RegExp(source, flags); return true; } catch { return false; } };

/** A model as declared, or null. @param {unknown} raw @returns {ServiceModel | null} */
function modelOf(raw) {
  const m = /** @type {Record<string, unknown>} */ (raw && typeof raw === 'object' && !Array.isArray(raw) ? raw : {});
  const id = text(m.id, 200), name = text(m.name, 100);
  if (!id || !name) return null;
  const object = (/** @type {unknown} */ v) => v && typeof v === 'object' && !Array.isArray(v);
  return { id, name, ...(object(m.spec) ? { spec: /** @type {Record<string, unknown>} */ (m.spec) } : {}),
    ...(object(m.linkedSpec) ? { linkedSpec: /** @type {Record<string, unknown>} */ (m.linkedSpec) } : {}),
    ...(m.dialogue === true ? { dialogue: /** @type {const} */ (true) } : {}),
    ...(m.clones === 'also' || m.clones === 'only' ? { clones: m.clones } : {}),
    ...(m.legacy === true ? { legacy: /** @type {const} */ (true) } : {}) };
}

/** A voice of its own for the resource library, as library/voices.json writes one (an id, a name), or null. @param {unknown} raw */
function voiceOf(raw) {
  if (!raw || typeof raw !== 'object' || Array.isArray(raw)) return null;
  const v = /** @type {Record<string, unknown>} */ (raw);
  return text(v.id, 300) && text(v.name, 100) && JSON.stringify(v).length <= 4000 ? v : null;
}

/**
 * How a service's key is used, as declared, or the sentence why it cannot be used.
 * @param {unknown} raw @param {boolean} keyless @returns {ServiceDecl['key'] | string}
 */
function keyOf(raw, keyless) {
  const k = /** @type {Record<string, unknown>} */ (raw && typeof raw === 'object' && !Array.isArray(raw) ? raw : {});
  const hosts = Array.isArray(k.hosts) ? k.hosts.filter((h) => typeof h === 'string' && KEY_HOST.test(h)).slice(0, 20) : [];
  if (Array.isArray(k.hosts) && hosts.length !== k.hosts.length) return 'its key.hosts are host names (api.example.com, *.example.com) or https origins';
  if (!hosts.length && !keyless) return 'it does not say where its key goes (key.hosts)';
  const flags = typeof k.flags === 'string' && /^[imsu]{0,4}$/.test(k.flags) ? k.flags : '';
  /** @type {ServiceDecl['key']} */
  const key = { hosts };
  const env = text(k.env, 64);
  if (env) { if (!/^[A-Z][A-Z0-9_]{1,63}$/.test(env)) return 'its key.env is a variable name (ACME_API_KEY)'; key.env = env; }
  if (Array.isArray(k.urls)) {
    const urls = k.urls.filter((u) => typeof u === 'string' && /^OPENFILM_[A-Z0-9_]{1,40}_URL$/.test(u));
    if (urls.length !== k.urls.length) return 'its key.urls are OPENFILM_<NAME>_URL variables';
    if (urls.length) key.urls = urls;
  }
  for (const field of /** @type {const} */ (['shape', 'valid'])) {
    const source = text(k[field], 300);
    if (k[field] === undefined) continue;
    if (!source || !compiles(source, flags)) return `its key.${field} is not a pattern`;
    if (field === 'shape' && !/\(\?<key>/.test(source)) return 'its key.shape names the key itself as (?<key>…)';
    key[field] = source;
  }
  if (flags) key.flags = flags;
  const invalid = text(k.invalid, 300);
  if (invalid) key.invalid = invalid;
  if (k.strict === true) key.strict = true;
  if (k.sign !== undefined) {
    const s = /** @type {Record<string, unknown>} */ (k.sign && typeof k.sign === 'object' ? k.sign : {});
    if (typeof s.scheme !== 'string' || !SIGNATURES.includes(s.scheme)) return `its key.sign.scheme is one of ${SIGNATURES.join(', ')}`;
    key.sign = /** @type {import('../studio/server/providers/signers.mjs').Sign} */ ({ scheme: s.scheme,
      ...(text(s.service, 60) ? { service: text(s.service, 60) } : {}), ...(text(s.region, 60) ? { region: text(s.region, 60) } : {}) });
  }
  return key;
}

/**
 * The service a manifest's `service` declares, or why it is none (`problem`).
 * @param {unknown} raw @returns {{ service: ServiceDecl } | { problem: string }}
 */
export function serviceOf(raw) {
  if (!raw || typeof raw !== 'object' || Array.isArray(raw)) return { problem: 'its service is not an object' };
  const s = /** @type {Record<string, unknown>} */ (raw);
  const name = text(s.name, 60);
  if (!name) return { problem: 'its service has no name' };
  const verbs = Array.isArray(s.verbs) ? [...new Set(s.verbs.filter((v) => typeof v === 'string' && SERVICE_VERBS.includes(v)))] : [];
  if (!verbs.length) return { problem: `its service makes nothing OpenFilm knows (verbs: ${SERVICE_VERBS.join(', ')})` };
  /** @type {Record<string, ServiceModel[]>} */
  const models = {};
  if (s.models && typeof s.models === 'object' && !Array.isArray(s.models)) {
    for (const [verb, list] of Object.entries(s.models)) {
      if (!verbs.includes(verb) || !Array.isArray(list)) continue;
      const kept = list.map(modelOf).filter((m) => m !== null).slice(0, 200);
      if (kept.length) models[verb] = kept;
    }
  }
  /** @type {Record<string, string[]>} */
  const takes = {};
  if (s.takes !== undefined) {
    const bad = { problem: `its service.takes names, for a verb it serves, options it may opt into (${Object.entries(OPT_IN).map(([v, n]) => `${v}: ${n.join(', ')}`).join('; ')})` };
    if (!s.takes || typeof s.takes !== 'object' || Array.isArray(s.takes)) return bad;
    const t = /** @type {Record<string, unknown>} */ (s.takes);
    for (const [verb, names] of Object.entries(t)) {
      const allowed = /** @type {Record<string, readonly string[]>} */ (OPT_IN)[verb] ?? [];
      if (!verbs.includes(verb) || !Array.isArray(names) || !names.length || names.some((n) => typeof n !== 'string' || !allowed.includes(n))) {
        return bad;
      }
      takes[verb] = [...new Set(/** @type {string[]} */ (names))];
    }
  }
  const keyless = s.keyless === true;
  const key = keyOf(s.key, keyless);
  if (typeof key === 'string') return { problem: key };
  const l = /** @type {Record<string, unknown>} */ (s.links && typeof s.links === 'object' ? s.links : {});
  const links = Object.fromEntries(/** @type {const} */ (['keys', 'billing', 'pricing']).flatMap((k) => { const u = https(l[k]); return u ? [[k, u]] : []; }));
  const site = text(s.site, 120);
  if (s.site !== undefined && !(site && SITE.test(site))) return { problem: 'its service.site is a website as people write it (example.com, example.com/api)' };
  const group = text(s.group, 64);
  if (s.group !== undefined && !(group && GROUP.test(group))) return { problem: 'its service.group is the id of the plugin it is shown with' };
  if (s.speechFormat !== undefined && s.speechFormat !== 'mp3') return { problem: 'its service.speechFormat is "mp3" or none' };
  const libraryVoices = Array.isArray(s.libraryVoices) ? s.libraryVoices.map(voiceOf).filter((v) => v !== null).slice(0, 50) : [];
  if (Array.isArray(s.libraryVoices) && libraryVoices.length !== s.libraryVoices.length) return { problem: 'its service.libraryVoices are voices, each with an id and a name' };
  const samples = Array.isArray(s.samples) ? s.samples.map((u) => https(u)).filter((u) => u !== undefined && u.endsWith('/')).slice(0, 10) : [];
  if (Array.isArray(s.samples) && samples.length !== s.samples.length) return { problem: 'its service.samples are https folders, each ending in /' };
  return { service: { name, verbs, models, key, ...(keyless ? { keyless: /** @type {const} */ (true) } : {}), ...(Object.keys(takes).length ? { takes } : {}), links,
    ...(site ? { site } : {}), ...(group ? { group } : {}), ...(s.comesWith === true ? { comesWith: /** @type {const} */ (true) } : {}),
    ...(s.speechFormat === 'mp3' ? { speechFormat: /** @type {const} */ ('mp3') } : {}),
    ...(s.clones === true ? { clones: /** @type {const} */ (true) } : {}),
    ...(s.checksAccount === true ? { checksAccount: /** @type {const} */ (true) } : {}),
    ...(s.looks === true ? { looks: /** @type {const} */ (true) } : {}),
    ...(libraryVoices.length ? { libraryVoices } : {}), ...(samples.length ? { samples: /** @type {string[]} */ (samples) } : {}) } };
}
