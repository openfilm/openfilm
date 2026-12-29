// @ts-check
/**
 * The person's own keys for media services, which service makes each kind of media and with which model
 * (Settings → Services).
 *
 * Kept in ~/.openfilm/providers.json, readable by this user only (0600, in a 0700 folder), written whole and atomically:
 *   { "keys": { "<provider id>": "<key>" }, "use": { "<verb>": "<provider id>" }, "model": { "<verb>": "<model id>" },
 *     "custom": [ the person's own services (custom-services.mjs), each with its key ],
 *     "accounts": { "<provider id>": "<email>" } (who a provider signed in to, sign-in.mjs, is connected as),
 *     "others": { "<provider id>": [{ "email": "<email>", "key": "<key>" }] } (the other accounts signed in to it here,
 *       the last used first: accounts.mjs) }
 * `keys` and `accounts` are always the account in use, so every OpenFilm that reads the file (`npx openfilm`, an older
 * app) uses that one; switching account moves it to `others` and the chosen one into its place.
 * A keyless provider connected without a key keeps '' as its key. A kind of media with no model (or one its provider no
 * longer has) is made with the provider's first. Listing voices goes with voice-over: same provider, same model.
 *
 * The file is shared with every OpenFilm on this computer (`npx openfilm`, the app), which may be older or newer than
 * this one: what this one does not know of it (a newer one's field) is written back as it was, never dropped.
 *
 * A key in the environment (the provider's variable, e.g. ELEVENLABS_API_KEY) wins over the file: it is how people
 * already keep keys, and Studio cannot remove it. Keys leave this process only towards their own service; the editor
 * page sees where a key comes from and its last four characters, never the key.
 *
 * Sealed keys. In the app, Studio is handed a sealer (sealKeysWith): every key it writes is kept sealed instead,
 *   "sealed": { "keys": { "<provider id>": "<sealed>" }, "custom": { "<service id>": "<sealed>" },
 *     "others": { "<provider id>": [{ "email": "<email>", "key": "<sealed>" }] } }
 * with '' left in `keys` for a keyless provider (nothing to hide), no `key` on a custom service and `others` empty.
 * The app's sealer is AES-256-GCM with a key of its own that only the system's keychain opens for the app (macOS
 * Keychain, Windows DPAPI): each sealed key is bound to where it goes (its provider, the service's id and address, or
 * the other account's provider and email), so one moved to another entry, or a service's address or an account's
 * email changed in the file, opens to nothing. Plain keys found in the file (an older OpenFilm
 * or `npx openfilm` wrote them, or this one before) are sealed when the app's Studio starts and on every write; a
 * plain key wins over a sealed one of the same entry, being the newer. Without a sealer (`npx openfilm`, an older app)
 * the sealed keys are not seen and stay in the file as they are: its own keys are kept plain, as before.
 *
 * What this protects, honestly: the OS user is the boundary. Any program running as this user (an agent, a skill, a
 * plugin's command) can read this file; sealed, it gets nothing usable from it on macOS, where the keychain asks the
 * person before it opens the app's item to another program. On Windows DPAPI opens to any program of the same user, so
 * there sealing keeps keys out of copies of the file (backups, a synced folder) but not from such a program. Nothing
 * here stops a program of this user that reads Studio's memory, or a key the person exported in their own shell.
 * `npx openfilm` on its own keeps keys plain (0600): a keychain item it made would have to trust `node` or
 * `security`, which any agent of this user can run too, so it would only add prompts.
 */
import { createCipheriv, createDecipheriv, createHash, randomBytes } from 'node:crypto';
import { chmod, mkdir, open, readFile, stat } from 'node:fs/promises';
import { dirname, join } from 'node:path';
import { studioHome } from './projects.mjs';
import { removeFile, replaceFile } from './atomic.mjs';
import { keptServices } from './custom-services.mjs';
import { signedInAccounts } from './accounts.mjs';

/** @typedef {import('./providers/contract.mjs').Provider} Provider */
/**
 * `off`: the providers disconnected while the environment has a key for them (that key is not used). `custom`: the
 * person's own services. `others`: the accounts signed in to a provider besides the one in use (`keys`, `accounts`),
 * the last used first. `libraryOff`: the library is searched by its words alone, not by meaning at OpenFilm's
 * service (src/library-semantic.mjs). `translateWith`: the agent, model and thinking the person chose to translate
 * with (subtitles, posts, comments), as the agent's model picker says them; none: the agent the chat is on; `translateOff`: nothing translates (None). `voiceInput`: the
 * model on this computer the person chose to hear what they say (local-voice.mjs); none: OpenFilm's service. `use` and `model`: the model the person chose for a kind of media, as who runs it
 * and its id there (providers/catalog.mjs); `pin`: the kinds whose way of running it they chose too (else their own key
 * first, then credits). Every service is the person's (Settings › Services lists them all): none is installed.
 * @typedef {{ email: string | null, key: string }} OtherAccount
 * @typedef {{ keys: Record<string, string>, use: Record<string, string>, model: Record<string, string>, pin: string[], off: string[],
 *   custom: import('./custom-services.mjs').CustomService[], accounts: Record<string, string>,
 *   others: Record<string, OtherAccount[]>, libraryOff: boolean, translateWith?: TranslateWith | null, translateOff?: boolean, voiceInput?: string | null }} ProviderSettings
 * @typedef {{ agent: string, options: Record<string, string | number | boolean> }} TranslateWith
 */

/** Where the keys and choices are kept: ~/.openfilm/providers.json. */
export const providersFile = () => join(studioHome(), 'providers.json');

/** Other names a provider's key goes by in the wild (Google's own tools read either). */
const ALSO = /** @type {Record<string, string[]>} */ ({ GEMINI_API_KEY: ['GOOGLE_API_KEY'], DOUBAO_SPEECH_API_KEY: ['DOUBAO_ASR_API_KEY'] });

const plain = (/** @type {unknown} */ v) => v && typeof v === 'object' && !Array.isArray(v) ? /** @type {Record<string, unknown>} */ (v) : {};
const strings = (/** @type {unknown} */ v) => /** @type {Record<string, string>} */ (Object.fromEntries(Object.entries(plain(v)).filter(([, s]) => typeof s === 'string')));

/**
 * Seals and opens keys (see the top): `unseal` gives null for what it cannot open. `bound` is where the key goes
 * (sealedFor), so a sealed key opens only there.
 * @typedef {{ seal: (key: string, bound: string) => string, unseal: (sealed: string, bound: string) => string | null }} Sealer
 */

/** @type {Sealer | null} */
let sealer = null;

/** Keep keys sealed with `next` from now on (the app's Studio, at its start); null: plain, as `npx openfilm` keeps them. */
export const sealKeysWith = (/** @type {Sealer | null} */ next) => { sealer = next; };

// A generation key also runs in agent processes. Never derive a read token from it
// or add a readable token to provider settings. Only the desktop can keep one.
const accountViews = new WeakMap();
export const canKeepAccountView = () => !!sealer && process.env.OPENFILM_DISABLE_ACCOUNT_VIEW !== '1';
const slot = (/** @type {string} */ key, /** @type {string} */ email) =>
  createHash('sha256').update(JSON.stringify([key, email])).digest('hex');

/** @param {ProviderSettings} settings @param {string} token */
export function keepAccountView(settings, token) {
  const key = settings.keys.openfilm, email = settings.accounts.openfilm;
  if (!sealer || !canKeepAccountView() || !key || !email || !/^ofview_[\w-]{43}$/.test(token)) return;
  const id = slot(key, email);
  const sealed = accountViews.get(settings) ?? {};
  sealed[id] = sealer.seal(token, 'desktop-view\n' + id);
  accountViews.set(settings, sealed);
}

/** Only for the private account view request from Electron. @param {ProviderSettings} settings */
export function openAccountView(settings) {
  const key = settings.keys.openfilm, email = settings.accounts.openfilm;
  if (!sealer || !canKeepAccountView() || !key || !email) return null;
  const id = slot(key, email);
  const value = accountViews.get(settings)?.[id];
  return value ? sealer.unseal(value, 'desktop-view\n' + id) : null;
}

/**
 * The app's sealer: AES-256-GCM with `vault` (32 bytes the system's keychain keeps for the app), each key bound to
 * where it goes. A sealed key reads `v1:` and base64 of its nonce, tag and text.
 * @param {Buffer} vault @returns {Sealer}
 */
export function vaultSealer(vault) {
  if (vault.length !== 32) throw new Error('a vault is 32 bytes');
  return {
    seal(key, bound) {
      const nonce = randomBytes(12);
      const cipher = createCipheriv('aes-256-gcm', vault, nonce).setAAD(Buffer.from(bound));
      const text = Buffer.concat([cipher.update(key, 'utf8'), cipher.final()]);
      return `v1:${Buffer.concat([nonce, cipher.getAuthTag(), text]).toString('base64')}`;
    },
    unseal(sealed, bound) {
      if (!sealed.startsWith('v1:')) return null;
      try {
        const data = Buffer.from(sealed.slice(3), 'base64');
        const decipher = createDecipheriv('aes-256-gcm', vault, data.subarray(0, 12)).setAAD(Buffer.from(bound));
        decipher.setAuthTag(data.subarray(12, 28));
        return Buffer.concat([decipher.update(data.subarray(28)), decipher.final()]).toString('utf8');
      } catch { return null; }
    },
  };
}

/** Where a key goes, which its seal is bound to: a provider, a person's service at its address, or another account. */
const sealedFor = {
  provider: (/** @type {string} */ id) => `keys\n${id}`,
  custom: (/** @type {import('./custom-services.mjs').CustomService} */ s) => `custom\n${s.id}\n${s.url}`,
  other: (/** @type {string} */ id, /** @type {string | null} */ email) => `others\n${id}\n${email ?? ''}`,
};

const sameEmail = (/** @type {string | null | undefined} */ a, /** @type {string | null | undefined} */ b) => Boolean(a && b && a.toLowerCase() === b.toLowerCase());

/**
 * The other accounts as the file keeps them: plain (`others`), then sealed (`sealed.others`) when Studio has the sealer,
 * a plain one winning over a sealed one for the same email (the newer). Each account once (by email, else by key), and
 * none that is the account in use.
 * @param {Record<string, unknown>} raw @param {Record<string, string>} keys @param {Record<string, string>} accounts
 * @returns {Record<string, OtherAccount[]>}
 */
function readOthers(raw, keys, accounts) {
  /** @type {Record<string, OtherAccount[]>} */
  const out = {};
  const take = (/** @type {unknown} */ lists, /** @type {(value: string, id: string, email: string | null) => string | null} */ open) => {
    for (const [id, list] of Object.entries(plain(lists))) {
      if (!Array.isArray(list)) continue;
      for (const entry of list) {
        const { email: e, key: value } = plain(entry);
        const email = typeof e === 'string' && e ? e : null;
        const key = typeof value === 'string' && value ? open(value, id, email) : null;
        if (!key || key === keys[id] || sameEmail(email, accounts[id])) continue;
        const had = out[id] ??= [];
        if (had.some((a) => a.key === key || sameEmail(a.email, email))) continue;
        had.push({ email, key });
      }
    }
  };
  take(raw.others, (value) => value);
  if (sealer) take(plain(raw.sealed).others, (value, id, email) => /** @type {Sealer} */ (sealer).unseal(value, sealedFor.other(id, email)));
  return out;
}

/**
 * The saved keys and choices (empty when there are none yet), sealed keys opened when Studio has the sealer.
 * `strict`: a file there that cannot be read now (on Windows, held for a moment by an antivirus or indexer) throws
 * instead of reading as none.
 */
export async function readSettings(file = providersFile(), { strict = false } = {}) {
  try {
    const info = await stat(file);
    /* someone loosened it: keys are this user's alone (Windows has no such bits: it always looks loosened) */
    if (process.platform !== 'win32' && info.mode & 0o077) await chmod(file, 0o600).catch(() => {});
    const raw = plain(JSON.parse(await readFile(file, 'utf8')));
    /* 'auto' was a choice once: it means none now */
    const use = Object.fromEntries(Object.entries(strings(raw.use)).filter(([, id]) => id !== 'auto'));
    const off = Array.isArray(raw.off) ? raw.off.filter((id) => typeof id === 'string') : [];
    const keys = strings(raw.keys);
    const custom = keptServices(raw.custom);
    if (sealer) {
      const sealed = plain(raw.sealed);
      for (const [id, value] of Object.entries(strings(sealed.keys))) {
        if (Object.hasOwn(keys, id)) continue;
        const key = sealer.unseal(value, sealedFor.provider(id));
        if (key) keys[id] = key;
      }
      const sealedCustom = strings(sealed.custom);
      for (const s of custom) {
        const key = !s.key && Object.hasOwn(sealedCustom, s.id) ? sealer.unseal(sealedCustom[s.id], sealedFor.custom(s)) : null;
        if (key) s.key = key;
      }
    }
    const accounts = strings(raw.accounts);
    const pin = Array.isArray(raw.pin) ? raw.pin.filter((verb) => typeof verb === 'string') : [];
    const settings = /** @type {ProviderSettings} */ ({ keys, use, model: strings(raw.model), pin, off, custom, accounts, others: readOthers(raw, keys, accounts), libraryOff: raw.libraryOff === true, translateWith: translateWithOf(raw.translateWith), translateOff: raw.translateOff === true, voiceInput: typeof raw.voiceInput === 'string' && /^[\w.-]{1,64}$/.test(raw.voiceInput) ? raw.voiceInput : null });
    if (sealer) accountViews.set(settings, strings(plain(raw.sealed).accountViews));
    return settings;
  } catch (e) {
    /* Non-strict callers can work with defaults. An account read must distinguish a failed read from a missing file. */
    const code = /** @type {NodeJS.ErrnoException} */ (e).code;
    if (strict && code !== 'ENOENT') throw e;
    return /** @type {ProviderSettings} */ ({ keys: {}, use: {}, model: {}, pin: [], off: [], custom: [], accounts: {}, others: {}, libraryOff: false });
  }
}

/** The translating agent as kept, or null when it is not one well formed. @param {unknown} raw @returns {TranslateWith | null} */
export function translateWithOf(raw) {
  const r = /** @type {{ agent?: unknown, options?: unknown }} */ (raw && typeof raw === 'object' ? raw : {});
  if (typeof r.agent !== 'string' || !/^[a-z0-9][\w.-]{0,63}$/i.test(r.agent)) return null;
  const options = /** @type {Record<string, string | number | boolean>} */ ({});
  for (const [k, v] of Object.entries(r.options && typeof r.options === 'object' ? r.options : {}).slice(0, 20)) {
    if (/^[\w.-]{1,64}$/.test(k) && (typeof v === 'string' ? v.length <= 200 : typeof v === 'number' || typeof v === 'boolean')) options[k] = v;
  }
  return { agent: r.agent, options };
}

/**
 * The settings as the file keeps them: with a sealer, every key sealed (what was sealed before and is gone from
 * `settings` is gone: disconnected, or one this sealer cannot open), else as they are.
 * @param {ProviderSettings} settings
 */
function asKept(settings) {
  /* a provider with no other account has no list */
  const others = Object.fromEntries(Object.entries(settings.others ?? {}).filter(([, list]) => list.length));
  if (!sealer) return { ...settings, others };
  const keys = /** @type {Record<string, string>} */ ({}), sealedKeys = /** @type {Record<string, string>} */ ({}), sealedCustom = /** @type {Record<string, string>} */ ({});
  for (const [id, key] of Object.entries(settings.keys)) {
    if (key) sealedKeys[id] = sealer.seal(key, sealedFor.provider(id));
    else keys[id] = key;
  }
  const custom = settings.custom.map(({ key, ...s }) => {
    if (key) sealedCustom[s.id] = /** @type {Sealer} */ (sealer).seal(key, sealedFor.custom(s));
    return s;
  });
  const sealedOthers = Object.fromEntries(Object.entries(others).map(([id, list]) => [id,
    list.map((a) => ({ email: a.email, key: /** @type {Sealer} */ (sealer).seal(a.key, sealedFor.other(id, a.email)) }))]));
  // Drop a disconnected or replaced account's sealed read token in the same atomic write.
  const saved = accountViews.get(settings);
  const views = /** @type {Record<string, string>} */ ({});
  if (saved) {
    const active = { key: settings.keys.openfilm, email: settings.accounts.openfilm };
    for (const { key, email } of [active, ...(others.openfilm ?? [])]) {
      if (!key || !email) continue;
      const id = slot(key, email);
      if (saved[id]) views[id] = saved[id];
    }
  }
  return { ...settings, keys, custom, others: {}, sealed: { keys: sealedKeys, custom: sealedCustom, others: sealedOthers,
    ...(Object.keys(views).length ? { accountViews: views } : {}) } };
}

/** Seal the keys the file keeps plain, when Studio has the sealer (the app's Studio, as it starts). */
export async function sealPlainKeys(file = providersFile()) {
  if (!sealer) return;
  const raw = plain(await readFile(file, 'utf8').then(JSON.parse, () => null));
  const plainOthers = Object.values(plain(raw.others)).some((list) => Array.isArray(list) && list.length > 0);
  if (Object.values(strings(raw.keys)).some(Boolean) || keptServices(raw.custom).some((s) => s.key) || plainOthers) await changeSettings(() => {}, file);
}

/**
 * The kind of media a verb is chosen with: voices are found by what speaks them, web pages read by what searches.
 * @param {string} verb
 */
export const kindOf = (verb) => (verb === 'voice' ? 'tts' : verb === 'web-fetch' ? 'web-search' : verb);

/**
 * The model `provider` makes `verb` with: the person's choice while the provider has it, else its first. Voices are
 * found with voice-over's. undefined: the provider names no models for it.
 * @param {ProviderSettings} settings @param {Provider} provider @param {string} verb
 */
export function modelFor(settings, provider, verb) {
  const kind = kindOf(verb);
  const models = provider.models?.[/** @type {import('./providers/contract.mjs').Verb} */ (kind)] ?? [];
  return (models.find((m) => m.id === settings.model[kind]) ?? models[0])?.id;
}

/** @type {Promise<unknown>} one change at a time, each on the file as the last one left it */
let changing = Promise.resolve();

/** @type {Set<() => void>} */
const accountListeners = new Set();
/** @type {Set<(id: string) => void>} */
const removedListeners = new Set();

/** A switch keeps the old account. Only a removed credential must stop work already using it.
 * @param {(id: string) => void} listener */
export function onDesktopAccountRemoved(listener) {
  removedListeners.add(listener);
  return () => { removedListeners.delete(listener); };
}

/** Notify the desktop of each committed switch, including a switch straight back, without passing credentials.
 * @param {() => void} listener */
export function onDesktopAccountChanged(listener) {
  accountListeners.add(listener);
  return () => { accountListeners.delete(listener); };
}

/** @param {string} file @param {object} data @param {() => boolean} [current] */
async function writeSettings(file, data, current) {
  await mkdir(dirname(file), { recursive: true, mode: 0o700 });
  const tmp = `${file}.${randomBytes(6).toString('hex')}.tmp`;
  const staged = await open(tmp, 'wx', 0o600);
  try {
    try {
      await staged.writeFile(`${JSON.stringify(data, null, 2)}\n`);
    } finally { await staged.close(); }
    await replaceFile(tmp, file, { beforeRename: () => {
      if (current && !current()) throw new Error('Sign-in cancelled.');
    } });
  } catch (error) {
    await removeFile(tmp, { force: true }).catch(() => {});
    throw error;
  }
}

// The sealed receipt is written with the logout, outside the set of usable keys.
// A normal settings save (including an older app) preserves this top-level field.
const stagedLogout = new WeakMap();
/** @param {ProviderSettings} settings @param {string} proof */
export function stageLogout(settings, proof) {
  if (!canKeepAccountView() || !sealer) return null;
  const id = randomBytes(16).toString('hex');
  const sealed = sealer.seal(proof, 'logout-v1\n' + id);
  stagedLogout.set(settings, { id, sealed });
  return id;
}

/** Read only the outbox. Never return its contents to Studio's HTTP clients. */
export async function logoutReceipts(file = providersFile()) {
  if (!sealer || !canKeepAccountView()) return [];
  const data = await readFile(file, 'utf8').then(JSON.parse, e => {
    if (e.code === 'ENOENT') return {};
    throw e;
  });
  const entries = strings(plain(data).pendingLogouts);
  return Object.entries(entries).map(([id, value]) => ({
    id, proof: /^[a-f0-9]{32}$/.test(id) ? sealer?.unseal(value, 'logout-v1\n' + id) : null,
  }));
}

/** Serialize acknowledgements with sign-ins. A website-only reminder has no credential.
 * @param {string | null} id null dismisses only reminders, never an outstanding receipt
 * @param {string} file */
export function acknowledgeLogout(id, file, manual = false) {
  const next = changing.catch(() => {}).then(async () => {
    const data = plain(JSON.parse(await readFile(file, 'utf8')));
    const pending = plain(data.pendingLogouts);
    if (id === null) {
      const reminders = Object.keys(pending).filter(key => pending[key] === 'manual');
      if (!reminders.length) return;
      for (const key of reminders) delete pending[key];
    } else {
      if (!Object.hasOwn(pending, id)) return;
      if (manual) pending[id] = 'manual';
      else delete pending[id];
    }
    if (!Object.keys(pending).length) delete data.pendingLogouts;
    await writeSettings(file, data);
  });
  changing = next;
  return next;
}

/** Change settings atomically. For a browser login, honour cancellation up to the final replace.
 * @param {(s: ProviderSettings) => void} edit
 * @param {string} [file]
 * @param {() => boolean} [current] */
export function changeSettings(edit, file = providersFile(), current) {
  const next = changing.catch(() => {}).then(async () => {
    // A failed read must never become a write of empty credentials.
    const settings = await readSettings(file, { strict: true });
    const before = file === providersFile() && removedListeners.size
      ? signedInAccounts(settings, 'openfilm').map(a => a.id) : [];
    const key = settings.keys.openfilm;
    const email = settings.accounts.openfilm;
    const off = settings.off.includes('openfilm');
    edit(settings);
    /* what another OpenFilm keeps here, unknown to this one, stays */
    const kept = plain(await readFile(file, 'utf8').then(JSON.parse, e => {
      if (e.code === 'ENOENT') return null;
      throw e;
    }));
    const receipt = stagedLogout.get(settings);
    if (receipt) kept.pendingLogouts = { ...strings(kept.pendingLogouts), [receipt.id]: receipt.sealed };
    await writeSettings(file, { ...kept, ...asKept(settings) }, current);
    if (before.length) {
      const after = new Set(signedInAccounts(settings, 'openfilm').map(a => a.id));
      for (const id of before) if (!after.has(id)) for (const notify of removedListeners) notify(id);
    }
    if (file === providersFile() && (key !== settings.keys.openfilm || email !== settings.accounts.openfilm ||
        off !== settings.off.includes('openfilm'))) {
      for (const notify of accountListeners) notify();
    }
    return settings;
  });
  changing = next;
  return next;
}

/**
 * A provider's key and where it comes from: the one pasted in Studio (the person's choice), else the environment's
 * unless the person disconnected it there. A `keyless` provider connected without a key (kept as '') has the key ''.
 * null: not connected.
 * @param {Provider} provider @param {ProviderSettings} settings
 * @returns {{ key: string, source: 'env' | 'file', env: string } | null}
 */
export function providerKey(provider, settings, env = process.env) {
  /* one that takes no key (Local services): connected while it can run, unless the person disconnected it */
  if (provider.ready) return !settings.off?.includes(provider.id) && provider.ready() ? { key: '', source: 'file', env: '' } : null;
  const kept = settings.keys[provider.id];
  if (kept) return { key: kept, source: 'file', env: provider.env };
  if (settings.off?.includes(provider.id)) return null;
  return envKey(provider, env) ?? (provider.keyless && kept === '' ? { key: '', source: 'file', env: provider.env } : null);
}

/** Every name a provider's key may have in the environment: its own, and those it goes by in the wild. @param {{ env: string }} provider */
export const envNames = (provider) => (provider.env ? [provider.env, ...(ALSO[provider.env] ?? [])] : []);

/** The environment's key for a provider, connected or not, or null. @param {Provider} provider */
export function envKey(provider, env = process.env) {
  for (const name of envNames(provider)) {
    const key = env[name]?.trim();
    if (key) return { key, source: /** @type {const} */ ('env'), env: name };
  }
  return null;
}

/** A pasted key as it is kept: trimmed, one line, of a plausible length. Throws a sentence the page can show. */
export function cleanKey(/** @type {unknown} */ value) {
  const key = typeof value === 'string' ? value.trim() : '';
  if (key.length < 8 || key.length > 512 || /[\s\u0000-\u001f\u007f]/.test(key)) throw new Error('That does not look like an API key: paste the whole key, on its own.');
  return key;
}
